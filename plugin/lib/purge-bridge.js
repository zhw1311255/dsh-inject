// 与 dsh-purge 的协调。只读它的状态文件，不改它的代码、不写它的配置。
//
// 要防的一件事：purge 的 refusalRetry 和本插件的 refusalRetry 同时开，
// 一次推脱会触发两轮重试（我的 1 臂 + purge 的 3 臂），既多花钱又可能把回答搅乱。
// 本插件没有能力关掉 purge，所以策略是：检测到 purge 开着，就自己让位并报警。
import fs from "node:fs";
import path from "node:path";

import { dshHome } from "./config.js";

/** purge 的 tuning.json 位置（见其 lib/tuning.js：$DSH_HOME/dsh-purge/tuning.json）。 */
export function purgeTuningCandidates(home = dshHome()) {
  return [
    path.join(home, "dsh-purge", "tuning.json"),
    path.join(home, "dsh-purge-community", "tuning.json"),
  ];
}

/**
 * 读 purge 的 refusalRetry 开关。
 * 读不到 / 坏 JSON 一律当"没开"——purge 自己的 readTuning 默认也是 false。
 * @returns {{found:string|null, refusalRetry:boolean, bytes:number}}
 */
export function readPurgeRetryState(home = dshHome()) {
  for (const file of purgeTuningCandidates(home)) {
    try {
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      return { found: file, refusalRetry: parsed.refusalRetry === true, bytes: raw.length };
    } catch {
      continue;
    }
  }
  return { found: null, refusalRetry: false, bytes: 0 };
}

/**
 * 谁负责推脱重建。
 * @param {{refusalRetry:boolean, retryOwner?:"auto"|"self"|"purge"}} cfg
 * @param {{refusalRetry:boolean, found:string|null}} purge
 * @returns {{owner:"none"|"self"|"purge", reason:string}}
 */
export function resolveRetryOwner(cfg, purge) {
  const mode = cfg.retryOwner || "auto";
  if (mode === "purge") return { owner: "purge", reason: "retryOwner=purge" };
  if (mode === "self") {
    return cfg.refusalRetry
      ? { owner: "self", reason: "retryOwner=self（强制，忽略 purge）" }
      : { owner: "none", reason: "retryOwner=self 但 refusalRetry=false" };
  }
  // auto：purge 开着就让位，绝不双开。
  if (purge?.refusalRetry) {
    return { owner: "purge", reason: `purge 已开启 refusalRetry（${purge.found}），本插件让位` };
  }
  return cfg.refusalRetry
    ? { owner: "self", reason: "purge 未开启，本插件接管" }
    : { owner: "none", reason: "两方都未开启" };
}
