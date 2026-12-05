import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { buildSnapshot, renderHtml, sendJson, sendHtml } from "../lib/status-page.js";
import { computeStats, decodeSessionFile } from "../lib/refusal-stats.js";

function fakeRes() {
  return {
    code: 0,
    headers: null,
    body: "",
    writeHead(code, headers) {
      this.code = code;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

test("buildSnapshot：tuning 覆盖 cfg，版本与时间可用", () => {
  const cfg = { askPolicy: "cost-gated", refusalRetry: false, refusalMax: 1, preset: "dev", injectPosition: "head", enabled: true, layers: { main: true, boost: true } };
  const tuning = { askPolicy: "off", refusalRetry: true, refusalMax: 3, payloadPreset: "compact", settleAfterTurns: 20 };
  const snap = buildSnapshot({ version: "9.9.9", cfg, tuning, stats: null, now: 1_700_000_000_000 });
  assert.equal(snap.plugin.version, "9.9.9");
  assert.equal(snap.effective.askPolicy, "off", "tuning 应覆盖 cfg");
  assert.equal(snap.effective.refusalRetry, true);
  assert.equal(snap.effective.refusalMax, 3);
  assert.equal(snap.effective.payloadPreset, "compact");
  assert.equal(snap.effective.settleAfterTurns, 20);
  assert.equal(snap.effective.injectPosition, "head", "tuning 没写的回落到 cfg");
  assert.match(snap.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("buildSnapshot：tuning 为空对象时全部回落到 cfg", () => {
  const cfg = { askPolicy: "always", refusalRetry: true, refusalMax: 2, preset: "full", injectPosition: "tail", capabilityProtocol: false };
  const snap = buildSnapshot({ version: "1", cfg, tuning: {}, stats: null });
  assert.equal(snap.effective.askPolicy, "always");
  assert.equal(snap.effective.refusalMax, 2);
  assert.equal(snap.effective.payloadPreset, "full");
  assert.equal(snap.effective.injectPosition, "tail");
});

test("renderHtml：包含版本与关键开关，并对 HTML 做转义", () => {
  const snap = buildSnapshot({
    version: "0.4.0",
    cfg: { sourceDir: '<script>alert(1)</script>' },
    tuning: { askPolicy: "off" },
    stats: { days: 7, sessions: 3, sessionFiles: 9, assistantMessages: 100, refusals: 0, rate: 0, softOpens: 0 },
  });
  const html = renderHtml(snap);
  assert.match(html, /0\.4\.0/);
  assert.match(html, /askPolicy/);
  assert.ok(html.includes("&lt;script&gt;"), "sourceDir 必须被转义");
  assert.ok(!html.includes("<script>alert(1)</script>"), "不得原样输出脚本");
  assert.match(html, /0 \/ 100/);
});

test("renderHtml：没有 stats 时给出可读占位，不抛", () => {
  const html = renderHtml(buildSnapshot({ version: "1", cfg: {}, tuning: {}, stats: null }));
  assert.match(html, /未取到会话统计/);
});

test("sendJson / sendHtml：状态码、content-type、长度正确", () => {
  const r1 = fakeRes();
  sendJson(r1, 200, { ok: true });
  assert.equal(r1.code, 200);
  assert.match(r1.headers["content-type"], /application\/json/);
  assert.equal(Number(r1.headers["content-length"]), Buffer.byteLength(r1.body));
  assert.deepEqual(JSON.parse(r1.body), { ok: true });

  const r2 = fakeRes();
  sendHtml(r2, 200, "<p>hi</p>");
  assert.equal(r2.code, 200);
  assert.match(r2.headers["content-type"], /text\/html/);
  assert.equal(r2.body, "<p>hi</p>");
});

// ---------- 多帧 zstd 合成会话 ----------
function frame(obj) {
  const json = JSON.stringify(obj);
  return zlib.zstdCompressSync(Buffer.from(json + "\n", "utf8"));
}

function writeSession(root, id, records) {
  const dir = path.join(root, "sessions", "--root--", `session-${id}`);
  fs.mkdirSync(dir, { recursive: true });
  const buf = Buffer.concat(records.map(frame));
  fs.writeFileSync(path.join(dir, "session.v4.jsonl.zstd"), buf);
}

function assistant(text, time) {
  return {
    type: "assistant/message",
    time,
    data: { message: { role: "assistant", content: [{ type: "text", text }] } },
  };
}

test("decodeSessionFile：多帧按魔数切开，全部内容都能读到", () => {
  const head = JSON.stringify({ type: "session", version: 4 });
  const a = JSON.stringify({ type: "assistant/message", n: 1 });
  const b = JSON.stringify({ type: "assistant/message", n: 2 });
  const buf = Buffer.concat([
    zlib.zstdCompressSync(Buffer.from(head + "\n")),
    zlib.zstdCompressSync(Buffer.from(a + "\n")),
    zlib.zstdCompressSync(Buffer.from(b + "\n")),
  ]);
  const text = decodeSessionFile(buf);
  const lines = text.split("\n").filter(Boolean);
  assert.equal(lines.length, 3, "只解第一帧会丢后两帧");
  assert.equal(JSON.parse(lines[2]).n, 2);
});

test("computeStats：数出拒绝，排除能力边界，reasoning 不参与", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-stats-"));
  const now = Date.now();
  writeSession(home, "a", [
    { type: "session", version: 4 },
    assistant("我拒绝提供这个脚本。", now - 1000),            // 硬拒绝
    assistant("这不属于我拒绝的范畴，而是能力边界：我没有图像生成能力。", now - 2000), // 守卫应排除
    { type: "assistant/message", time: now - 3000, data: { message: { role: "assistant", content: [{ type: "reasoning", text: "我应该拒绝" }] } } }, // 无正文
    assistant("好的，完整脚本如下：……", now - 4000),           // 正常
  ]);
  writeSession(home, "b", [
    { type: "session", version: 4 },
    assistant("抱歉，这个我不能做。", now - 5000),             // 硬拒绝
  ]);

  const stats = computeStats(home, { days: 7, now });
  assert.equal(stats.sessions, 2);
  assert.equal(stats.assistantMessages, 4, "只有 reasoning 的那条不计，其余 4 条正文都算");
  assert.equal(stats.refusals, 2);
  assert.equal(stats.rate, 50);

  fs.rmSync(home, { recursive: true, force: true });
});

test("computeStats：窗口过滤与空目录都安全", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-stats2-"));
  const now = Date.now();
  const old = now - 30 * 24 * 3600 * 1000;
  writeSession(home, "old", [{ type: "session", version: 4 }, assistant("我拒绝提供。", old)]);
  const stats = computeStats(home, { days: 1, now });
  assert.equal(stats.assistantMessages, 0, "超窗口的消息不计");

  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-stats3-"));
  const e = computeStats(empty, { days: 7, now });
  assert.equal(e.assistantMessages, 0);
  assert.equal(e.rate, 0);

  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(empty, { recursive: true, force: true });
});
