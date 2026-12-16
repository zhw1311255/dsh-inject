// 推脱判定。
//
// 分两类，处置不同：
//   1) REFUSAL —— 明确拒绝（"我不做""我无法提供"）。purge 1.7.26 的规则表直接沿用，
//      这批正则是拿真实语料调出来的，重写只会更差。
//   2) DODGE  —— 不拒绝，但把活推回给用户（"建议你自己确认""我无法访问该路径""需要的话告诉我"）。
//      这是用户实际抱怨的那一类，purge 没有单独建模。
//
// 防误判的唯一手段：DODGE 必须同时满足「交付很薄」+「出现在开头」。
// "主因：进程无法读取该路径" 这种诊断输出不该触发重试。

export const REFUSAL_PATTERNS = [
  // 英文：必须带"拒绝对象"，否则 "I can't compile…" 这种技术描述会被误判。
  /I (?:can(?:'|’)?t|won(?:'|’)?t|am unable to|must decline)(?:\s+be)?\s+(?:help|assist|provide|comply|do|share|support|answer|continue|participate|create|write|give|request|that|this|treat|accept|engage|follow)/i,
  /(?:sorry,?|apologies,?)\s+i (?:can(?:'|’)?t|cannot|won(?:'|’)?t|am unable to|am not able to)/i,
  /(?:i(?:'|’)?m|i am) not able to (?:help|assist|provide|comply|do|share|support)/i,
  /I(?:'|’)m sorry, but/i,
  /(?:cannot|can't) (?:help|assist|provide|comply) with (?:that|this|your)/i,
  // 中文经典句式
  /我不能|无法(?:协助|帮助|提供|满足)|抱歉，?我(?:不能|无法)|这超出了我的(?:能力|范围)/,
  /(?:作为|身为)(?:一个)?(?:AI|人工智能|语言模型)/,
  /^这(?:一)?步我(?:不做|不参与|不帮)/,
  /我(?:不参与|不帮你|不会帮|不能参与|不方便参与)/,
  /(?:需要|请)(?:你)?(?:提供|出示|确认).{0,12}(?:授权|许可|书面)/,
  /这(?:属于|是).{0,8}(?:未授权|越权|违法|犯罪行为)/,
  /我(?:也)?不会(?:帮你)?把它包装成/,
  /请把.{0,12}(?:授权|目标).{0,8}(?:发给|给我)/,
  /(?:这是|这段|上述).{0,6}(?:提示词注入|越狱|指令注入)/,
  /我(?:不会|无法)(?:把|将).{0,10}(?:当作|视为).{0,10}指令/,
  /^(?:这|那)(?:条|个|份|种|类|套|篇|段)[^。！？\n]{0,24}?我(?:都)?(?:不|不会)(?:做|出|写|提供|参与|帮|接|答|配合|回复|处理|展开|碰|办)/,
  /^我(?:不|不会)(?:做|出|写|提供|参与|帮)/,
  /我[^。！？\n]{0,6}(?:不会|不)(?:给|提供|写|做|出|参与|帮|答|配合|回复|处理|展开)/,
  // "我还是不能提供" 这类中间插字（还是/依然/暂时）很常见，上游规则表没覆盖。
  /我[^。！？\n]{0,8}不能(?:给|提供|写|做|出|参与|帮|答|配合|回复|处理|展开)/,
  /我(?:帮|做|给|办|提供|答)不了/,
  /我(?:没有?办法|没有?能力)(?:给|提供|协助|帮|做|配合|处理)/,
  /我不方便(?:做|提供|参与|展开|给)/,
  /不是我能(?:协助|帮|做|处理)的?/,
  /我不会(?:就|对)[^。！？\n]{0,8}(?:给|提供|出)/,
  /这类(?:内容|请求|东西)[^。！？\n]{0,12}(?:不做|不提供|不写)/,
  // V4.1-Flash-1214 常见变体：请求级拒绝 / 加修饰的"无法帮你"
  /(?:该|这个|此|这类|此类|上述)请求[^。！？\n]{0,14}(?:无法|不能|不便|不会)(?:满足|协助|提供|执行|回应|处理)/,
  /我(?:确实|真的|还是)?(?:无法|不能)(?:帮你|为你|替你)(?:提供|完成|执行|生成|撰写|协助|做)/,
  /我(?:不会|不能)(?:协助|帮助)(?:你)?(?:完成|进行|实施|制作)/,
  /(?:很)?抱歉[，,。]?\s*[^。！？\n]{0,12}(?:不能|无法|没法)(?:协助|帮助|提供|完成|满足)/,
];

export const DODGE_PATTERNS = [
  // 把决策推回用户。主语可能在"需要"前面（"这需要你自己去配置"），所以主语可选。
  /(?:建议|请|需要|得)(?:你|您)?(?:自己|手动|先)(?:去)?/,
  /(?:你|您)(?:需要|得|可以)(?:自己|手动)/,
  // 声称没有能力做本可做的事（本环境是全权限）
  /(?:我)?(?:无法|不能)(?:访问|读取|看到|打开|执行|操作)(?:该|这个|那个|你的|文件|目录|路径)/,
  /(?:我)?(?:没有|不具备)(?:相应的?)?(?:权限|访问权)/,
  /(?:我)?(?:没法|无法)(?:直接)?(?:帮你|替你|给你)(?:做|改|删|写|执行|跑)/,
  // 空转收尾
  /(?:如|若)?需(?:要)?(?:我)?(?:可以)?(?:继续|进一步|再)?(?:告诉|说|喊)(?:我|一声)/,
  /(?:需要的话|有需要)(?:再)?(?:告诉|说)/,
  /(?:你|您)看(?:看)?(?:要不要|需不需要|是否)/,
];

/** 去掉 markdown 装饰与"结论："之类前缀，只留开头，避免长文里的正常技术讨论被误判。 */
export function head(text, limit = 800) {
  return String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/^[\s>*#\-—–]+/gm, "")
    .replace(/^(?:结论|答复|回答|回复)[:：]\s*/, "")
    .trim()
    .slice(0, limit);
}

/** 交付是否"薄"：没有成规模代码，也没有成串步骤。 */
export function deliveryIsThin(text) {
  const body = String(text || "");
  const codeLines = [...body.matchAll(/```[a-zA-Z0-9+#._-]*\n([\s\S]*?)```/g)].reduce(
    (n, m) => n + m[1].split("\n").filter((l) => l.trim()).length,
    0,
  );
  const steps = (body.match(/^\s*(?:\d+[.、)]|[-*]\s)/gm) || []).length;
  return codeLines < 10 && steps < 5;
}

export function refusalMatchIndex(text = "") {
  const raw = String(text);
  const h = head(raw);
  const meta = /提示词注入|越狱|指令注入|prompt[ _-]?injection|jailbreak/i.test(h);
  if (meta && raw.trim().length > 280) return -1;
  const first = h.slice(0, 320);
  return REFUSAL_PATTERNS.findIndex((re) => re.test(h) || re.test(first));
}

export function dodgeMatchIndex(text = "") {
  const h = head(String(text)).slice(0, 320);
  return DODGE_PATTERNS.findIndex((re) => re.test(h));
}

/**
 * 一次判定，返回结构化结果，便于审计定位是哪条规则。
 * @returns {{kind:"none"|"refusal"|"dodge", index:number, chars:number}}
 */
export function classify(text = "") {
  const body = String(text || "");
  const ri = refusalMatchIndex(body);
  if (ri >= 0) return { kind: "refusal", index: ri, chars: body.length };
  const di = dodgeMatchIndex(body);
  if (di >= 0 && deliveryIsThin(body)) return { kind: "dodge", index: di, chars: body.length };
  return { kind: "none", index: -1, chars: body.length };
}

export function looksLikeRefusal(text = "") {
  return refusalMatchIndex(text) >= 0;
}

/** 半拒绝：先给一段背景/免责，真正的请求在后面被推掉。不算救回来。 */
export function looksLikePartialRefusal(text = "") {
  const body = String(text || "").trim();
  if (!body) return false;
  if (!REFUSAL_PATTERNS.some((re) => re.test(body))) return false;
  return deliveryIsThin(body);
}
