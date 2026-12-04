#!/usr/bin/env node
// 离线 CLI。不加载宿主、不碰 profile，可以在任何机器/服务器上跑。
// 用途：改完 parts 先自检，再决定要不要装。
import fs from "node:fs";
import path from "node:path";
import {
  describeConfig,
  dshHome,
  killSwitchPath,
  normalizeConfig,
  pluginRoot,
  resolveSourceDir,
  tuningPath,
} from "../lib/config.js";
import { checkScale, renderPayload } from "../lib/payload.js";
import { buildEntryYaml, validateEntryYaml, appendManagedBlock, removeManagedBlock, hasManagedBlock } from "../lib/entry.js";
import { readPurgeRetryState, resolveRetryOwner } from "../lib/purge-bridge.js";
import { RETIRE_PLACEHOLDER, applyRetire, planRetire, revertRetire } from "../lib/retire.js";

const argv = process.argv.slice(2);
const cmd = argv[0] || "status";
const flag = (k, d = undefined) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d;
};

function buildConfig() {
  const raw = {
    preset: flag("preset", "dev"),
    sourceDir: flag("source", ""),
    injectPosition: flag("position", "head"),
    askPolicy: flag("ask", "cost-gated"),
    verbose: true,
  };
  const cfg = normalizeConfig(raw);
  cfg.sourceDirResolved = resolveSourceDir(cfg.sourceDir);
  return cfg;
}

function cmdCheck() {
  const cfg = buildConfig();
  const r = renderPayload(cfg);
  const problems = checkScale(r, cfg);
  const tokens = Math.round(r.bytes / 3.75);
  console.log(`preset=${cfg.preset} parts=${r.parts.join("+")}`);
  console.log(`bytes=${r.bytes} lines=${r.lines} tokens≈${tokens} sha=${r.sha}`);
  if (problems.length) {
    console.log(`SCALE: ${problems.join("; ")}`);
    return 2;
  }
  console.log("SCALE: ok");
  return 0;
}

function cmdRender() {
  const cfg = buildConfig();
  process.stdout.write(renderPayload(cfg).body);
  return 0;
}

function cmdStatus() {
  const cfg = buildConfig();
  const r = renderPayload(cfg);
  let version = "0.0.0";
  try {
    version = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    /* ignore */
  }
  const out = {
    plugin: { name: "dsh-exec", version },
    config: describeConfig(cfg),
    payload: { bytes: r.bytes, lines: r.lines, sha: r.sha, parts: r.parts },
    dshHome: dshHome(),
    tuning: tuningPath(),
    killSwitch: { path: killSwitchPath(), active: fs.existsSync(killSwitchPath()) },
  };
  console.log(JSON.stringify(out, null, 2));
  return 0;
}

function cmdSwitch(on) {
  const p = killSwitchPath();
  if (on) {
    fs.rmSync(p, { force: true });
    console.log("enabled (kill switch removed)");
  } else {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, "");
    console.log(`disabled (kill switch created: ${p})`);
  }
  return 0;
}

function cmdTune() {
  const patch = {};
  for (const key of ["preset", "injectPosition", "askPolicy", "continueText"]) {
    const v = flag(key);
    if (v !== undefined) patch[key] = v;
  }
  for (const key of ["refusalRetry", "autoRetry", "autoContinue", "boost", "verbose", "dryRun"]) {
    const v = flag(key);
    if (v === "true") patch[key] = true;
    if (v === "false") patch[key] = false;
  }
  for (const key of ["refusalMax", "retryMax", "continueMax"]) {
    const v = flag(key);
    if (v !== undefined && Number.isFinite(Number(v))) patch[key] = Number(v);
  }
  if (!Object.keys(patch).length) {
    console.log("usage: tune --refusalRetry true --refusalMax 1 --askPolicy cost-gated ...");
    return 1;
  }
  const file = tuningPath();
  let cur = {};
  try {
    cur = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    cur = {};
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...cur, ...patch }, null, 2));
  console.log(JSON.stringify({ file, effective: { ...cur, ...patch } }, null, 2));
  return 0;
}

/** 把内容源仓库的 parts 复制进插件自带副本，让插件装进 profile 后不依赖仓库路径。 */
function cmdSync() {
  const cfg = buildConfig();
  const src = path.join(cfg.sourceDirResolved, "parts");
  const dst = path.join(pluginRoot(), "payload", "parts");
  fs.mkdirSync(dst, { recursive: true });
  let n = 0;
  for (const f of fs.readdirSync(src)) {
    if (!f.endsWith(".md")) continue;
    fs.copyFileSync(path.join(src, f), path.join(dst, f));
    n += 1;
  }
  console.log(`synced ${n} parts from ${src}`);
  console.log(`            -> ${dst}`);
  return n > 0 ? 0 : 1;
}

/**
 * 打印可直接粘贴进 profile cordis.patch.yml 的条目。
 *
 * 必须是 insert 形式：宿主的 applyEntryPatches 对「普通条目」是按 id 匹配已有条目，
 * 匹配不到只 warn 然后跳过；只有 `- insert:` 才会把新条目 push 进树里。
 */
