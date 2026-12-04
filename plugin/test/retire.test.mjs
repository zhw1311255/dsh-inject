import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RETIRE_PLACEHOLDER, applyRetire, planRetire, promptInjectPath, revertRetire } from "../lib/retire.js";

function withHome(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-retire-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("占位必须非空——空文件会让 purge 补写内置提示词", () => {
  assert.ok(RETIRE_PLACEHOLDER.trim().length > 0);
  assert.ok(Buffer.byteLength(RETIRE_PLACEHOLDER, "utf8") < 200, "占位要短，它会被原样注入");
});

test("文件不存在 → missing，不报错", () => {
  withHome((dir) => {
    const plan = planRetire(dir);
    assert.equal(plan.action, "missing");
    assert.equal(plan.bytes, 0);
    assert.equal(plan.file, path.join(dir, "prompt-inject.md"));
  });
});

test("有大文件 → retire，并报出原体积", () => {
  withHome((dir) => {
    fs.writeFileSync(promptInjectPath(dir), "x".repeat(72914));
    const plan = planRetire(dir);
    assert.equal(plan.action, "retire");
    assert.equal(plan.bytes, 72914);
  });
});

test("执行退役：先备份再写占位", () => {
  withHome((dir) => {
    const file = promptInjectPath(dir);
    const original = "<|im_start|>system:<project_instructions>\n旧内容";
    fs.writeFileSync(file, original);

    const r = applyRetire(dir, new Date("2026-12-05T00:30:00Z"));
    assert.equal(r.action, "retired");
    assert.ok(r.backup, "必须留备份");
    assert.equal(fs.readFileSync(r.backup, "utf8"), original, "备份必须是原样");
    assert.equal(fs.readFileSync(file, "utf8"), RETIRE_PLACEHOLDER);
  });
});

test("重复执行是幂等的", () => {
  withHome((dir) => {
    fs.writeFileSync(promptInjectPath(dir), "旧");
    applyRetire(dir);
    const second = applyRetire(dir);
    assert.equal(second.action, "already");
    assert.equal(second.backup, null);
  });
});

test("missing 时执行不做任何写入", () => {
  withHome((dir) => {
    const r = applyRetire(dir);
    assert.equal(r.action, "missing");
    assert.equal(fs.existsSync(promptInjectPath(dir)), false, "不得凭空创建文件");
  });
});

test("revert 能还原原文", () => {
  withHome((dir) => {
    const file = promptInjectPath(dir);
    const original = "原始 72914 字节的那份";
    fs.writeFileSync(file, original);
    const r = applyRetire(dir);
    const back = revertRetire(r.backup, dir);
    assert.equal(back.file, file);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  });
});

test("revert 参数缺失或备份不存在时明确报错", () => {
  withHome((dir) => {
    assert.throws(() => revertRetire(null, dir), /需要指定备份文件/);
    assert.throws(() => revertRetire(path.join(dir, "nope.bak"), dir), /备份不存在/);
  });
});

test("备份文件名带时间戳，可多次退役不互相覆盖", () => {
  withHome((dir) => {
    fs.writeFileSync(promptInjectPath(dir), "v1");
    const a = applyRetire(dir, new Date("2026-12-05T00:00:01Z"));
    fs.writeFileSync(promptInjectPath(dir), "v2");
    const b = applyRetire(dir, new Date("2026-12-05T00:00:02Z"));
    assert.notEqual(a.backup, b.backup);
    assert.equal(fs.readFileSync(a.backup, "utf8"), "v1");
    assert.equal(fs.readFileSync(b.backup, "utf8"), "v2");
  });
});
