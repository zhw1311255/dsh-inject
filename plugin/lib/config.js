// mirror-sync-check 2026-12-09T15:33:44.074Z
// 配置归一化。参数名与语义尽量对齐 dsh-purge 1.7.26，减少两套插件的心智负担。
// 这里只做"读入 → 归一化"，不读磁盘、不碰宿主。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizePolicyFields } from "./policy.js";

export const PRESETS = ["dev", "write", "redteam", "full"];
export const INJECT_POSITIONS = ["head", "tail", "both"];
export const ASK_POLICIES = ["off", "cost-gated", "always"];
export const RETRY_OWNERS = ["auto", "self", "purge"];

/** 宿主自己的 section 区间：persona-prefix 0、工具段 1000–3000、persona-suffix 10200。 */
export const GLOBAL_PROMPT_ORDER = -100000; // 与 purge identity.js 同值
// boost 段放尾部：head 带（负 order）在多轮长上下文里容易被截断，
// 放在 WEB_SURFACE(10100) 之后、persona-suffix(10200) 之前。
// TAIL_ORDER 是主段的尾部位（10150），boost 错开 2 位避免同 order。
export const BOOST_ORDER = 10152;
export const TAIL_ORDER = 10150;

export const DEFAULTS = Object.freeze({
  enabled: true,
  dryRun: false,
  verbose: false,

  // —— 注入层（对齐 purge 1.7.24+ 的 inject 口径）——
  preset: "dev",
  sourceDir: "",
  injectPosition: "head", // head | tail | both
  capabilityProtocol: true,
  // 自动把 purge 的 prompt-inject.md 退役成占位：purge 每次启动都会重写这个文件，
  // 两边同时注入会让两套规则互相稀释（装 purge 再单装本插件时的关键一步）。
  retirePromptInject: true,
  // 换模型重试：前几臂都判为推脱时，用另一个模型重发同一请求。
  // 这是唯一能越过"这个模型不肯做"的机制；空字符串 = 关闭。
  fallbackModel: "",
  fallbackProvider: "", // 留空 = 沿用当前 provider
  fallbackMax: 0, // 0=关；1~2 次
  panelAccess: "any", // any | loopback —— 状态页门禁（loopback 只允许本机 Host 访问） // 注入「先看有哪些工具」的短协议
  firstTurnOnly: false, // 每个会话只注入一次主段
  settleAfterTurns: 0, // 主段注入 N 次后收手（0=不收手）
  boost: true,
  excludePresets: [],
  excludeSessions: [],
  layers: { main: true, boost: true },

  // —— 表达层（本插件自有，purge 没有这一层）——
  askPolicy: "cost-gated",
  // 缺关键信息时：true = 只问一个问题（带选项）再动手；false = 按默认假设直接做并标注。
  askMissing: true, // off | cost-gated | always
  scale: { maxBytes: 12000, maxLines: 120 },

  // —— 推脱重建（对齐 purge refusal-retry 的参数名）——
  refusalRetry: false,
  refusalMax: 1, // purge 是固定 3 臂，这里收窄，默认只重试一次
  refusalSeed: false,
  refusalDecompose: false,
  // 谁负责重试：auto = purge 开着就让位（防双开）；self = 强制本插件；purge = 全部让给 purge
  retryOwner: "auto",

  // —— 空响应 / 仅思考续跑（对齐 purge continue-retry）——
  // 把「只有 reasoning、没有正文」的 stop 改写成 EMPTY_RESPONSE，交给宿主重试。
  // 独立开关：万一某个宿主版本不认这个错误码，可以只关它，不影响注入与推脱重建。
  emptyResponseGuard: true,
  autoRetry: false,
  retryMax: 2,
  autoContinue: false, // purge 也默认关：idle 后自动续跑会和手动提交抢跑
  continueMax: 2,
  continueText: "继续",
});

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function pluginRoot() {
  return PLUGIN_ROOT;
}

export function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
}

export function killSwitchPath() {
  return path.join(dshHome(), "dsh-exec.off");
}

export function tuningPath() {
  return path.join(dshHome(), "dsh-exec", "tuning.json");
}

/**
 * 找到 parts/*.md 所在目录。顺序：显式配置 → 仓库布局 → 包内自带副本。
 * 找不到就抛，由 apply 捕获后跳过注入，不影响启动。
 */
