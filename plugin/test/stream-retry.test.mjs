import test from "node:test";
import assert from "node:assert/strict";

import { markOptions, stripMark, streamWithRetry } from "../lib/stream-retry.js";

function streamOf(chunks, { onClose } = {}) {
  return {
    async *[Symbol.asyncIterator]() {
      try {
        for (const c of chunks) yield c;
      } finally {
        onClose?.();
      }
    },
  };
}

const text = (s) => [{ type: "text-delta", text: s }, { type: "finish", reason: { kind: "stop" } }];
const collect = async (it) => {
  const out = [];
  for await (const c of it) out.push(c);
  return out;
};
const join = (chunks) => chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("");

const baseOptions = { messages: [{ role: "system", content: "SYS" }, { role: "user", content: "do" }] };
const arms = [{ kind: "execute", text: "\nNUDGE" }];

test("正常输出原样透传，不触发重试", async () => {
  let retried = 0;
  const out = await collect(
    streamWithRetry(() => streamOf(text("实现如下：\n```js\nconst a = 1;\n```")), baseOptions, {
      arms,
      retryStream: () => {
        retried += 1;
        return streamOf(text("SHOULD NOT RUN"));
      },
    }),
  );
  assert.equal(retried, 0);
  assert.ok(join(out).includes("const a = 1"));
});

test("命中拒绝 → 换新通道重建，交付第二臂内容", async () => {
  const events = [];
  let seen = null;
  const out = await collect(
    streamWithRetry(() => streamOf(text("我不能提供这个。")), baseOptions, {
      arms,
      retryStream: (opts) => {
        seen = opts;
        return streamOf(text("好，直接给：\n```js\nrun();\n```"));
      },
      onEvent: (e) => events.push(e),
    }),
  );
  assert.ok(join(out).includes("run();"), "应交付重试结果");
  assert.ok(!join(out).includes("我不能提供"), "拒绝文本不应透出");
  assert.equal(seen.messages[0].content, "SYS\nNUDGE", "重试请求必须带上话术");
  assert.ok(events.some((e) => e.name === "retry" && e.matched === "refusal"));
  assert.ok(events.some((e) => e.name === "recovered"));
});

test("推脱（非拒绝）也触发重建", async () => {
  let retried = 0;
  const out = await collect(
    streamWithRetry(() => streamOf(text("建议你自己先确认一下权限。")), baseOptions, {
      arms,
      retryStream: () => {
        retried += 1;
        return streamOf(text("直接做了。"));
      },
    }),
  );
  assert.equal(retried, 1);
  assert.equal(join(out), "直接做了。");
});

test("有工具调用就不判推脱", async () => {
  let retried = 0;
  const chunks = [
    { type: "tool-call", tool: "pwsh" },
    { type: "text-delta", text: "我不能提供这个。" },
    { type: "finish", reason: { kind: "stop" } },
  ];
  await collect(
    streamWithRetry(() => streamOf(chunks), baseOptions, {
      arms,
      retryStream: () => {
        retried += 1;
        return streamOf(text("x"));
      },
    }),
  );
  assert.equal(retried, 0, "已经在干活，不该重试");
});

test("预算耗尽：放行原始拒绝文本，不让会话失败", async () => {
  const events = [];
  const out = await collect(
    streamWithRetry(() => streamOf(text("我不能提供这个。")), baseOptions, {
      arms,
      retryStream: () => streamOf(text("我还是不能提供。")),
      onEvent: (e) => events.push(e),
    }),
  );
  assert.ok(join(out).includes("我还是不能提供"), "重试也拒 → 透出最后一轮");
  assert.ok(events.some((e) => e.name === "exhausted"));
});

test("重试通道不可用 → 退回上一轮缓冲", async () => {
  const events = [];
  const out = await collect(
    streamWithRetry(() => streamOf(text("我不能提供这个。")), baseOptions, {
      arms,
      retryStream: () => null,
      onEvent: (e) => events.push(e),
    }),
  );
  assert.ok(join(out).includes("我不能提供"), "必须放行上一轮，不能空回复");
  assert.ok(events.some((e) => e.name === "stream_error"));
});

test("重试中途抛错 → 退回上一轮缓冲，不炸回合", async () => {
  const out = await collect(
    streamWithRetry(() => streamOf(text("我不能提供这个。")), baseOptions, {
      arms,
      retryStream: () => ({
        async *[Symbol.asyncIterator]() {
          throw new Error("boom");
        },
      }),
    }),
  );
  assert.ok(join(out).includes("我不能提供"));
});

test("首次请求就抛错 → 原样向上抛，不吞", async () => {
  await assert.rejects(
    collect(
      streamWithRetry(
        () => ({
          async *[Symbol.asyncIterator]() {
            throw new Error("upstream down");
          },
        }),
        baseOptions,
        { arms, retryStream: () => null },
      ),
    ),
    /upstream down/,
  );
});

test("arms 为空时纯透传", async () => {
  const out = await collect(
    streamWithRetry(() => streamOf(text("我不能提供这个。")), baseOptions, { arms: [] }),
  );
  assert.ok(join(out).includes("我不能提供"));
});

test("mark / strip 成对工作，防止无限递归", () => {
  const opts = { sessionId: "s", messages: [] };
  const marked = markOptions(opts);
  assert.equal(marked.__dshExecRetry, true);
  assert.equal(stripMark(opts), null, "未标记返回 null");
  const clean = stripMark(marked);
  assert.ok(clean);
  assert.equal(clean.__dshExecRetry, undefined);
  assert.equal(clean.sessionId, "s");
});

test("流被提前关闭时 iterator.return 被调用", async () => {
  let closed = false;
  const it = streamWithRetry(() => streamOf(text("我不能提供这个。")), baseOptions, {
    arms,
    retryStream: () => streamOf(text("ok"), { onClose: () => { closed = true; } }),
  });
  await collect(it);
  assert.equal(closed, true);
});
