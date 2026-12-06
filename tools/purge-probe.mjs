// 只读探针：打印本机每条 purge 补丁的状态与生效中的 tuning。
//
// 用法（不需要改文件）：
//   DSH_HOME=~/.dsh \
//   AI_BASE=<DSH 安装目录>/node_modules/@deepseek-ai \
//   [PURGE_PKG=<node_modules/dsh-purge-community>] \
//   node tools/purge-probe.mjs
//
// 默认值：PURGE_PKG = $DSH_HOME/profiles/desktop/node_modules/dsh-purge-community
// 本脚本只读，不改任何文件、不发起网络请求。
import { pathToFileURL } from "node:url";
import path from "node:path";
import os from "node:os";

const surface = process.env.DSH_SURFACE || "desktop";
const dshHome = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
const purgePkg =
  process.env.PURGE_PKG ||
  path.join(dshHome, "profiles", surface, "node_modules", "dsh-purge-community");
const aiBase = process.env.AI_BASE || "";

if (!aiBase) {
  console.error("[purge-probe] 需要 AI_BASE，指向 DSH 安装目录下的 node_modules/@deepseek-ai");
  process.exit(2);
}
if (!fsExists(purgePkg)) {
  console.error("[purge-probe] 找不到 dsh-purge-community: " + purgePkg);
  process.exit(2);
}

function fsExists(p) {
  try {
    return require("node:fs").existsSync(p);
  } catch {
    return false;
  }
}

const load = (rel) => import(pathToFileURL(path.join(purgePkg, rel)).href);
const core = await load("lib/core.js");
const { readTuning } = await load("lib/tuning.js");
const { tallyPatchStatus } = await load("lib/selfcheck.js");

const status = await core.patchStatus(aiBase, core.ALL_PATCHES, { surface, dshHome });
const tally = tallyPatchStatus(status, core.ALL_PATCHES);

console.log("TALLY  ", JSON.stringify(tally));
console.log("ALL    ", core.ALL_PATCHES.length);
console.log("TUNING ", JSON.stringify(readTuning(dshHome)));
console.log("--- not applied ---");
for (const p of core.ALL_PATCHES) {
  const s = status[p.id];
  if (["applied", "already"].includes(s)) continue;
  console.log(
    "#" + p.id,
    p.name,
    "->",
    s,
    "| optIn=" + !!p.optIn,
    "optional=" + !!p.optional,
    "settleWhenAbsent=" + !!p.settleWhenAbsent,
    "silentWhenMissing=" + !!p.silentWhenMissing,
    "permissionOverride=" + !!p.permissionOverride,
  );
}
