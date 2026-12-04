// 与 purge tune.js 的归一化口径保持一致（只测合并新增字段）。
const ASK = ["off", "cost-gated", "always"];
const PRESET = ["dev", "write", "redteam", "full"];

export function normalizeTuningShape(raw = {}) {
  const askPolicy = ASK.includes(raw.askPolicy) ? raw.askPolicy : "cost-gated";
  const payloadPreset = PRESET.includes(raw.payloadPreset) ? raw.payloadPreset : "dev";
  const execPayload = raw.execPayload !== false;
  return { askPolicy, payloadPreset, execPayload };
}