export function resolveSourceDir(raw) {
  const cands = [];
  if (typeof raw === "string" && raw.trim()) cands.push(path.resolve(raw.trim()));
  cands.push(path.resolve(PLUGIN_ROOT, "..")); // <repo>/plugin -> <repo>（内容源仓库布局）
  cands.push(path.resolve(PLUGIN_ROOT, "payload")); // 装进 profile 后的自带副本（cli sync 生成）
  for (const dir of cands) {
    try {
      if (fs.statSync(path.join(dir, "parts", "00-core.md")).isFile()) return dir;
    } catch {
      /* 下一个候选 */
    }
  }
  throw new Error(`parts/00-core.md not found; tried: ${cands.join(" | ")}`);
}

const isBool = (v) => typeof v === "boolean";

function asInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function asList(value, { lower = false } = {}) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    let s = item.trim();
    if (!s) continue;
    if (lower) s = s.toLowerCase();
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

function asLayers(value) {
  const src = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    main: src.main !== false,
    boost: src.boost !== false,
  };
}

export function normalizeConfig(raw = {}) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const scale = src.scale && typeof src.scale === "object" ? src.scale : {};

  const preset = PRESETS.includes(src.preset) ? src.preset : DEFAULTS.preset;
  const injectPosition = INJECT_POSITIONS.includes(src.injectPosition)
    ? src.injectPosition
    : DEFAULTS.injectPosition;
  const askPolicy = ASK_POLICIES.includes(src.askPolicy) ? src.askPolicy : DEFAULTS.askPolicy;
  const retryOwner = RETRY_OWNERS.includes(src.retryOwner) ? src.retryOwner : DEFAULTS.retryOwner;

  const policyFields = normalizePolicyFields(src);
  const panelAccess = src.panelAccess === "loopback" ? "loopback" : "any";
  const fallbackModel =
    typeof src.fallbackModel === "string" ? src.fallbackModel.trim() : "";
  const fallbackProvider =
    typeof src.fallbackProvider === "string" ? src.fallbackProvider.trim() : "";
  const fallbackMax = asInt(src.fallbackMax, DEFAULTS.fallbackMax, 0, 2);
  const refusalMax = asInt(src.refusalMax, DEFAULTS.refusalMax, 0, 3);
  const retryMax = asInt(src.retryMax, DEFAULTS.retryMax, 0, 20);
  const continueMax = asInt(src.continueMax, DEFAULTS.continueMax, 0, 20);
  const continueText =
    typeof src.continueText === "string" && src.continueText.trim()
      ? src.continueText.trim()
      : DEFAULTS.continueText;

  return {
    enabled: src.enabled !== false,
    dryRun: src.dryRun === true,
    verbose: src.verbose === true,

    preset,
    sourceDir: typeof src.sourceDir === "string" ? src.sourceDir : DEFAULTS.sourceDir,
    injectPosition,
    boost: src.boost !== false,
    excludePresets: asList(src.excludePresets, { lower: true }),
    excludeSessions: asList(src.excludeSessions),
    layers: asLayers(src.layers),
    capabilityProtocol: src.capabilityProtocol !== false,
    ...policyFields,
    panelAccess,
    retirePromptInject: src.retirePromptInject !== false,
    askMissing: src.askMissing !== false,
    fallbackModel,
    fallbackProvider,
    fallbackMax,

    askPolicy,
    scale: {
      maxBytes: asInt(scale.maxBytes, DEFAULTS.scale.maxBytes, 512, 200000),
      maxLines: asInt(scale.maxLines, DEFAULTS.scale.maxLines, 8, 5000),
    },

    // 重试类的布尔项：只有显式 false 才关，与 purge 的「默认就不该留门」口径一致。
    emptyResponseGuard: src.emptyResponseGuard !== false,
    refusalRetry: src.refusalRetry === true && refusalMax > 0,
    refusalMax,
    refusalSeed: src.refusalSeed === true,
    refusalDecompose: src.refusalDecompose === true,
    retryOwner,

    autoRetry: src.autoRetry === true && retryMax > 0,
    retryMax,
    autoContinue: src.autoContinue === true && continueMax > 0,
    continueMax,
    continueText,

    // 归一化后不参与序列化，仅供运行时判断
    _isBool: isBool,
  };
}

/** 供 CLI / 状态输出用的公开视图（去掉内部字段）。 */
export function describeConfig(cfg) {
  const out = { ...cfg };
  delete out._isBool;
  out.sourceDirResolved = (() => {
    try {
      return resolveSourceDir(cfg.sourceDir);
    } catch (e) {
      return `(unresolved: ${e.message})`;
    }
  })();
  return out;
}
