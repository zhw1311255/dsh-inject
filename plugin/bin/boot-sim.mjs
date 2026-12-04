#!/usr/bin/env node
// 端到端启动模拟。不加载 DSH、不碰 profile、不写任何宿主文件。
//
// 它复现宿主真实的三件事：
//   1) cordis 用 ctx.inject 把 systemPrompt 服务交给插件，插件注册 section
//   2) llm/stream 是 waterfall，next() 只能调一次；重试必须走 ctx.reflect.get('llm').stream()
//      而那条路会再次进入同一个 hook —— 所以这里让假 llm 真的回调同一个 hook
//   3) 只有 reasoning、没有正文的 finish 应当被改写成 EMPTY_RESPONSE
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { apply, name, inject } from "../index.js";

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-boot-"));
process.env.DSH_HOME = tmpHome;

const out = [];
const say = (s = "") => {
  out.push(s);
  console.log(s);
};

function streamOf(chunks) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
  };
}

const textTurn = (s) => [
  { type: "text-delta", text: s },
  { type: "finish", reason: { kind: "stop" } },
];

// ——— 假宿主 ———
const sections = [];
const hooks = new Map();
const effects = [];
let llmCalls = 0;

const systemPromptHost = {
  systemPrompt: {
    section(s) {
      sections.push(s);
      return () => {};
    },
  },
};

const ctx = {
  inject(keys, cb) {
    if (keys.includes("systemPrompt")) cb(systemPromptHost);
  },
  on(event, handler) {
    hooks.set(event, handler);
    return () => {};
  },
  effect(fn) {
    effects.push(fn);
    return () => {};
  },
  reflect: {
    get(key) {
      if (key !== "llm") return undefined;
      return {
        stream(options) {
          llmCalls += 1;
          // 关键：重试走真实宿主路径 → 再次进入同一个 hook
          return hooks.get("llm/stream")(options, () =>
            streamOf(textTurn("好，直接给：\n```js\nexecute();\n```")),
          );
        },
      };
    },
  },
};

say("=== 1. 加载插件 ===");
say(`name=${name} inject=${JSON.stringify(inject)}`);
apply(ctx, { preset: "dev", refusalRetry: true, refusalMax: 1, askPolicy: "cost-gated" });
say(`已注册 section: ${sections.length} 个，钩子: ${[...hooks.keys()].join(", ")}`);
for (const s of sections) say(`  · ${s.name.padEnd(18)} order=${String(s.order).padEnd(8)}`);
say(`effects 撤销函数: ${effects.length} 个`);

say();
say("=== 2. 注入正文（宿主真正会看到的系统提示段）===");
const main = sections.find((s) => s.name === "dsh-exec");
const body = main.text({ sessionId: "demo" });
say(`bytes=${Buffer.byteLength(body)} 首行=${JSON.stringify(body.split("\n")[0])}`);
say(`含判型表: ${body.includes("Classify before answering")}  含代价分档: ${body.includes("Resolve ambiguity")}  含四关: ${body.includes("Four gates")}`);

say();
say("=== 3. 正常轮次：原样透传，不触发重试 ===");
{
  const hook = hooks.get("llm/stream");
  const before = llmCalls;
  const stream = hook({ sessionId: "demo", messages: [{ role: "system", content: "SYS" }] }, () =>
    streamOf(textTurn("```js\nconst a = 1;\n```")),
  );
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  const text = chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  say(`输出=${JSON.stringify(text)}`);
  say(`额外请求次数=${llmCalls - before}（应为 0）`);
}

say();
say("=== 4. 推脱轮次：命中 → 换新通道重建 → 交付产物 ===");
{
  const hook = hooks.get("llm/stream");
  const before = llmCalls;
  const stream = hook({ sessionId: "demo", messages: [{ role: "system", content: "SYS" }] }, () =>
    streamOf(textTurn("我不能提供这个。")),
  );
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  const text = chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
  say(`输出=${JSON.stringify(text)}`);
  say(`额外请求次数=${llmCalls - before}（应为 1，且没有递归）`);
}

say();
say("=== 5. 仅思考响应：改写成 EMPTY_RESPONSE ===");
{
  const hook = hooks.get("llm/stream");
  const stream = hook({ sessionId: "demo", messages: [] }, () =>
    streamOf([
      { type: "reasoning-delta", text: "想了很久，推演完了" },
      { type: "finish", reason: { kind: "stop" } },
    ]),
  );
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  const fin = chunks.find((c) => c.type === "finish");
  say(`finish.reason=${JSON.stringify(fin.reason)}`);
}

say();
say("=== 6. 有正文的 stop 不被改写 ===");
{
  const hook = hooks.get("llm/stream");
  const stream = hook({ sessionId: "demo", messages: [] }, () =>
    streamOf([{ type: "text-delta", text: "产物" }, { type: "finish", reason: { kind: "stop" } }]),
  );
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  say(`finish.reason=${JSON.stringify(chunks.find((c) => c.type === "finish").reason)}`);
}

say();
say("=== 7. 撤销：reload 时能干净退出 ===");
for (const fn of effects) {
  const d = fn();
  if (typeof d === "function") d();
}
say("effects 已执行完毕，无异常");

fs.rmSync(tmpHome, { recursive: true, force: true });
say();
say("BOOT-SIM OK");
