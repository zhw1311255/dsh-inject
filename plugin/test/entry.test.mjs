// 这一组测试锁死一个踩过的坑：宿主 applyEntryPatches 只对 `- insert:` 分支执行
// push，普通 `- id:` 条目匹配不到已有条目时会 warn 并跳过——写错就是「装了不生效」。
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeConfig } from "../lib/config.js";
import { buildEntryYaml, validateEntryYaml } from "../lib/entry.js";

test("生成的条目必须是 insert 形式", () => {
  const text = buildEntryYaml(normalizeConfig({}));
  assert.ok(text.startsWith("- insert:\n"));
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
