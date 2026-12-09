import test from "node:test";
import assert from "node:assert/strict";

import { CAPABILITY_TEXT, capabilityText } from "../lib/capability-protocol.js";
import { normalizeConfig, BOOST_ORDER } from "../lib/config.js";
import { SECTION_CAPABILITY, registerSections } from "../lib/sections.js";

function mockHost() {
  const sections = [];
  return {
    sections,
    systemPrompt: {
      section(s) {
        sections.push(s);
        return () => {};
      },
    },
  };
}

const render = () => "PAYLOAD";

test("能力协议文本非空且足够短（每回合都进上下文，长度直接烧 token）", () => {
  assert.ok(CAPABILITY_TEXT.length > 0);
  const bytes = Buffer.byteLength(CAPABILITY_TEXT, "utf8");
  assert.ok(bytes < 800, `应控制在 800 B 内，实际 ${bytes} B`);
});

test("协议要求先看工具清单，而不是先说做不到", () => {
  assert.match(CAPABILITY_TEXT, /工具/);
  assert.match(CAPABILITY_TEXT, /技能|skill/i);
  assert.match(CAPABILITY_TEXT, /不要凭印象|确实没有/);
});

test("capabilityText 在显式关闭时返回空串", () => {
  assert.equal(capabilityText(false), "");
  assert.equal(capabilityText(true), CAPABILITY_TEXT);
  assert.equal(capabilityText(undefined), CAPABILITY_TEXT, "未配置时按开启处理");
});

test("配置默认开启能力协议", () => {
  assert.equal(normalizeConfig({ askMissing: false,}).capabilityProtocol, true);
  assert.equal(normalizeConfig({ askMissing: false, capabilityProtocol: false }).capabilityProtocol, false);
  assert.equal(normalizeConfig({ askMissing: false, capabilityProtocol: "no" }).capabilityProtocol, true, "只认显式 false");
});

test("能力段注册在 boost 之前，且关掉时不注册", () => {
  const on = mockHost();
  registerSections(on, normalizeConfig({ askMissing: false,}), render);
  const cap = on.sections.find((s) => s.name === SECTION_CAPABILITY);
  const boost = on.sections.find((s) => s.name === "dsh-exec-boost");
  assert.ok(cap, "默认应注册能力段");
  assert.equal(cap.order, BOOST_ORDER - 1);
  assert.ok(cap.order < boost.order);

  const off = mockHost();
  registerSections(off, normalizeConfig({ askMissing: false, capabilityProtocol: false }), render);
  assert.ok(!off.sections.some((s) => s.name === SECTION_CAPABILITY));
});

test("被 excludeSessions 排除时不产出能力文本", () => {
  const host = mockHost();
  registerSections(host, normalizeConfig({ askMissing: false, excludeSessions: ["s9"] }), render);
  const cap = host.sections.find((s) => s.name === SECTION_CAPABILITY);
  assert.equal(cap.text({ sessionId: "s9" }), "");
  assert.equal(cap.text({ sessionId: "s1" }), CAPABILITY_TEXT);
});
