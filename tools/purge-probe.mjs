// Read-only probe: per-patch status against the real desktop host + effective tuning.
import * as core from "file:///C:/Users/13112/.dsh/profiles/desktop/node_modules/dsh-purge-community/lib/core.js";
import { readTuning } from "file:///C:/Users/13112/.dsh/profiles/desktop/node_modules/dsh-purge-community/lib/tuning.js";
import { tallyPatchStatus } from "file:///C:/Users/13112/.dsh/profiles/desktop/node_modules/dsh-purge-community/lib/selfcheck.js";

const aiBase = "D:\\dsh\\resources\\app\\dsh\\node_modules\\@deepseek-ai";
const home = "C:\\Users\\13112\\.dsh";
const status = await core.patchStatus(aiBase, core.ALL_PATCHES, { surface: "desktop", dshHome: home });
const tally = tallyPatchStatus(status, core.ALL_PATCHES);
console.log("TALLY  ", JSON.stringify(tally));
console.log("ALL    ", core.ALL_PATCHES.length);
console.log("TUNING ", JSON.stringify(readTuning(home)));
console.log("--- not applied ---");
for (const p of core.ALL_PATCHES) {
  const s = status[p.id];
  if (["applied", "already"].includes(s)) continue;
  console.log(`#${p.id} ${p.name} -> ${s} | optIn=${!!p.optIn} optional=${!!p.optional} settleWhenAbsent=${!!p.settleWhenAbsent} silentWhenMissing=${!!p.silentWhenMissing} permissionOverride=${!!p.permissionOverride}`);
}
