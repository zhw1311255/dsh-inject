// 反推脱加强层的设计说明与纯函数测试目标（供二次开发）。
// 本文件不参与运行，只记录决策，避免以后"为什么只重试 1 次"的争论。

export const LAYERS = [
  {
    id: "payload-core",
    kind: "prevent",
    default: true,
    note: "判型/代价分档/四关/唯一边界，每轮 system 前缀，命中缓存后成本约 10%",
  },
  {
    id: "boost-tail",
    kind: "prevent",
    default: true,
    note: "尾部强化段，禁止『先梳理再交付』和通用『要不要执行』；多轮不衰减",
  },
  {
    id: "empty-response",
    kind: "intercept",
    default: true,
    note: "只有 reasoning 没正文的 stop → EMPTY_RESPONSE，交给宿主重试",
  },
  {
    id: "refusal-detect",
    kind: "intercept",
    default: false,
    note: "40+7 条规则命中 → 重建请求；默认关是因为误判率未在真实流量验证",
  },
  {
    id: "partial-detect",
    kind: "intercept",
    default: false,
    note: "半推脱：给了背景/免责后把真正请求推掉；与 refusal-detect 共用开关",
  },
  {
    id: "second-attempt",
    kind: "recovery",
    default: false,
    note: "第一臂仍推脱时，第二臂只要最小可交付组件（函数/命令/模板/一步）",
  },
];
