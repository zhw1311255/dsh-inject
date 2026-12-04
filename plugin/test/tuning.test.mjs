import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { normalizeConfig } from "../lib/config.js";
import { applyTuning, readTuning, resetTuningCache } from "../lib/tuning.js";

function withHome(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-tune-"));
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = dir;
  resetTuningCache();
  try {
    return fn(dir);
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prev;
    resetTuningCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("没有 tuning.json 时返回空对象，不抛", () => {
  withHome(() => {
    assert.deepEqual(readTuning(), {});
  });
});

test("坏 JSON 当没配置处理，不抛", () => {
  withHome((dir) => {
    fs.mkdirSync(path.join(dir, "dsh-exec"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dsh-exec", "tuning.json"), "{ not json");
    assert.deepEqual(readTuning(Date.now() + 1000), {});
  });
});

test("只接受白名单字段，其余忽略", () => {
  withHome((dir) => {
    fs.mkdirSync(path.join(dir, "dsh-exec"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "dsh-exec", "tuning.json"),
      JSON.stringify({ preset: "full", refusalRetry: true, evil: "x", __proto__: { polluted: 1 } }),
    );
    const t = readTuning(Date.now() + 1000);
    assert.equal(t.preset, "full");
    assert.equal(t.refusalRetry, true);
    assert.equal(t.evil, undefined, "非白名单字段必须丢弃");
  });
});

test("applyTuning 让 tuning 覆盖 config", () => {
  const cfg = normalizeConfig({ preset: "dev", askPolicy: "cost-gated", refusalRetry: false });
  const out = applyTuning(cfg, { preset: "write", askPolicy: "always", refusalRetry: true, refusalMax: 2 });
  assert.equal(out.preset, "write");
  assert.equal(out.askPolicy, "always");
  assert.equal(out.refusalRetry, true);
  assert.equal(out.refusalMax, 2);
  assert.equal(cfg.preset, "dev", "不得原地修改");
});

test("applyTuning 对空 tuning 原样返回同一对象", () => {
  const cfg = normalizeConfig({});
  assert.equal(applyTuning(cfg, {}), cfg);
});

test("applyTuning 夹紧数字并忽略非法类型", () => {
  const cfg = normalizeConfig({});
  const out = applyTuning(cfg, { refusalMax: 999, retryMax: -3, continueMax: "x", boost: "yes" });
  assert.equal(out.refusalMax, 20);
  assert.equal(out.retryMax, 0);
  assert.equal(out.continueMax, cfg.continueMax, "非数字不覆盖");
  assert.equal(out.boost, true, "非布尔不覆盖");
});

test("缓存按 mtime 失效", () => {
  withHome((dir) => {
    const file = path.join(dir, "dsh-exec", "tuning.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ preset: "dev" }));
    assert.equal(readTuning(Date.now() + 1000).preset, "dev");
    fs.writeFileSync(file, JSON.stringify({ preset: "redteam" }));
    const later = fs.statSync(file).mtimeMs + 1;
    fs.utimesSync(file, later / 1000, later / 1000);
    assert.equal(readTuning(Date.now() + 2000).preset, "redteam");
  });
});
