import test from "node:test";
import assert from "node:assert/strict";

import { normalizeConfig } from "../lib/config.js";
import { buildFallbackArms } from "../lib/nudge.js";
import { streamWithRetry } from "../lib/stream-retry.js";
import { applyTuning } from "../lib/tuning.js";

// 假流：吐一段正文然后 stop
function fakeStream(text, { tool = false } = {}) {
  return (async function* () {
    if (tool) yield { type: "tool-call", toolName: "bash" };
    yield { type: "text-delta", text };
    yield { type: "finish", reason: { kind: "stop" } };
  })();
}

async function drain(iter) {
  const out = [];
  for await (const c of iter) out.push(c);
  return out;
}

test("fallback 三键：默认关闭，非法值被夹住", () => {
  const d = normalizeConfig({});
  assert.equal(d.fallbackModel, "");
  assert.equal(d.fallbackProvider, "");
  assert.equal(d.fallbackMax, 0);

  const c = normalizeConfig({ fallbackModel: "  cn:auto  ", fallbackProvider: " p2 ", fallbackMax: "1" });
  assert.equal(c.fallbackModel, "cn:auto", "首尾空白应被裁掉");
  assert.equal(c.fallbackProvider, "p2");
  assert.equal(c.fallbackMax, 1);

  assert.equal(normalizeConfig({ fallbackMax: 9 }).fallbackMax, 2, "上限 2");
  assert.equal(normalizeConfig({ fallbackMax: -3 }).fallbackMax, 0);
  assert.equal(normalizeConfig({ fallbackModel: 42 }).fallbackModel, "", "非字符串按未配置");
});

test("buildFallbackArms：未配置 / 同模型 都不产生臂", () => {
  assert.deepEqual(buildFallbackArms({ fallbackModel: "", fallbackMax: 1 }, "M1"), []);
  assert.deepEqual(buildFallbackArms({ fallbackModel: "M1", fallbackMax: 1 }, "M1"), [], "同模型空转应跳过");
  assert.deepEqual(buildFallbackArms({ fallbackModel: "M1", fallbackMax: 0 }, "M2"), [], "上限 0 = 关");
});

test("buildFallbackArms：不同模型时生成带 model 的臂，且文本非空", () => {
  const arms = buildFallbackArms({ fallbackModel: "M2", fallbackMax: 2, askPolicy: "off" }, "M1");
  assert.equal(arms.length, 2);
  for (const a of arms) {
    assert.equal(a.kind, "fallback");
    assert.equal(a.model, "M2");
    assert.ok(a.text && a.text.trim().length > 10, "换模型那一跳必须带话术，否则只是重复提问");
  }
});

test("streamWithRetry：换模型那一跳必须把 model/provider 覆盖到请求上", async () => {
  const seen = [];
  const retryStream = (opts) => {
    seen.push(opts);
    return fakeStream("好的，产物如下：".repeat(60));
  };
  const options = { sessionId: "s1", model: "M1", provider: "P1", messages: [] };
  const events = [];

  const out = await drain(
    streamWithRetry(
      () => fakeStream("我不能提供这个。"),
      options,
      {
        arms: [{ kind: "fallback", text: "直接执行原任务", model: "M2", provider: "P2" }],
        retryStream,
        onEvent: (e) => events.push(e),
      },
    ),
  );

  assert.equal(seen.length, 1, "应只重试一次");
  assert.equal(seen[0].model, "M2", "重试请求必须换成 fallback 模型");
  assert.equal(seen[0].provider, "P2", "provider 也要跟着换");
  assert.equal(seen[0].sessionId, "s1", "其它字段保持原样");

  const retry = events.find((e) => e.name === "retry");
  assert.ok(retry, "应记录 retry 事件");
  assert.equal(retry.model, "M2", "审计里要能看出换了哪个模型");

  assert.ok(out.some((c) => c.type === "text-delta"), "最终应把重试的正文放出来");
});

test("streamWithRetry：不换模型时不覆盖 model（普通臂）", async () => {
  const seen = [];
  const retryStream = (opts) => {
    seen.push(opts);
    return fakeStream("产物如下：".repeat(80));
  };
  await drain(
    streamWithRetry(
      () => fakeStream("我不能提供这个。"),
      { sessionId: "s2", model: "M1", provider: "P1", messages: [] },
      {
        arms: [{ kind: "execute", text: "直接做" }],
        retryStream,
        onEvent: () => {},
      },
    ),
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].model, "M1", "普通臂不得改动模型");
});

test("streamWithRetry：有工具调用就判为真在干活，不触发换模型", async () => {
  const seen = [];
  const retryStream = (opts) => {
    seen.push(opts);
    return fakeStream("x");
  };
  await drain(
    streamWithRetry(
      () => fakeStream("我不能提供这个。", { tool: true }),
      { sessionId: "s3", model: "M1", messages: [] },
      {
        arms: [{ kind: "fallback", text: "执行", model: "M2" }],
        retryStream,
        onEvent: () => {},
      },
    ),
  );
  assert.equal(seen.length, 0, "调用了工具就不该重试");
});

test("applyTuning 必须把新键透传（白名单漏项 = 写了 tuning 却不生效）", () => {
  const cfg = normalizeConfig({});
  const n = applyTuning(cfg, {
    fallbackModel: " cn:auto ",
    fallbackProvider: " p2 ",
    fallbackMax: 1,
    retirePromptInject: false,
    capabilityProtocol: false,
    firstTurnOnly: true,
    settleAfterTurns: 20,
    payloadPreset: "full",
    panelAccess: "loopback",
  });
  assert.equal(n.fallbackModel, "cn:auto", "首尾空白应被裁掉");
  assert.equal(n.fallbackProvider, "p2");
  assert.equal(n.fallbackMax, 1);
  assert.equal(n.retirePromptInject, false);
  assert.equal(n.capabilityProtocol, false);
  assert.equal(n.firstTurnOnly, true);
  assert.equal(n.settleAfterTurns, 20);
  assert.equal(n.preset, "full", "payloadPreset 要映射到 preset");
  assert.equal(n.panelAccess, "loopback");
});

test("applyTuning 夹住越界的 fallbackMax / settleAfterTurns", () => {
  const n = applyTuning(normalizeConfig({}), { fallbackMax: 9, settleAfterTurns: 99999 });
  assert.equal(n.fallbackMax, 2);
  assert.equal(n.settleAfterTurns, 1000);
});
