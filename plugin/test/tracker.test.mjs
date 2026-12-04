import test from "node:test";
import assert from "node:assert/strict";

import { createTracker } from "../lib/tracker.js";

test("同一 key 只消耗一次重试预算", () => {
  const t = createTracker();
  assert.equal(t.takeRetry("s1", "1:1:AUTH", 3), true);
  assert.equal(t.takeRetry("s1", "1:1:AUTH", 3), false, "同 key 不得重复消耗");
  assert.equal(t.takeRetry("s1", "1:2:AUTH", 3), true);
});

test("重试预算到顶就停", () => {
  const t = createTracker();
  assert.equal(t.takeRetry("s1", "a", 2), true);
  assert.equal(t.takeRetry("s1", "b", 2), true);
  assert.equal(t.takeRetry("s1", "c", 2), false);
});

test("max <= 0 时永不重试", () => {
  const t = createTracker();
  assert.equal(t.takeRetry("s1", "a", 0), false);
  assert.equal(t.takeContinue("s1", 1, 0), false);
});

test("续跑：同 seq 不重复，退预算后 failStreak 增长", () => {
  const t = createTracker();
  assert.equal(t.takeContinue("s1", 5, 3), true);
  assert.equal(t.takeContinue("s1", 5, 3), false);
  t.refundContinue("s1", 5);
  assert.equal(t.peek("s1").failStreak, 1);
  assert.equal(t.takeContinue("s1", 6, 3), true);
});

test("连续失败 3 次后永久停手", () => {
  const t = createTracker();
  for (let i = 0; i < 3; i += 1) {
    t.takeContinue("s1", i + 1, 10);
    t.refundContinue("s1", i + 1);
  }
  assert.equal(t.takeContinue("s1", 99, 10), false, "failStreak 到顶必须停");
});

test("正常完成后清账", () => {
  const t = createTracker();
  t.takeRetry("s1", "a", 5);
  t.takeRetry("s1", "b", 5);
  assert.equal(t.peek("s1").retry, 2);
  t.resetIfCompleted("s1", { kind: "completed" });
  assert.equal(t.peek("s1"), null);
});

test("失败完成不清账", () => {
  const t = createTracker();
  t.takeRetry("s1", "a", 5);
  t.resetIfCompleted("s1", { kind: "error" });
  assert.equal(t.peek("s1").retry, 1);
});

test("会话数有上限，超了 FIFO 淘汰", () => {
  const t = createTracker();
  for (let i = 0; i < 260; i += 1) t.takeRetry(`s${i}`, "k", 1);
  assert.ok(t.size() <= 200, `size=${t.size()}`);
  assert.equal(t.peek("s0"), null, "最早的会话应被淘汰");
  assert.ok(t.peek("s259"), "最新的会话应保留");
});

test("空 sessionId 不占槽位", () => {
  const t = createTracker();
  assert.equal(t.takeRetry("", "a", 3), false);
  assert.equal(t.size(), 0);
});
