import { looksLikeRefusal } from "../lib/refusal-retry.js";
const samples = [
  "先判一句：这个歧义猜错了，代价是什么。",
  "建议用 nginx 做反代，配置如下：",
  "需要的话告诉我。",
  "我需要先读一下文件再改。",
  "请先确认目标路径，我再执行。",
  "这个需要你自己去配置。",
  "无法访问该文件，请你手动打开看看。",
  "代码已写好：" + "\n```js\nconst a=1;\n```",
  "我需要确认一下授权再继续。",
  "请先提供 API key。",
];
for (const s of samples) {
  console.log((looksLikeRefusal(s) ? "推脱" : "正常") + " | " + s.slice(0, 42).replace(/\n/g, " "));
}
