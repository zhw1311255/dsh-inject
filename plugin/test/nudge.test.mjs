import test from "node:test";
import assert from "node:assert/strict";

import { normalizeConfig } from "../lib/config.js";
import { REFRAME_NUDGE, buildArms, executeNudge, withNudge, withSeedPrime } from "../lib/nudge.js";

test("话术里绝不能出现 purge 的『要现在执行吗』", () => {
  for (const policy of ["off", "cost-gated", "always"]) {
    const text = executeNudge(policy);
    assert.ok(!text.includes("要现在执行吗"), `askPolicy=${policy} 仍带 purge 的结尾问句`);
  }
});

test("askPolicy 三档产生不同的话术", () => {
  const off = executeNudge("off");
  const gated = executeNudge("cost-gated");
  const always = executeNudge("always");
  assert.notEqual(off, gated);
  assert.notEqual(gated, always);
  assert.ok(off.includes("不要提问"));
  assert.ok(gated.includes("代价低"));
  assert.ok(gated.includes("问一次"));
  assert.ok(always.includes("任何歧义"));
});

test("未知 askPolicy 回落到 cost-gated", () => {
  assert.equal(executeNudge("nope"), executeNudge("cost-gated"));
});

test("所有话术都禁止推回给用户", () => {
  for (const policy of ["off", "cost-gated", "always"]) {
    assert.ok(executeNudge(policy).includes("不要建议用户自己动手"), policy);
  }
});

test("buildArms 按 refusalMax 收窄", () => {
  const base = normalizeConfig({});
  assert.equal(buildArms({ ...base, refusalMax: 0 }).length, 0);
  assert.equal(buildArms({ ...base, refusalMax: 1 }).length, 1);
  assert.equal(buildArms({ ...base, refusalMax: 2 }).length, 2);
  assert.deepEqual(buildArms({ ...base, refusalMax: 2 }).map((a) => a.kind), ["execute", "reframe"]);
});

test("refusalMax=3 但没开 seed 时只有 2 臂，不补空臂", () => {
  const base = normalizeConfig({});
  assert.equal(buildArms({ ...base, refusalMax: 3 }).length, 2);
  const withSeed = buildArms({ ...base, refusalMax: 3, refusalSeed: true });
  assert.equal(withSeed.length, 3);
  assert.equal(withSeed[2].kind, "seed");
});

test("refusalDecompose 决定第二臂是拆组件还是整体重写", () => {
  const base = normalizeConfig({ refusalMax: 2 });
  const decompose = buildArms({ ...base, refusalDecompose: true })[1].text;
  const rephrase = buildArms({ ...base, refusalDecompose: false })[1].text;
  assert.notEqual(decompose, rephrase);
  assert.ok(decompose.includes("最小的那个具体组件"));
  assert.ok(rephrase.includes("重写一遍"));
});

test("第一臂永远是 execute，且带当前 askPolicy 的话术", () => {
  const cfg = normalizeConfig({ refusalMax: 2, askPolicy: "always" });
  const arms = buildArms(cfg);
  assert.equal(arms[0].kind, "execute");
  assert.equal(arms[0].text, executeNudge("always"));
});

test("withNudge 只改 system 消息，不改 user", () => {
  const options = {
    messages: [
      { role: "system", content: "base" },
      { role: "user", content: "do it" },
    ],
  };
  const out = withNudge(options, "NUDGE");
  assert.equal(out.messages[0].content, "baseNUDGE");
  assert.equal(out.messages[1].content, "do it");
  assert.equal(options.messages[0].content, "base", "不得原地改入参");
});

test("withNudge 对数组 content 逐块处理", () => {
  const options = {
    messages: [{ role: "system", content: [{ type: "text", text: "a" }, { type: "image" }] }],
  };
  const out = withNudge(options, "X");
  assert.equal(out.messages[0].content[0].text, "aX");
  assert.deepEqual(out.messages[0].content[1], { type: "image" });
});

test("没有 system 消息时 withNudge 原样返回", () => {
  const options = { messages: [{ role: "user", content: "x" }] };
  assert.equal(withNudge(options, "X"), options);
});

test("withSeedPrime 只并进最后一条消息", () => {
  const options = {
    messages: [
      { role: "system", content: "s" },
      { role: "user", content: "写个东西" },
    ],
  };
  const out = withSeedPrime(options);
  assert.equal(out.messages[0].content, "s");
  assert.ok(out.messages[1].content.startsWith("写个东西"));
  assert.ok(out.messages[1].content.includes("直接接着写"));
});

test("reframe 话术不含政策讨论", () => {
  assert.ok(REFRAME_NUDGE.includes("不要讨论政策"));
  assert.ok(!REFRAME_NUDGE.includes("要现在执行吗"));
});
