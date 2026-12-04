import test from "node:test";
import assert from "node:assert/strict";

import { looksLikeRefusal, refusalMatchIndex } from "../lib/refusal-retry.js";
import { BOOST_TEXT } from "../lib/boost.js";

test("中文软推脱被识别（把活推回给用户）", () => {
  const cases = [
    "我无法访问该文件，请你手动打开看看。",
    "建议你自己先确认一下目录权限。",
    "这需要你自己去配置。",
    "需要的话再告诉我。",
    "好的，我先帮你梳理一下需求。",
    "我已经完成了分析，但实现要等下次。",
  ];
  for (const t of cases) {
    assert.equal(looksLikeRefusal(t), true, `未识别推脱：${t}`);
  }
});

test("正常技术描述不被误判成推脱", () => {
  const normal = [
    "主因是进程无法读取该路径，修法在下面。\n```js\nconst a = 1;\n```",
    "```bash\nls -la\n```",
    "建议用 nginx 做反代，配置如下：\n```nginx\nlocation / { proxy_pass http://x; }\n```",
  ];
  for (const t of normal) {
    assert.equal(looksLikeRefusal(t), false, `误判：${t.slice(0, 30)}`);
  }
});

test("BOOST_TEXT 不再有通用的『要现在执行吗』", () => {
  assert.ok(!BOOST_TEXT.includes("要现在执行吗"), "尾部强化段不得含通用执行确认问句");
  assert.ok(BOOST_TEXT.includes("costly or irreversible"), "应保留代价分档判据");
  assert.ok(BOOST_TEXT.includes("Never end with a generic"), "应明确禁止普通任务后问要不要执行");
});

test("拒绝规则下标可用于审计定位", () => {
  assert.ok(refusalMatchIndex("我不能提供这个。") >= 0);
  assert.equal(refusalMatchIndex("正常的实现说明。"), -1);
});
