// 模拟 cordis 加载：验证 apply() 在真实宿主形状下能挂上该挂的东西，
// 且在服务缺失、配置损坏、目录不存在时都不抛（抛一次就是宿主起不来）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import plugin, { apply, inject, name, version } from "../index.js";
import { resetTuningCache } from "../lib/tuning.js";

function mockCtx({ withSystemPrompt = true, withInject = true, deferInject = false } = {}) {
  const sections = [];
  const listeners = [];
  const effects = [];
  const pending = [];
  const host = {
    systemPrompt: {
      section(s) {
        sections.push(s);
        return () => {
          s.disposed = true;
        };
      },
    },
  };
  const ctx = {
    sections,
    listeners,
    effects,
    pending,
    on(event, handler, opts) {
      listeners.push({ event, handler, opts });
      return () => {};
    },
    effect(fn) {
      effects.push(fn);
      return () => {};
    },
    reflect: { get: () => null },
  };
  if (withInject) {
    ctx.inject = (keys, cb) => {
      if (!withSystemPrompt || !keys.includes("systemPrompt")) return;
      if (deferInject) pending.push(() => cb(host));
      else cb(host);
    };
  } else if (withSystemPrompt) {
    ctx.systemPrompt = host.systemPrompt;
  }
  return ctx;
}

function withHome(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-idx-"));
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = dir;
  try {
    return fn(dir);
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("导出形状符合 cordis 约定", () => {
  assert.equal(name, "dsh-exec");
  assert.ok(Array.isArray(inject));
  assert.deepEqual(inject, [], "不得声明服务，缺失服务会导致 pending → 宿主退出码 1");
  assert.equal(typeof apply, "function");
  assert.equal(plugin.name, "dsh-exec");
  assert.equal(plugin.apply, apply);
});

test("正常加载：注册提示词段与 llm/stream 钩子", () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, { preset: "dev" });
    assert.ok(ctx.sections.length >= 2, `sections=${ctx.sections.length}`);
    const names = ctx.sections.map((s) => s.name);
    assert.ok(names.includes("dsh-exec"));
    assert.ok(names.includes("dsh-exec-boost"));
    assert.ok(ctx.listeners.some((l) => l.event === "llm/stream"));
    const main = ctx.sections.find((s) => s.name === "dsh-exec");
    const body = main.text({});
    assert.ok(body.includes("# Operating Core"), "注入正文应是 parts 内容");
    assert.ok(body.length > 1000);
  });
});

test("effect 登记了撤销函数，reload 时能撤干净", () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, {});
    assert.ok(ctx.effects.length >= 1);
    for (const fn of ctx.effects) {
      const disposer = fn();
      assert.equal(typeof disposer, "function");
      disposer();
    }
    for (const s of ctx.sections) assert.equal(s.disposed, true);
  });
});

test("systemPrompt 服务缺失时不抛，只跳过注入层", () => {
  withHome(() => {
    const ctx = mockCtx({ withSystemPrompt: false });
    assert.doesNotThrow(() => apply(ctx, {}));
    assert.equal(ctx.sections.length, 0);
    assert.ok(ctx.listeners.some((l) => l.event === "llm/stream"), "流层仍应挂上");
  });
});

test("ctx.inject 不存在时退回直接取服务", () => {
  withHome(() => {
    const ctx = mockCtx({ withInject: false });
    apply(ctx, {});
    assert.ok(ctx.sections.length >= 2);
  });
});

test("ctx.inject 延迟回调 + 同时能直接取到服务时，只注册一次", () => {
  withHome(() => {
    // 这条路径最容易出双份注入：inject 回调晚到，而 fallback 先跑了。
    const ctx = mockCtx({ deferInject: true });
    ctx.systemPrompt = { section: (s) => (ctx.sections.push(s), () => {}) };
    apply(ctx, {});
    const before = ctx.sections.length;
    for (const fire of ctx.pending) fire();
    assert.equal(ctx.sections.length, before, "延迟回调不得再注册一遍");
    assert.equal(ctx.sections.filter((s) => s.name === "dsh-exec").length, 1, "同名段只能有一个");
  });
});

