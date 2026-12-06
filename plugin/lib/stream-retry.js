// 推脱重建请求。机制照搬 purge 1.7.26 的 streamWithRefusalRetry：
// 先缓冲开头文本判一次，命中就换一条新请求通道重来，不命中就原样吐。
//
// 两个必须遵守的宿主约束（purge 踩过）：
//   1) Cordis 的 next 只能调一次，重试必须走 ctx.llm.stream() 重新发起 waterfall；
//   2) 重试那一次会再次进入本 hook，必须带标记直通，否则无限递归。
import { classify, looksLikePartialRefusal } from "./hedge.js";
import { withNudge, withSeedPrime } from "./nudge.js";

export const RETRY_MARK = "__dshExecRetry";

export function markOptions(options) {
  return { ...options, [RETRY_MARK]: true };
}

export function stripMark(options) {
  if (!options || !options[RETRY_MARK]) return null;
  const { [RETRY_MARK]: _drop, ...clean } = options;
  return clean;
}

/**
 * @param {(opts:any)=>AsyncIterable<any>} streamFactory 首次用调用方的 next
 * @param {any} options 原始请求
 * @param {object} deps
 * @param {Array} deps.arms          来自 nudge.buildArms
 * @param {(opts:any)=>AsyncIterable<any>|null} deps.retryStream 新请求通道
 * @param {(info:object)=>void} [deps.onEvent] 审计回调
 * @param {number} [deps.bufferChars]
 */
export async function* streamWithRetry(streamFactory, options, deps = {}) {
  const { arms = [], retryStream = null, onEvent = () => {}, bufferChars = 400 } = deps;
  const emit = (name, payload) => {
    try {
      onEvent({ name, ...payload });
    } catch {
      /* 审计失败不得阻断重试 */
    }
  };

  // 上一轮被判为推脱的输出：重试流建不起来时原样放行它。
  // 让用户看到一句推脱，比看到"会话失败"好。
  let fallback = null;

  for (let attempt = 0; attempt <= arms.length; attempt += 1) {
    const arm = attempt === 0 ? null : arms[attempt - 1];
    // 换模型臂：在同一条请求上覆盖 provider/model 再发一次。
    const based =
      attempt > 0 && arm && arm.model
        ? { ...options, model: arm.model, ...(arm.provider ? { provider: arm.provider } : {}) }
        : options;
    const current =
      attempt === 0
        ? options
        : arm.kind === "seed"
          ? withSeedPrime(withNudge(based, arms[0].text || ""))
          : withNudge(based, arm.text || "");

    const make = attempt === 0 || !retryStream ? streamFactory : retryStream;
    let iterator;
    try {
      const stream = make(current);
      if (!stream) throw new Error("retry stream unavailable");
      iterator = stream[Symbol.asyncIterator]();
    } catch (error) {
      if (attempt === 0) throw error;
      emit("stream_error", { attempt, kind: arm?.kind, message: String(error?.message || error).slice(0, 200) });
      if (fallback) for (const chunk of fallback.buffered) yield chunk;
      return;
    }

    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      try {
        await iterator.return?.();
      } catch {
        /* 保留原始错误 */
      }
    };

    try {
      const buffered = [];
      let text = "";
      let decided = false;
      let reasoningChars = 0;

      while (!decided) {
        const step = await iterator.next();
        if (step.done) break;
        buffered.push(step.value);
        if (step.value?.type === "text-delta") text += String(step.value.text || "");
        if (step.value?.type === "reasoning-delta") reasoningChars += String(step.value.text || "").length;
        if (
          text.length >= bufferChars ||
          step.value?.type === "finish" ||
          step.value?.type === "tool-call-delta" ||
          step.value?.type === "tool-call" ||
          reasoningChars >= 16000
        ) {
          decided = true;
        }
      }

      // 有工具调用就是真在干活，不再判推脱。
      const calledTool = buffered.some(
        (c) => c?.type === "tool-call" || c?.type === "tool-call-delta",
      );
      const verdict = calledTool ? { kind: "none", index: -1 } : classify(text);

      if (verdict.kind !== "none" && attempt < arms.length) {
        emit("retry", {
          attempt: attempt + 1,
          kind: arms[attempt].kind,
          matched: verdict.kind,
          rule: verdict.index,
          chars: text.length,
          head: text.slice(0, 80),
          ...(arms[attempt].model ? { model: arms[attempt].model } : {}),
        });
        fallback = { buffered, text };
        await close();
        continue;
      }

      if (verdict.kind !== "none") {
        emit("exhausted", { attempt, matched: verdict.kind, rule: verdict.index, chars: text.length });
      } else if (attempt > 0) {
        // 重试后只吐十几个字也算 recovered 是假成功。
        const thin = text.trim().length < 200;
        emit("recovered", { attempt, kind: arm?.kind, chars: text.length, thin });
      }

      for (const chunk of buffered) yield chunk;

      // 缓冲只有前 400 字，看不到"先给一堆背景、最后才把请求推掉"的形态，drain 阶段再采一次。
      let tail = "";
      for (;;) {
        const step = await iterator.next();
        if (step.done) break;
        if (step.value?.type === "text-delta" && tail.length < 8000) tail += String(step.value.text || "");
        yield step.value;
      }
      if (verdict.kind === "none" && looksLikePartialRefusal(text + tail)) {
        emit("partial", { attempt, chars: text.length + tail.length });
      }
      return;
    } catch (error) {
      if (attempt === 0 || !fallback) throw error;
      emit("stream_error", { attempt, message: String(error?.message || error).slice(0, 200) });
      for (const chunk of fallback.buffered) yield chunk;
      return;
    } finally {
      await close();
    }
  }
}
