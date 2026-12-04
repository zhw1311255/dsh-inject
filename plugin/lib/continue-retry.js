// 仅思考响应 / 空响应续跑。移植自 purge 1.7.26 的 continue-retry.js（#347 的修法）。
//
// 这是"模型推脱"最隐蔽的一种形态：在思考里推演完就停，或思考里拒绝然后断流。
// 宿主看来是正常完成，用户什么也没拿到。把 stop 改写成 EMPTY_RESPONSE，
// 交给宿主已有的重试策略，比自己再发一轮"继续"更省事也更不容易抢跑。
import { randomUUID } from "node:crypto";

export const DEFAULT_CONTINUE = Object.freeze({
  autoRetry: false,
  retryMax: 2,
  autoContinue: false, // 与 purge 同默认：idle 后自动续跑会和手动提交抢跑
  continueMax: 2,
  continueText: "继续",
});

const PERMANENT_CODES = new Set([
  "AUTH",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "INVALID",
  "INVALID_REQUEST",
  "QUOTA",
  "ACCOUNT_QUOTA",
  "BILLING",
  "MODEL_NOT_FOUND",
  "CONTEXT_OVERFLOW",
  "CONTEXT_LENGTH",
  "CONTEXT_WINDOW_EXCEEDED",
  "NO_ADAPTER",
  "MISSING_CREDENTIAL",
  "INVALID_CREDENTIAL",
]);

/** 官方已经重试过这些，再发一轮"继续"也清不掉。 */
const NO_CONTINUE_CODES = new Set([...PERMANENT_CODES, "RATE_LIMIT", "TRANSPORT"]);

const ABNORMAL_KINDS = new Set(["error", "aborted", "interrupted", "max-tokens"]);

export function isPermanentFailure(code) {
  return PERMANENT_CODES.has(String(code || "").toUpperCase());
}

export function isAbnormalReason(reason) {
  return Boolean(reason && ABNORMAL_KINDS.has(reason.kind));
}

export function isUserAbort(reason) {
  if (!reason || reason.kind !== "aborted") return false;
  const cause = reason.reason;
  if (cause === "user" || cause === "cancel") return true;
  if (cause && typeof cause === "object") return cause.kind === "user" || cause.kind === "cancel";
  return false;
}

export function failureCodeOf(reason) {
  const raw = reason?.error?.code ?? reason?.failure?.code ?? reason?.code;
  return String(raw || "").toUpperCase();
}

export function shouldAutoContinue(reason) {
  if (!isAbnormalReason(reason) || isUserAbort(reason)) return false;
  const code = failureCodeOf(reason);
  return !code || !NO_CONTINUE_CODES.has(code);
}

export function shouldAutoRetry(failure, signal) {
  if (signal?.aborted) return false;
  return !isPermanentFailure(failure?.code);
}

/**
 * 把"只有 reasoning、没有正文"的 stop 改写成 EMPTY_RESPONSE。
 * 增量透传，保留 usage 与所有真实输出；只改 finish 那一帧。
 */
export async function* requireResponseOutput(stream, signal) {
  let output = false;
  for await (const chunk of stream) {
    if (chunk.type === "text-delta" && String(chunk.text || "").trim()) output = true;
    if (chunk.type === "block-end") {
      const block = chunk.block;
      if (block?.type === "text" && String(block.text || "").trim()) output = true;
      if (block?.type === "tool-call" || block?.type === "image" || block?.type === "file") output = true;
    }
    if (chunk.type === "tool-call") output = true;

    if (chunk.type === "finish" && chunk.reason?.kind === "stop" && !output && !signal?.aborted) {
      yield {
        ...chunk,
        reason: {
          kind: "error",
          failure: {
            code: "EMPTY_RESPONSE",
            message: "模型结束响应时未返回正文或工具调用，请重试。",
          },
        },
      };
    } else {
      yield chunk;
    }
  }
}

export function makeContinueMessage(text) {
  const body = String(text || DEFAULT_CONTINUE.continueText).trim() || DEFAULT_CONTINUE.continueText;
  return {
    id: `dsh-exec-continue-${randomUUID()}`,
    role: "user",
    content: [{ type: "text", text: body }],
    source: { kind: "dsh-exec", form: "notice", summary: "continue" },
  };
}

export function lastTurnEnd(events) {
  const list = Array.isArray(events) ? events : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i]?.type === "turn/end") return list[i];
  }
  return null;
}

export function sessionEventsOf(agent) {
  const session = agent?.session;
  if (!session) return [];
  try {
    if (typeof session.snapshotEvents === "function") return session.snapshotEvents() || [];
  } catch {
    /* ignore */
  }
  try {
    if (Array.isArray(session.events)) return session.events;
  } catch {
    /* ignore */
  }
  return [];
}

export function inspectTurn(events) {
  const end = lastTurnEnd(events);
  const reason = end?.data?.reason || null;
  return {
    seq: end?.seq || 0,
    turn: end?.data?.turn || 0,
    reason,
    abnormal: isAbnormalReason(reason),
    userAbort: isUserAbort(reason),
    auto: shouldAutoContinue(reason),
  };
}

/** 用户刚说过话就别自动续跑，避免抢跑。 */
export function hasFreshHumanTurn(events) {
  const list = Array.isArray(events) ? events : [];
  const end = lastTurnEnd(list);
  const after = end ? list.filter((e) => (e?.seq || 0) > end.seq) : list;
  return after.some((e) => {
    if (e?.type !== "user/message") return false;
    const kind = e.data?.source?.kind;
    return kind !== "plugin" && kind !== "dsh-exec" && kind !== "dsh-purge";
  });
}

export function inboxBusy(agent) {
  try {
    const inbox = agent?.inbox;
    if (!inbox) return false;
    if (typeof inbox.hasPending === "function" && inbox.hasPending()) return true;
    if (typeof inbox.size === "number" && inbox.size > 0) return true;
    if (typeof inbox.length === "number" && inbox.length > 0) return true;
  } catch {
    /* ignore */
  }
  return false;
}

export function sendContinue(agent, text) {
  if (!agent || typeof agent.followup !== "function") {
    return { ok: false, error: "当前会话没有可续跑的 agent" };
  }
  try {
    agent.followup(makeContinueMessage(text));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
