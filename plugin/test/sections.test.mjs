import test from "node:test";
import assert from "node:assert/strict";

import { BOOST_ORDER, GLOBAL_PROMPT_ORDER, TAIL_ORDER, normalizeConfig } from "../lib/config.js";
import { SECTION_BOOST, SECTION_CAPABILITY, SECTION_MAIN, SECTION_TAIL, allowed, registerSections } from "../lib/sections.js";

function mockHost() {
  const sections = [];
  return {
    sections,
    systemPrompt: {
      section(s) {
        sections.push(s);
        return () => {
          s.disposed = true;
        };
      },
    },
  };
}

const render = () => "PAYLOAD";

test("head 模式：注册 main + boost，不注册 tail", () => {
  const host = mockHost();
  registerSections(host, normalizeConfig({ askMissing: false, injectPosition: "head" }), render);
  const names = host.sections.map((s) => s.name);
  assert.ok(names.includes(SECTION_MAIN));
  assert.ok(names.includes(SECTION_BOOST));
  assert.ok(!names.includes(SECTION_TAIL));
});

test("tail 模式：注册 tail + 空头占位", () => {
  const host = mockHost();
  registerSections(host, normalizeConfig({ askMissing: false, injectPosition: "tail" }), render);
  const main = host.sections.find((s) => s.name === SECTION_MAIN);
  const tail = host.sections.find((s) => s.name === SECTION_TAIL);
  assert.ok(main, "必须留空头占位");
  assert.equal(main.text(), "", "占位段内容为空");
  assert.ok(tail);
  assert.equal(tail.text({}), "PAYLOAD");
});

test("both 模式：头尾都注入同一份", () => {
  const host = mockHost();
  registerSections(host, normalizeConfig({ askMissing: false, injectPosition: "both" }), render);
  const main = host.sections.find((s) => s.name === SECTION_MAIN);
  const tail = host.sections.find((s) => s.name === SECTION_TAIL);
  assert.equal(main.text({}), "PAYLOAD");
  assert.equal(tail.text({}), "PAYLOAD");
});

test("order 常量落在宿主区间内", () => {
  const host = mockHost();
  registerSections(host, normalizeConfig({ askMissing: false, injectPosition: "both" }), render);
  const byName = Object.fromEntries(host.sections.map((s) => [s.name, s]));
  assert.equal(byName[SECTION_MAIN].order, GLOBAL_PROMPT_ORDER);
  assert.equal(byName[SECTION_TAIL].order, TAIL_ORDER);
  assert.equal(byName[SECTION_BOOST].order, BOOST_ORDER);
  // 0.3.0 起 boost 从 head 带（-50000）移到尾部：WEB_SURFACE(10100) 之后、persona-suffix(10200) 之前，
  // 原因是 head 带在多轮长上下文里会被截断（合并版期间踩过）。
  assert.ok(byName[SECTION_BOOST].order > 10100, "boost 在 WEB_SURFACE(10100) 之后");
  assert.ok(byName[SECTION_BOOST].order < 10200, "boost 在 persona-suffix(10200) 之前");
  assert.ok(
    byName[SECTION_CAPABILITY].order < byName[SECTION_BOOST].order,
    "能力协议段在 boost 之前",
  );
});

test("所有段都关掉插值", () => {
  const host = mockHost();
  registerSections(host, normalizeConfig({ askMissing: false,}), render);
  for (const s of host.sections) assert.equal(s.interpolate, false, s.name);
});

test("boost 关闭时不注册强化段", () => {
  const host = mockHost();
  registerSections(host, normalizeConfig({ askMissing: false, boost: false }), render);
  assert.ok(!host.sections.some((s) => s.name === SECTION_BOOST));
});

test("excludeSessions 命中时正文为空", () => {
  const host = mockHost();
  const cfg = normalizeConfig({ askMissing: false, excludeSessions: ["sess-1"] });
  registerSections(host, cfg, render);
  const main = host.sections.find((s) => s.name === SECTION_MAIN);
  assert.equal(main.text({ sessionId: "sess-1" }), "");
  assert.equal(main.text({ sessionId: "sess-2" }), "PAYLOAD");
});

test("excludePresets 命中时正文为空，且大小写无关", () => {
  const host = mockHost();
  const cfg = normalizeConfig({ askMissing: false, excludePresets: ["minimal"] });
  registerSections(host, cfg, render);
  const main = host.sections.find((s) => s.name === SECTION_MAIN);
  assert.equal(main.text({ preset: { id: "Minimal" } }), "");
  assert.equal(main.text({ preset: { id: "dev" } }), "PAYLOAD");
});

test("layers.main=false 时正文为空", () => {
  const host = mockHost();
  const cfg = normalizeConfig({ askMissing: false, layers: { main: false } });
  registerSections(host, cfg, render);
  const main = host.sections.find((s) => s.name === SECTION_MAIN);
  assert.equal(main.text({}), "");
});

test("渲染抛错时返回空串而不是把异常抛进组装", () => {
  const host = mockHost();
  const events = [];
  registerSections(host, normalizeConfig({ askMissing: false,}), () => {
    throw new Error("disk gone");
  }, (e) => events.push(e));
  const main = host.sections.find((s) => s.name === SECTION_MAIN);
  assert.equal(main.text({}), "");
  assert.ok(events.some((e) => e.name === "render_failed"));
});

test("返回的 disposer 可撤销注册", () => {
  const host = mockHost();
  const disposers = registerSections(host, normalizeConfig({ askMissing: false,}), render);
  assert.ok(disposers.length >= 2);
  for (const d of disposers) d();
  for (const s of host.sections) assert.equal(s.disposed, true);
});

test("allowed() 三个维度都生效", () => {
  const cfg = normalizeConfig({ askMissing: false, enabled: false });
  assert.equal(allowed(cfg, {}), false);
  const cfg2 = normalizeConfig({ askMissing: false,});
  assert.equal(allowed(cfg2, {}, "boost"), true);
  assert.equal(allowed(normalizeConfig({ askMissing: false, layers: { boost: false } }), {}, "boost"), false);
});

test("默认开启 askMissing：正文追加追问规则，显式 false 不追加", () => {
  const mk = (opts) => {
    const host = mockHost();
    registerSections(host, normalizeConfig(opts), () => "PAYLOAD");
    return host.sections.find((x) => x.name === "dsh-exec").text({});
  };
  const on = mk({});
  const off = mk({ askMissing: false });
  assert.ok(on.startsWith("PAYLOAD"), "仍以正文开头");
  assert.ok(on.includes("缺关键信息时"), "默认应带上追问规则");
  assert.equal(off, "PAYLOAD", "显式 false 时保持原样");
});