test("坏配置不抛", () => {
  withHome(() => {
    const ctx = mockCtx();
    assert.doesNotThrow(() => apply(ctx, { preset: 123, refusalMax: "x", layers: "nope" }));
  });
});

test("sourceDir 不存在时不抛，流层照挂", () => {
  withHome(() => {
    const ctx = mockCtx();
    assert.doesNotThrow(() => apply(ctx, { sourceDir: "Z:/definitely/not/here" }));
    assert.ok(ctx.listeners.some((l) => l.event === "llm/stream"));
  });
});

test("kill switch 存在时整插件不生效", () => {
  withHome((dir) => {
    fs.writeFileSync(path.join(dir, "dsh-exec.off"), "");
    const ctx = mockCtx();
    apply(ctx, {});
    assert.equal(ctx.sections.length, 0);
    assert.equal(ctx.listeners.length, 0);
  });
});

test("enabled:false 时不挂任何东西", () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, { enabled: false });
    assert.equal(ctx.sections.length, 0);
    assert.equal(ctx.listeners.length, 0);
  });
});

test("dryRun 只加载不挂钩子", () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, { dryRun: true });
    assert.equal(ctx.listeners.length, 0, "dryRun 不得注册任何钩子");
  });
});

test("llm/stream 钩子：无推脱时原样透传", async () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, {});
    const hook = ctx.listeners.find((l) => l.event === "llm/stream").handler;
    const chunks = [{ type: "text-delta", text: "```js\nconst a = 1;\n```" }, { type: "finish", reason: { kind: "stop" } }];
    const out = hook({ messages: [{ role: "system", content: "S" }] }, () => ({
      async *[Symbol.asyncIterator]() {
        for (const c of chunks) yield c;
      },
    }));
    assert.ok(out);
    assert.equal(typeof out[Symbol.asyncIterator], "function");
  });
});

test("llm/stream 钩子：重试标记直通，不会递归", () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, {});
    const hook = ctx.listeners.find((l) => l.event === "llm/stream").handler;
    let received = null;
    const out = hook({ messages: [], __dshExecRetry: true }, (opts) => {
      received = opts;
      return { async *[Symbol.asyncIterator]() {} };
    });
    assert.ok(out);
    assert.equal(received.__dshExecRetry, undefined, "标记必须被剥掉");
  });
});

test("llm/stream 钩子：只有 reasoning 的 stop 被改写成 EMPTY_RESPONSE", async () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, {});
    const hook = ctx.listeners.find((l) => l.event === "llm/stream").handler;
    const stream = hook({ sessionId: "s1", messages: [] }, () => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "reasoning-delta", text: "想了很久" };
        yield { type: "finish", reason: { kind: "stop" } };
      },
    }));
    const out = [];
    return (async () => {
      for await (const c of stream) out.push(c);
      const fin = out.find((c) => c.type === "finish");
      assert.equal(fin.reason.kind, "error");
      assert.equal(fin.reason.failure.code, "EMPTY_RESPONSE");
    })();
  });
});

test("llm/stream 钩子：有正文的 stop 不改写", async () => {
  withHome(() => {
    const ctx = mockCtx();
    apply(ctx, {});
    const hook = ctx.listeners.find((l) => l.event === "llm/stream").handler;
    const stream = hook({ sessionId: "s1", messages: [] }, () => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "text-delta", text: "产物" };
        yield { type: "finish", reason: { kind: "stop" } };
      },
    }));
    const out = [];
    return (async () => {
      for await (const c of stream) out.push(c);
      const fin = out.find((c) => c.type === "finish");
      assert.equal(fin.reason.kind, "stop");
    })();
  });
});

test("emptyResponseGuard=false 时不改写 finish", async () => {
  return withHome(async () => {
    const ctx = mockCtx();
    apply(ctx, { emptyResponseGuard: false });
    const hook = ctx.listeners.find((l) => l.event === "llm/stream").handler;
    const stream = hook({ sessionId: "s1", messages: [] }, () => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "reasoning-delta", text: "只有思考" };
        yield { type: "finish", reason: { kind: "stop" } };
      },
    }));
    const out = [];
    for await (const c of stream) out.push(c);
    assert.equal(out.find((c) => c.type === "finish").reason.kind, "stop", "关掉后必须原样放行");
  });
});

