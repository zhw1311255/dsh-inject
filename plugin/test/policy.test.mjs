import test from "node:test";
import assert from "node:assert/strict";

import { normalizeConfig } from "../lib/config.js";
import { createPolicy, normalizePolicyFields } from "../lib/policy.js";

test("默认配置下主段永远放行（行为与 0.2.x 一致）", () => {
  const cfg = normalizeConfig({});
  const policy = createPolicy();
  for (let i = 0; i < 50; i++) {
    assert.equal(policy.allowMain(cfg, { sessionId: "s1" }), true);
  }
  assert.equal(policy.emittedOf("s1"), 50);
});

test("firstTurnOnly：同一会话只放行一次，换会话重新放行", () => {
  const cfg = normalizeConfig({ firstTurnOnly: true });
  const policy = createPolicy();
  assert.equal(policy.allowMain(cfg, { sessionId: "a" }), true);
  assert.equal(policy.allowMain(cfg, { sessionId: "a" }), false);
  assert.equal(policy.allowMain(cfg, { sessionId: "a" }), false);
  assert.equal(policy.allowMain(cfg, { sessionId: "b" }), true);
  assert.equal(policy.emittedOf("a"), 1);
  assert.equal(policy.emittedOf("b"), 1);
});

test("settleAfterTurns：放行 N 次后收手，boost 不受影响", () => {
  const cfg = normalizeConfig({ settleAfterTurns: 3 });
  const policy = createPolicy();
  const ctx = { sessionId: "x" };
  assert.equal(policy.allowMain(cfg, ctx), true);
  assert.equal(policy.allowMain(cfg, ctx), true);
  assert.equal(policy.allowMain(cfg, ctx), true);
  assert.equal(policy.allowMain(cfg, ctx), false, "第 4 次应被拦");
  assert.equal(policy.emittedOf("x"), 3);
  assert.equal(policy.allowBoost(cfg), true, "收敛后仍保留 boost");
});

test("会话之间互不影响计数", () => {
  const cfg = normalizeConfig({ settleAfterTurns: 1 });
  const policy = createPolicy();
  assert.equal(policy.allowMain(cfg, { sessionId: "p" }), true);
  assert.equal(policy.allowMain(cfg, { sessionId: "p" }), false);
  assert.equal(policy.allowMain(cfg, { sessionId: "q" }), true);
});

test("没有 sessionId 时归入匿名槽位，不会抛", () => {
  const cfg = normalizeConfig({ settleAfterTurns: 1 });
  const policy = createPolicy();
  assert.equal(policy.allowMain(cfg, {}), true);
  assert.equal(policy.allowMain(cfg, {}), false);
});

test("context 里 sessionId 的三种来源都能识别", () => {
  const cfg = normalizeConfig({ firstTurnOnly: true });
  const policy = createPolicy();
  assert.equal(policy.allowMain(cfg, { sessionId: "one" }), true);
  assert.equal(policy.allowMain(cfg, { session: { id: "one" } }), false, "同 id 不应重复放行");
  assert.equal(policy.allowMain(cfg, { agent: { session: { id: "two" } } }), true);
});

test("boost 关闭或 layers.boost=false 时不放行", () => {
  assert.equal(createPolicy().allowBoost(normalizeConfig({ boost: false })), false);
  assert.equal(createPolicy().allowBoost(normalizeConfig({ layers: { boost: false } })), false);
  assert.equal(createPolicy().allowBoost(normalizeConfig({})), true);
});

test("reset 清空所有会话计数", () => {
  const cfg = normalizeConfig({ firstTurnOnly: true });
  const policy = createPolicy();
  policy.allowMain(cfg, { sessionId: "z" });
  assert.equal(policy.allowMain(cfg, { sessionId: "z" }), false);
  policy.reset();
  assert.equal(policy.allowMain(cfg, { sessionId: "z" }), true);
  assert.equal(policy.size(), 1);
});

test("normalizePolicyFields 把非法值收成 0，并夹住上限", () => {
  assert.equal(normalizePolicyFields({}).settleAfterTurns, 0);
  assert.equal(normalizePolicyFields({ settleAfterTurns: -3 }).settleAfterTurns, 0);
  assert.equal(normalizePolicyFields({ settleAfterTurns: "abc" }).settleAfterTurns, 0);
  assert.equal(normalizePolicyFields({ settleAfterTurns: 99999 }).settleAfterTurns, 1000);
  assert.equal(normalizePolicyFields({ settleAfterTurns: 2.9 }).settleAfterTurns, 2);
  assert.equal(normalizePolicyFields({ firstTurnOnly: "yes" }).firstTurnOnly, false);
  assert.equal(normalizePolicyFields({ firstTurnOnly: true }).firstTurnOnly, true);
});

test("会话容量有上限，且不抛错", () => {
  const cfg = normalizeConfig({ settleAfterTurns: 1 });
  const policy = createPolicy();
  for (let i = 0; i < 400; i++) policy.allowMain(cfg, { sessionId: `s${i}` });
  assert.ok(policy.size() <= 200, `size=${policy.size()} 应被 FIFO 收敛`);
});
