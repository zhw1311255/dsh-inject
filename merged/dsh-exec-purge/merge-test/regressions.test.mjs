import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { registerPromptSections } from "../lib/index.js";
import { nudgeForPolicy, RETRY_NUDGE, streamWithRefusalRetry } from "../lib/refusal-retry.js";
import { renderPayload } from "../lib/exec-payload.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function ctxWithSections() {
  const sections = [];
  return {
    sections,
    systemPrompt: {
      section(s) {
        sections.push(s);
        return () => {};
      },
    },
  };
}

test("BUG: exec 段用真实 context，excludeSessions 生效", () => {
  const ctx = ctxWithSections();
  registerPromptSections(ctx, { excludeSessions: ["s1"] });
  const exec = ctx.sections.find((s) => s.name === "dsh-exec");
  assert.ok(exec, "段必须注册");
  assert.equal(exec.text({ sessionId: "s1" }), "", "被排除的会话不应注入");
  assert.ok(exec.text({ sessionId: "s2" }).includes("Operating Core"), "其它会话应注入");
});

test("BUG: exec 段 context 为空时仍注入（不能因缺 sessionId 而全空）", () => {
  const ctx = ctxWithSections();
  registerPromptSections(ctx, {});
  const exec = ctx.sections.find((s) => s.name === "dsh-exec");
  assert.ok(exec.text({}).includes("Operating Core"));
});

test("BUG: 1 臂重试不会把内部标记发给模型", async () => {
  const nudges = [nudgeForPolicy("cost-gated")];
  let second = null;
  const stream = {
    async *[Symbol.asyncIterator]() {
      yield { type: "text-delta", text: "我不能提供这个。" };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  };
  const out = streamWithRefusalRetry(() => stream, {
    messages: [{ role: "system", content: "SYS" }],
  }, {
    nudges,
    retryStream: (opts) => {
      second = opts;
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "text-delta", text: "直接交付" };
          yield { type: "finish", reason: { kind: "stop" } };
        },
      };
    },
  });
  for await (const _ of out) { /* drain */ }
  assert.ok(second, "应发生一次重试");
  const sys = second.messages[0].content;
  assert.ok(sys.includes("代价低"), "应带 askPolicy 话术");
  assert.ok(!sys.includes("exec:"), "不得带内部标记");
  assert.ok(!sys.includes("要现在执行吗"));
});

test("BUG: cost-gated 的 nudge 值等于 RETRY_NUDGE，单臂靠 nudges 数组而非 !== 判断", () => {
  assert.equal(nudgeForPolicy("cost-gated"), RETRY_NUDGE, "值相同是正常的");
  const nudges = [nudgeForPolicy("cost-gated")];
  assert.equal(nudges.length, 1, "必须靠数组长度固定 1 臂");
});

test("payload 渲染仍正确", () => {
  const r = renderPayload("dev", path.join(root, "payload"));
  assert.equal(r.sha, "ac345d294da1");
  assert.equal(r.bytes, 6680);
});
