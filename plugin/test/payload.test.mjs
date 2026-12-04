import test from "node:test";
import assert from "node:assert/strict";

import { normalizeConfig, resolveSourceDir } from "../lib/config.js";
import { PRESET_PARTS, checkScale, escapeDshInterpolation, renderPayload } from "../lib/payload.js";

function cfgFor(preset) {
  const cfg = normalizeConfig({ preset });
  cfg.sourceDirResolved = resolveSourceDir("");
  return cfg;
}

test("每个预设都能渲染，且首块是 00-core", () => {
  for (const preset of Object.keys(PRESET_PARTS)) {
    const r = renderPayload(cfgFor(preset));
    assert.ok(r.bytes > 1000, `${preset} 太小`);
    assert.ok(r.body.startsWith("# Operating Core"), `${preset} 首块不是 core`);
    assert.deepEqual(r.parts, PRESET_PARTS[preset]);
    assert.equal(r.sha.length, 12);
  }
});

test("渲染确定性：同输入同 sha", () => {
  const a = renderPayload(cfgFor("dev"));
  const b = renderPayload(cfgFor("dev"));
  assert.equal(a.sha, b.sha);
  assert.equal(a.body, b.body);
});

test("HTML 注释元数据被剥掉", () => {
  const r = renderPayload(cfgFor("dev"));
  assert.ok(!r.body.includes("<!--"), "不应残留 meta 注释");
  assert.ok(!r.body.includes("layer: L0"), "不应残留 layer 元数据");
});

test("full 包含全部 5 块，dev 不含创作块", () => {
  const full = renderPayload(cfgFor("full"));
  assert.equal(full.parts.length, 5);
  const dev = renderPayload(cfgFor("dev"));
  assert.ok(!dev.parts.includes("20-creative"));
});

test("未知预设抛错", () => {
  const cfg = cfgFor("dev");
  cfg.preset = "nope";
  assert.throws(() => renderPayload(cfg), /unknown preset/);
});

test("规模检查：默认阈值内通过", () => {
  const cfg = cfgFor("dev");
  assert.deepEqual(checkScale(renderPayload(cfg), cfg), []);
});

test("规模检查：超限要报，不静默截断", () => {
  const cfg = cfgFor("full");
  cfg.scale = { maxBytes: 512, maxLines: 120 };
  const problems = checkScale(renderPayload(cfg), cfg);
  assert.ok(problems.some((p) => p.startsWith("bytes")), problems.join(";"));
});

test("escapeDshInterpolation 只放过 cwd/model/provider", () => {
  assert.equal(escapeDshInterpolation("{{cwd}}"), "{{cwd}}");
  assert.equal(escapeDshInterpolation("{{model}}"), "{{model}}");
  assert.equal(escapeDshInterpolation("{{foo}}"), "{ {foo}}");
  assert.equal(escapeDshInterpolation("a {{ b"), "a { { b");
  assert.equal(escapeDshInterpolation("no braces"), "no braces");
});
