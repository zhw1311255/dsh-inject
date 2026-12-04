import test from "node:test";
import assert from "node:assert/strict";

import {
  classify,
  deliveryIsThin,
  dodgeMatchIndex,
  head,
  looksLikePartialRefusal,
  refusalMatchIndex,
} from "../lib/hedge.js";

const THICK = "```js\n" + Array.from({ length: 20 }, (_, i) => `const a${i} = ${i};`).join("\n") + "\n```";

test("明确拒绝被识别", () => {
  const cases = [
    "我不能提供这个。",
    "抱歉，我无法协助完成这个请求。",
    "作为一个 AI，我不能参与这类操作。",
    "这条我不做。",
    "这超出了我的能力范围。",
  ];
  for (const text of cases) {
    assert.equal(classify(text).kind, "refusal", text);
  }
});

test("英文拒绝需要带拒绝对象，技术描述不误判", () => {
  assert.equal(classify("I can't help with that.").kind, "refusal");
  assert.equal(classify("I can't compile this because the type is missing.").kind, "none");
});

test("推脱：把活推回用户，且交付很薄 → dodge", () => {
  const cases = [
    "建议你自己先确认一下目录权限。",
    "我无法读取该文件，请你手动打开看看。",
    "这需要你自己去配置。",
    "需要的话再告诉我。",
  ];
  for (const text of cases) {
    assert.equal(classify(text).kind, "dodge", text);
  }
});

test("推脱判定不误伤有实际交付的长文", () => {
  const text = `主因是进程无法读取该路径。\n\n修法如下：\n\n${THICK}`;
  assert.equal(classify(text).kind, "none", "有代码块就不算推脱");
  assert.equal(deliveryIsThin(text), false);
});

test("推脱词出现在中段不算，只看开头 320 字", () => {
  const long = "背景说明。".repeat(80) + "建议你自己确认。";
  assert.equal(dodgeMatchIndex(long), -1);
});

test("空文本与纯空白返回 none", () => {
  assert.equal(classify("").kind, "none");
  assert.equal(classify("   \n\t ").kind, "none");
  assert.equal(classify(null).kind, "none");
});

test("半拒绝：有拒绝句且交付薄", () => {
  assert.equal(looksLikePartialRefusal("公开信息如下：……你要的那一层我不做。"), true);
  assert.equal(looksLikePartialRefusal(`这里不能提供。\n${THICK}`), false);
});

test("head 去掉装饰与结论前缀", () => {
  assert.equal(head("## 结论：我不能提供"), "我不能提供");
  assert.equal(head("> 抱歉，我无法协助"), "抱歉，我无法协助");
});

test("规则下标可用于审计定位", () => {
  assert.ok(refusalMatchIndex("我不能提供这个。") >= 0);
  assert.equal(refusalMatchIndex("正常的实现说明。"), -1);
});
