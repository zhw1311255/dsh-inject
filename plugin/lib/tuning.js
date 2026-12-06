// 插件自有的运行时开关，存在 $DSH_HOME/dsh-exec/tuning.json。
//
// 为什么不写进 profile 的 cordis.patch.yml：
//   切换行为不该要求改 DSH 文件、也不该要求重启；而且 config 是整体替换而非深度合并，
//   写一次就要写全，误写就是启动事故。这条边界是 purge 用两版时间换来的，直接沿用。
import fs from "node:fs";
import path from "node:path";
import { tuningPath } from "./config.js";

/** 允许在 tuning.json 里覆盖的字段。其余一律忽略，避免误写把配置搞坏。 */
const TUNABLE = new Set([
  "preset",
  "injectPosition",
  "boost",
  "askPolicy",
  "refusalRetry",
  "emptyResponseGuard",
  "refusalMax",
  "refusalSeed",
  "refusalDecompose",
  "retryOwner",
  "autoRetry",
  "retryMax",
  "autoContinue",
  "continueMax",
  "continueText",
  "verbose",
  "dryRun",
  // 0.3+ 新增的运行时开关（此前白名单未收录 → 写进 tuning.json 也被静默丢弃）
  "capabilityProtocol",
  "firstTurnOnly",
  "settleAfterTurns",
  "payloadPreset",
  "panelAccess",
  "retirePromptInject",
  "fallbackModel",
  "fallbackProvider",
  "fallbackMax",
]);

// 缓存键必须带路径：只按 mtime 缓存的话，两个不同 DSH_HOME 下 mtime 相同的文件
// 会互相串味（测试里切 home、或用户切 profile 时都可能命中）。
let cache = { at: 0, file: "", mtime: 0, value: null };
const CACHE_MS = 200;

/**
 * 读 tuning。任何异常都当"没有 tuning"处理并返回 {}，绝不抛：
 * 这个函数在 llm/stream 热路径上被调用，抛一次就是一整轮失败。
 */
export function readTuning(now = Date.now()) {
  const file = tuningPath();
  let stat = null;
  try {
    stat = fs.statSync(file);
  } catch {
    return {};
  }
  const mtime = stat.mtimeMs;
  if (cache.value && cache.file === file && cache.mtime === mtime && now - cache.at < CACHE_MS) {
    return cache.value;
  }

  let parsed = {};
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [k, v] of Object.entries(raw)) if (TUNABLE.has(k)) parsed[k] = v;
    }
  } catch {
    parsed = {};
  }
  cache = { at: now, file, mtime, value: parsed };
  return parsed;
}

/** 供测试重置缓存。 */
export function resetTuningCache() {
  cache = { at: 0, file: "", mtime: 0, value: null };
}

/** 把 tuning 叠加到已归一化的配置上；tuning 优先，因为它是运行时开关。 */
export function applyTuning(cfg, tuning = readTuning()) {
  if (!tuning || !Object.keys(tuning).length) return cfg;
  const next = { ...cfg };
  if (typeof tuning.preset === "string") next.preset = tuning.preset;
  if (typeof tuning.injectPosition === "string") next.injectPosition = tuning.injectPosition;
  if (typeof tuning.askPolicy === "string") next.askPolicy = tuning.askPolicy;
  if (typeof tuning.retryOwner === "string") next.retryOwner = tuning.retryOwner;
  if (typeof tuning.payloadPreset === "string" && tuning.payloadPreset.trim()) {
    next.preset = tuning.payloadPreset.trim();
  }
  if (typeof tuning.fallbackModel === "string") next.fallbackModel = tuning.fallbackModel.trim();
  if (typeof tuning.fallbackProvider === "string") {
    next.fallbackProvider = tuning.fallbackProvider.trim();
  }
  if (tuning.panelAccess === "loopback" || tuning.panelAccess === "any") {
    next.panelAccess = tuning.panelAccess;
  }
  if (typeof tuning.continueText === "string" && tuning.continueText.trim()) {
    next.continueText = tuning.continueText.trim();
  }
  for (const key of ["boost", "refusalRetry", "emptyResponseGuard", "refusalSeed", "refusalDecompose", "autoRetry", "autoContinue", "verbose", "dryRun", "capabilityProtocol", "firstTurnOnly", "retirePromptInject"]) {
    if (typeof tuning[key] === "boolean") next[key] = tuning[key];
  }
  for (const key of ["refusalMax", "retryMax", "continueMax", "fallbackMax"]) {
    const n = Number(tuning[key]);
    if (Number.isFinite(n)) {
      next[key] = key === "fallbackMax" ? Math.max(0, Math.min(2, Math.trunc(n))) : Math.max(0, Math.min(20, Math.trunc(n)));
    }
  }
  if (tuning.settleAfterTurns !== undefined) {
    const n = Number(tuning.settleAfterTurns);
    if (Number.isFinite(n)) next.settleAfterTurns = Math.max(0, Math.min(1000, Math.trunc(n)));
  }
  return next;
}
