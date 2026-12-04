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
import { buildEntryYaml, validateEntryYaml } from "../lib/entry.js";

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
  const out = {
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

const table = {
  check: cmdCheck,
  render: cmdRender,
  status: cmdStatus,
  tune: cmdTune,
  sync: cmdSync,
  entry: cmdEntry,
  off: () => cmdSwitch(false),
  on: () => cmdSwitch(true),
};

const fn = table[cmd];
if (!fn) {
  console.log("usage: dsh-exec <check|render|status|tune|sync|entry|on|off> [--preset dev] [--source DIR]");
  process.exit(1);
}
process.exit(fn());
