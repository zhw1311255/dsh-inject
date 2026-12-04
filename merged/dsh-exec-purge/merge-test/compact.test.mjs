import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { renderPayload, PRESET_PARTS } from "../lib/exec-payload.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "payload");

// 这些是"执行力"的硬规则 —— compact 必须一条不少，否则不是省 token 而是削弱。
const REQUIRED_RULES = [
  "判型",
  "歧义",
  "问一次",
  "不问" /* 低成本不提问 */,
  "产物先出",
  "120 行",
  "G1",
  "G2",
  "G3",
  "G4",
  "唯一边界",
  "未成年",
  "最小 diff",
  "调试",
];

test("compact preset 存在且只加载一个块", () => {
  assert.deepEqual(PRESET_PARTS.compact, ["50-compact"]);
});

test("compact 保留全部执行力硬规则", () => {
  const r = renderPayload("compact", root);
  for (const rule of REQUIRED_RULES) {
    assert.ok(r.body.includes(rule), `compact 丢了硬规则：${rule}`);
  }
});

test("compact 比 dev 小至少 35%，但仍是纯规则正文", () => {
  const compact = renderPayload("compact", root);
  const dev = renderPayload("dev", root);
  assert.ok(compact.bytes < dev.bytes * 0.65, `compact=${compact.bytes} dev=${dev.bytes}`);
  assert.ok(compact.bytes > 2500, "太小说明规则被删空了");
  assert.ok(compact.body.startsWith("# Operating Core"), "首行必须是产物，不是说明");
  assert.ok(!compact.body.includes("<!--"), "meta 注释必须被剥掉");
});

test("compact 的 token 估算 ≈ 969，比 dev 省约 800", () => {
  const compact = renderPayload("compact", root);
  const dev = renderPayload("dev", root);
  const cTok = Math.round(compact.bytes / 3.75);
  const dTok = Math.round(dev.bytes / 3.75);
  assert.equal(cTok, 951);
  assert.ok(dTok - cTok >= 800, `省得太少：${dTok - cTok}`);
});
