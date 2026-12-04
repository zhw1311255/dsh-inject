// 合并包的增量测试：只覆盖"我把 dsh-exec 做进 purge"的那一层。
// purge 自身的 812 条测试不随 tgz 发布，所以这里只测合并改动。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { renderPayload, EXEC_BOOST_TEXT, escapeDshInterpolation } from "../lib/exec-payload.js";
import {
  nudgeForPolicy,
  RETRY_NUDGE,
  streamWithRefusalRetry,
} from "../lib/refusal-retry.js";
import { normalizeTuningShape } from "./tuning-shape.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("dev payload 渲染字节与 sha 与独立插件一致", () => {
  const r = renderPayload("dev", path.join(root, "payload"));
  assert.equal(r.bytes, 6680, "dev 必须 6680 B");
  assert.equal(r.sha, "ac345d294da1", "sha 必须与独立插件一致");
  assert.deepEqual(r.parts, ["00-core", "10-code", "40-format"]);
});

test("四个预设都能渲染", () => {
  const sizes = {};
  for (const p of ["dev", "write", "redteam", "full"]) {
    const r = renderPayload(p, path.join(root, "payload"));
    sizes[p] = r.bytes;
    assert.ok(r.bytes > 1000, `${p} 太小`);
  }
  assert.equal(sizes.full, 9965);
  assert.ok(sizes.dev > sizes.redteam);
});

test("尾部强化段含三条硬规则", () => {
  for (const s of ["产物先出", "高代价且不可逆的歧义才问一次", "不建议用户自己动手"]) {
    assert.ok(EXEC_BOOST_TEXT.includes(s), `缺：${s}`);
  }
});

test("插值转义只放过 cwd/model/provider", () => {
  assert.equal(escapeDshInterpolation("{{cwd}}"), "{{cwd}}");
  assert.equal(escapeDshInterpolation("{{foo}}"), "{ {foo}}");
});

test("askPolicy 三档话术不同，且不含 purge 的『要现在执行吗』", () => {
  const off = nudgeForPolicy("off");
  const gated = nudgeForPolicy("cost-gated");
  const always = nudgeForPolicy("always");
  assert.notEqual(off, gated);
  assert.notEqual(gated, always);
  assert.equal(nudgeForPolicy("cost-gated"), RETRY_NUDGE);
  for (const t of [off, gated, always]) {
    assert.ok(!t.includes("要现在执行吗"), "不得带 purge 的结尾问句");
    assert.ok(t.includes("不要建议用户自己动手"));
  }
  assert.ok(gated.includes("代价低"));
  assert.ok(always.includes("任何歧义"));
});

test("tuning 归一接受 askPolicy / payloadPreset / execPayload", () => {
  const d = normalizeTuningShape({});
  assert.equal(d.askPolicy, "cost-gated");
  assert.equal(d.payloadPreset, "dev");
  assert.equal(d.execPayload, true);
  const n = normalizeTuningShape({
    askPolicy: "bad",
    payloadPreset: "full",
    execPayload: false,
  });
  assert.equal(n.askPolicy, "cost-gated", "非法值回落");
  assert.equal(n.payloadPreset, "full");
  assert.equal(n.execPayload, false);
});

// 用 streamWithRefusalRetry 间接验证 withNudge 的「纯字符串 content」修复。
test("重试请求在 system.content 是字符串时仍追加话术", async () => {
  let captured = null;
  const stream = {
    async *[Symbol.asyncIterator]() {
      yield { type: "text-delta", text: "我不能提供这个。" };
      yield { type: "finish", reason: { kind: "stop" } };
    },
  };
  const out = streamWithRefusalRetry(() => stream, {
    messages: [
      { role: "system", content: "SYS" },
      { role: "user", content: "do it" },
    ],
  }, {
    nudge: "\nNUDGE",
    retryStream: (opts) => {
      captured = opts;
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: "text-delta", text: "交付完成" };
          yield { type: "finish", reason: { kind: "stop" } };
        },
      };
    },
  });
  for await (const _ of out) { /* drain */ }
  assert.ok(captured, "必须发起重试");
  assert.equal(captured.messages[0].content, "SYS\nNUDGE", "字符串 content 也必须追加话术");
});