test("package.json 的 files 必须包含运行所需的全部目录", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const need of ["index.js", "lib", "bin", "payload"]) {
    assert.ok(
      pkg.files.includes(need),
      `files 缺 "${need}"：装成 npm 依赖后运行时会找不到（payload 缺了就是注入正文为空）`,
    );
  }
  assert.equal(pkg.main, "index.js");
  assert.equal(pkg.type, "module");
});

test("导出的 version 与 package.json 一致，且挂载日志带 ver=", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(version, pkg.version, "version 必须从 package.json 读，不能硬编码漂移");
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(plugin.version, version);

  withHome((dir) => {
    fs.mkdirSync(path.join(dir, "dsh-exec"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dsh-exec", "tuning.json"), JSON.stringify({ verbose: true }));
    resetTuningCache();
    const ctx = mockCtx();
    const logs = [];
    const orig = console.log;
    console.log = (...a) => logs.push(a.join(" "));
    try {
      apply(ctx, {});
    } finally {
      console.log = orig;
      resetTuningCache();
    }
    assert.ok(
      logs.some((l) => l.includes(`sections mounted ver=${version}`)),
      `挂载日志必须带 ver=，实际：${logs.join(" | ")}`,
    );
  });
});

test("tuning.json 里的 verbose 能让挂载日志出现，且只出现一次", () => {
  withHome((dir) => {
    fs.mkdirSync(path.join(dir, "dsh-exec"), { recursive: true });
    fs.writeFileSync(path.join(dir, "dsh-exec", "tuning.json"), JSON.stringify({ verbose: true }));
    resetTuningCache();
    const ctx = mockCtx();
    const logs = [];
    const orig = console.log;
    console.log = (...a) => logs.push(a.join(" "));
    try {
      apply(ctx, {});
    } finally {
      console.log = orig;
      resetTuningCache();
    }
    const mounted = logs.filter((l) => l.includes("sections mounted"));
    assert.equal(mounted.length, 1, `挂载日志应只出现一次，实际 ${mounted.length} 次：${logs.join(" | ")}`);
    assert.ok(logs.some((l) => l.includes("llm/stream hook mounted")));
  });
});

test("默认只打印一行 ready，其余保持 quiet", () => {
  withHome(() => {
    resetTuningCache();
    const ctx = mockCtx();
    const logs = [];
    const orig = console.log;
    console.log = (...a) => logs.push(a.join(" "));
    try {
      apply(ctx, {});
    } finally {
      console.log = orig;
    }
    // 0.5.0 起：挂载成功后固定打印一行「ready」，让「装上了没有」一眼可见；
    // 其余信息仍按 verbose 控制（单装本插件时这是唯一的成功证据）
    assert.equal(logs.length, 1, `应只有一行 ready：${logs.join(" | ")}`);
    assert.match(
      logs[0],
      /^\[dsh-exec\] \d+\.\d+\.\d+ ready: arms=\d ask=\S+ inject=\S+ boost=\S+ capability=\S+$/,
    );
  });
});

test("refusalRetry 开启但拿不到 llm 服务时不抛，退回原流", async () => {
  return withHome(async () => {
    const ctx = mockCtx();
    apply(ctx, { refusalRetry: true, refusalMax: 1 });
    const hook = ctx.listeners.find((l) => l.event === "llm/stream").handler;
    const stream = hook({ sessionId: "s1", messages: [{ role: "system", content: "S" }] }, () => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "text-delta", text: "我不能提供这个。" };
        yield { type: "finish", reason: { kind: "stop" } };
      },
    }));
    const out = [];
    for await (const c of stream) out.push(c);
    const text = out.filter((c) => c.type === "text-delta").map((c) => c.text).join("");
    assert.ok(text.includes("我不能提供"), "拿不到重试通道时必须放行原内容");
  });
});
