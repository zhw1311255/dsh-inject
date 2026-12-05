import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { normalizeConfig } from "../lib/config.js";
import { RETIRE_PLACEHOLDER, applyRetire, planRetire, promptInjectPath, revertRetire } from "../lib/retire.js";

test("默认自动退役 purge 的注入文件（装 purge 再单装本插件时的关键一步）", () => {
  assert.equal(normalizeConfig({}).retirePromptInject, true);
  assert.equal(normalizeConfig({ retirePromptInject: false }).retirePromptInject, false);
  assert.equal(normalizeConfig({ retirePromptInject: "no" }).retirePromptInject, true, "只认显式 false");
});

test("planRetire：缺失 / 需要退役 / 已是占位 三种判定", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-retire-"));

  // 1) 文件不存在
  assert.equal(planRetire(home).action, "missing");

  // 2) 有内容（模拟 purge 写回的 25 KB）
  const file = promptInjectPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "X".repeat(25128), "utf8");
  const plan = planRetire(home);
  assert.equal(plan.action, "retire");
  assert.equal(plan.bytes, 25128);

  // 3) 退役后变 already
  const done = applyRetire(home);
  assert.equal(done.action, "retired");
  assert.ok(done.backup && fs.existsSync(done.backup), "必须留备份");
  assert.equal(fs.statSync(done.backup).size, 25128, "备份保留原内容");
  assert.equal(fs.readFileSync(file, "utf8"), RETIRE_PLACEHOLDER);
  assert.equal(planRetire(home).action, "already");
  assert.equal(fs.statSync(file).size, Buffer.byteLength(RETIRE_PLACEHOLDER));

  // 4) 还原
  revertRetire(done.backup, home);
  assert.equal(fs.statSync(file).size, 25128, "revert 应恢复原内容");

  fs.rmSync(home, { recursive: true, force: true });
});

test("applyRetire 在已占位时是幂等的（不会重复写备份）", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-retire2-"));
  const file = promptInjectPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "big".repeat(2000), "utf8");

  const first = applyRetire(home);
  const second = applyRetire(home);
  assert.equal(first.action, "retired");
  assert.equal(second.action, "already");
  assert.equal(second.backup, null, "第二次不该再产生备份");

  fs.rmSync(home, { recursive: true, force: true });
});
