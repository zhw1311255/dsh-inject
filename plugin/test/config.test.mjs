import test from "node:test";
import assert from "node:assert/strict";

import {
  ASK_POLICIES,
  DEFAULTS,
  GLOBAL_PROMPT_ORDER,
  PRESETS,
  dshHome,
  normalizeConfig,
  resolveSourceDir,
} from "../lib/config.js";

test("默认值可被 normalizeConfig 完整还原", () => {
  const cfg = normalizeConfig({});
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.preset, DEFAULTS.preset);
  assert.equal(cfg.injectPosition, "head");
  assert.equal(cfg.askPolicy, "cost-gated");
  assert.equal(cfg.refusalRetry, false, "推脱重建默认必须关");
  assert.equal(cfg.autoContinue, false, "自动续跑默认必须关，否则和手动提交抢跑");
  assert.deepEqual(cfg.layers, { main: true, boost: true });
});

test("非法枚举回落到默认，不抛", () => {
  const cfg = normalizeConfig({ preset: "nope", injectPosition: "middle", askPolicy: "sometimes" });
  assert.ok(PRESETS.includes(cfg.preset));
  assert.equal(cfg.injectPosition, "head");
  assert.ok(ASK_POLICIES.includes(cfg.askPolicy));
});

test("数字被夹在合法区间内", () => {
  assert.equal(normalizeConfig({ refusalMax: 99 }).refusalMax, 3);
  assert.equal(normalizeConfig({ refusalMax: -5 }).refusalMax, 0);
  assert.equal(normalizeConfig({ retryMax: "abc" }).retryMax, DEFAULTS.retryMax);
  assert.equal(normalizeConfig({ continueMax: 1.9 }).continueMax, 1);
});

test("refusalRetry 需要显式 true 且预算 > 0", () => {
  assert.equal(normalizeConfig({ refusalRetry: true }).refusalRetry, true);
  assert.equal(normalizeConfig({ refusalRetry: "yes" }).refusalRetry, false);
  assert.equal(normalizeConfig({ refusalRetry: true, refusalMax: 0 }).refusalRetry, false);
});

test("列表字段去重、去空、preset 小写化", () => {
  const cfg = normalizeConfig({
    excludePresets: ["Dev", " dev ", "", 3, null],
    excludeSessions: ["a", "a", " b "],
  });
  assert.deepEqual(cfg.excludePresets, ["dev"]);
  assert.deepEqual(cfg.excludeSessions, ["a", "b"]);
});

test("layers 只认显式 false", () => {
  assert.deepEqual(normalizeConfig({ layers: { main: false } }).layers, { main: false, boost: true });
  assert.deepEqual(normalizeConfig({ layers: { main: 0 } }).layers, { main: true, boost: true });
});

test("resolveSourceDir 能在仓库布局下找到 parts", () => {
  const dir = resolveSourceDir("");
  assert.ok(dir.length > 0);
  assert.equal(resolveSourceDir(dir), dir);
});

test("dshHome 尊重 DSH_HOME", () => {
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = "C:/tmp/fake-home";
  try {
    assert.equal(dshHome(), "C:/tmp/fake-home");
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prev;
  }
});

test("section order 常量与 purge 口径一致", () => {
  assert.equal(GLOBAL_PROMPT_ORDER, -100000);
});