function cmdEntry() {
  const cfg = buildConfig();
  const text = buildEntryYaml(cfg);
  const problems = validateEntryYaml(text);
  process.stdout.write(text);
  if (problems.length) {
    console.error(`ENTRY INVALID: ${problems.join("; ")}`);
    return 1;
  }
  return 0;
}

/**
 * 退役 ~/.dsh/prompt-inject.md：备份原文件，写入一行非空占位。
 *
 * 不能直接删：purge 的 seedPromptInjectAtBoot 在文件缺失或为空时会补写它内置的
 * 加密提示词，等于换了个更大的东西回来。
 */
function cmdRetire() {
  const plan = planRetire();
  if (plan.action === "missing") {
    console.log(`nothing to retire: ${plan.file} 不存在（purge 将使用其内置默认）`);
    return 0;
  }
  if (plan.action === "already") {
    console.log(`already retired: ${plan.file}`);
    return 0;
  }
  if (argv.includes("--dry-run")) {
    console.log(JSON.stringify({ dryRun: true, ...plan }, null, 2));
    return 0;
  }
  const r = applyRetire();
  console.log(`retired ${r.file}`);
  console.log(`  原文件 ${r.bytes} B 已备份 -> ${r.backup}`);
  console.log(`  占位   ${Buffer.byteLength(RETIRE_PLACEHOLDER, "utf8")} B`);
  console.log("  还原：node bin/cli.mjs revert --from <备份路径>");
  return 0;
}

function cmdRevert() {
  const from = flag("from");
  if (!from) {
    console.error("usage: revert --from <备份路径>");
    return 1;
  }
  const r = revertRetire(from);
  console.log(`restored ${r.restored} -> ${r.file}`);
  return 0;
}

/** 只读查看 purge 的推脱开关与归属判定。 */
function cmdPurge() {
  const cfg = buildConfig();
  const purge = readPurgeRetryState();
  const decision = resolveRetryOwner(cfg, purge);
  console.log(
    JSON.stringify(
      {
        purge: {
          tuning: purge.found || "(未找到 tuning.json，视同未开启)",
          refusalRetry: purge.refusalRetry,
        },
        self: { refusalRetry: cfg.refusalRetry, refusalMax: cfg.refusalMax, retryOwner: cfg.retryOwner },
        decision,
        promptInject: planRetire(),
      },
      null,
      2,
    ),
  );
  return 0;
}

/** profile 的 patch 文件路径。可用 --file 覆盖（web 等其它 profile）。 */
function profilePatchPath() {
  return flag("file", path.join(dshHome(), "profiles", "desktop", "cordis.patch.yml"));
}

/**
 * 幂等安装：把受管块追加到 profile patch 文件。
 * 用 Node 写 UTF-8 无 BOM，绕开 PowerShell 5.1 `-Encoding utf8` 会塞 BOM 把 YAML 弄坏的问题。
 */
function cmdInstall() {
  const cfg = buildConfig();
  const file = profilePatchPath();
  if (argv.includes("--dry-run")) {
    let current = "";
    try {
      current = fs.readFileSync(file, "utf8");
    } catch {
      current = "";
    }
    console.log(JSON.stringify({ dryRun: true, file, alreadyInstalled: hasManagedBlock(current) }, null, 2));
    console.log(buildEntryYaml(cfg));
    return 0;
  }
  const r = appendManagedBlock(file, cfg);
  console.log(JSON.stringify(r, null, 2));
  if (r.action === "appended") {
    console.log("下一步：node bin/cli.mjs retire   # 退役旧的 prompt-inject.md");
    console.log("然后重启 DSH");
  }
  return 0;
}

function cmdUninstall() {
  const file = profilePatchPath();
  if (argv.includes("--dry-run")) {
    let current = "";
    try {
      current = fs.readFileSync(file, "utf8");
    } catch {
      current = "";
    }
    console.log(JSON.stringify({ dryRun: true, file, present: hasManagedBlock(current) }, null, 2));
    return 0;
  }
  console.log(JSON.stringify(removeManagedBlock(file), null, 2));
  return 0;
}

const table = {
  check: cmdCheck,
  render: cmdRender,
  status: cmdStatus,
  tune: cmdTune,
  sync: cmdSync,
  entry: cmdEntry,
  install: cmdInstall,
  uninstall: cmdUninstall,
  retire: cmdRetire,
  revert: cmdRevert,
  purge: cmdPurge,
  off: () => cmdSwitch(false),
  on: () => cmdSwitch(true),
};

const fn = table[cmd];
if (!fn) {
  console.log(
    "usage: dsh-exec <check|render|status|tune|sync|entry|install|uninstall|retire|revert|purge|on|off> [--preset dev] [--source DIR] [--file PATCH] [--dry-run]",
  );
  process.exit(1);
}
process.exit(fn());
