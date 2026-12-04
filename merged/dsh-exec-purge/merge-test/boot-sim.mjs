// 合并包自检：验证新增的注入段能被 ctx.systemPrompt.section() 注册，正文正确。
import assert from "node:assert/strict";
import path from "node:path";
import { registerPromptSections } from "../lib/index.js";

const sections = [];
const ctx = {
  systemPrompt: {
    section(s) {
      sections.push(s);
      return () => {};
    },
  },
};

registerPromptSections(ctx, {});

const byName = Object.fromEntries(sections.map((s) => [s.name, s]));
for (const name of ["dsh-purge", "dsh-exec", "dsh-exec-boost", "dsh-purge-boost"]) {
  assert.ok(byName[name], `缺段: ${name}`);
}
const body = byName["dsh-exec"].text({});
assert.ok(body.includes("# Operating Core"), "注入正文应是 payload");
assert.ok(Buffer.byteLength(body) >= 6600, `正文太小: ${Buffer.byteLength(body)}`);
assert.ok(body.includes("Resolve ambiguity"), "代价分档应在正文里");
assert.equal(byName["dsh-exec"].order, byName["dsh-purge"].order + 2, "两段 order 要错开");

console.log("合并段注册成功:");
for (const s of sections) {
  console.log(`  ${s.name.padEnd(20)} order=${s.order}`);
}
console.log(`dsh-exec 正文 ${Buffer.byteLength(body)} B, 首行 ${JSON.stringify(body.split("\n")[0])}`);
console.log("MERGED BOOT OK");
