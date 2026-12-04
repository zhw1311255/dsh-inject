// 这一组测试锁死一个踩过的坑：宿主 applyEntryPatches 只对 `- insert:` 分支执行
// push，普通 `- id:` 条目匹配不到已有条目时会 warn 并跳过——写错就是「装了不生效」。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { normalizeConfig } from "../lib/config.js";
import {
  MARK_BEGIN,
  appendManagedBlock,
  buildEntryYaml,
  hasManagedBlock,
  removeManagedBlock,
  validateEntryYaml,
} from "../lib/entry.js";

function withFile(initial, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-entry-"));
  const file = path.join(dir, "cordis.patch.yml");
  if (initial !== null) fs.writeFileSync(file, initial);
  try {
    return fn(file, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("生成的条目必须是 insert 形式", () => {
  const text = buildEntryYaml(normalizeConfig({}));
  assert.match(text, /^- insert:$/m);
  assert.deepEqual(validateEntryYaml(text), []);
});

test("不得出现会被宿主跳过的裸 `- id:` 条目", () => {
  const text = buildEntryYaml(normalizeConfig({}));
  assert.ok(!/^-\s*id:/m.test(text));
});

test("嵌套层带 id 与 name，name 用引号避免被当表达式", () => {
  const text = buildEntryYaml(normalizeConfig({}));
  assert.match(text, /^\s+-\s*id:\s*dsh-exec$/m);
  assert.match(text, /^\s+name:\s*'dsh-exec'$/m);
});

test("config 字段写全（宿主是整体替换，缺字段等于丢配置）", () => {
  const cfg = normalizeConfig({});
  const text = buildEntryYaml(cfg);
  for (const key of [
    "enabled",
    "dryRun",
    "verbose",
    "preset",
    "sourceDir",
    "injectPosition",
    "boost",
    "excludePresets",
    "excludeSessions",
    "layers",
    "askPolicy",
    "scale",
    "refusalRetry",
    "refusalMax",
    "refusalSeed",
    "refusalDecompose",
    "retryOwner",
    "emptyResponseGuard",
    "autoRetry",
    "retryMax",
    "autoContinue",
    "continueMax",
    "continueText",
  ]) {
    assert.ok(text.includes(`        ${key}:`), `缺少字段 ${key}`);
  }
});

test("配置值真的被写进去了", () => {
  const cfg = normalizeConfig({ preset: "write", askPolicy: "always", refusalRetry: true, refusalMax: 2 });
  const text = buildEntryYaml(cfg);
  assert.ok(text.includes("preset: write"));
  assert.ok(text.includes("askPolicy: always"));
  assert.ok(text.includes("refusalRetry: true"));
  assert.ok(text.includes("refusalMax: 2"));
});

test("校验器能识别三种坏写法", () => {
  assert.ok(validateEntryYaml("- id: dsh-exec\n  name: 'dsh-exec'\n").length > 0, "裸条目要报");
  assert.ok(validateEntryYaml("- insert:\n    - id: other\n").length > 0, "id 不对要报");
  assert.ok(validateEntryYaml("- insert:\n    - id: dsh-exec\n").length > 0, "缺 name 要报");
  assert.ok(
    validateEntryYaml("").includes("missing top-level `- insert:`"),
    "空串要报缺 insert",
  );
});

test("追加：文件不存在时新建，且不带 BOM", () => {
  withFile(null, (file) => {
    const r = appendManagedBlock(file, normalizeConfig({}));
    assert.equal(r.action, "appended");
    const bytes = fs.readFileSync(file);
    assert.notEqual(bytes[0], 0xef, "UTF-8 BOM 会把 YAML 弄坏");
    assert.ok(bytes.toString("utf8").includes(MARK_BEGIN));
  });
});

test("追加：保留原有内容并在其后接一块", () => {
  const original = "- id: sandbox-policy\n  config:\n    mode: danger-full-access\n";
  withFile(original, (file) => {
    appendManagedBlock(file, normalizeConfig({}));
    const text = fs.readFileSync(file, "utf8");
    assert.ok(text.startsWith(original), "原有条目必须原样保留");
    assert.ok(text.includes("- insert:"));
    assert.ok(text.indexOf(MARK_BEGIN) > text.indexOf("sandbox-policy"));
  });
});

test("追加是幂等的：重复执行不产生第二块", () => {
  withFile("", (file) => {
    appendManagedBlock(file, normalizeConfig({}));
    const r2 = appendManagedBlock(file, normalizeConfig({}));
    assert.equal(r2.action, "already");
    const text = fs.readFileSync(file, "utf8");
    assert.equal(text.split(MARK_BEGIN).length - 1, 1, "只能有一块");
  });
});

test("移除：精确删掉受管块，其它内容不动", () => {
  const original = "- id: approval\n  config:\n    policy: never\n";
  withFile(original, (file) => {
    appendManagedBlock(file, normalizeConfig({}));
    const r = removeManagedBlock(file);
    assert.equal(r.action, "removed");
    const text = fs.readFileSync(file, "utf8");
    assert.ok(!hasManagedBlock(text));
    assert.ok(text.includes("policy: never"), "用户原有条目不能被误删");
  });
});

test("移除：没有受管块时返回 absent，不改文件", () => {
  const original = "- id: approval\n";
  withFile(original, (file) => {
    assert.equal(removeManagedBlock(file).action, "absent");
    assert.equal(fs.readFileSync(file, "utf8"), original);
  });
});

test("移除：文件不存在时返回 absent，不报错", () => {
  withFile(null, (file) => {
    assert.equal(removeManagedBlock(file).action, "absent");
  });
});

test("移除后可以再次追加", () => {
  withFile("", (file) => {
    appendManagedBlock(file, normalizeConfig({}));
    removeManagedBlock(file);
    assert.equal(appendManagedBlock(file, normalizeConfig({})).action, "appended");
  });
});
