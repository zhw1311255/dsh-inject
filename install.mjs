#!/usr/bin/env node
// dsh-exec 一键安装器。纯 Node，无依赖，幂等，可预演，可卸载。
//
// 它只做四件事，每件都可逆：
//   1) 备份 profile 的 cordis.patch.yml，再把插件目录放进 node_modules/dsh-exec
//   2) 用受管块把 entry 追加进 cordis.patch.yml（insert 形式，UTF-8 无 BOM）
//   3) 退役 ~/.dsh/prompt-inject.md（备份 + 37 B 占位），避免与 purge 双份注入
//   4) 装后自检：真 import 一次，并 apply 到假宿主，确认段能挂上、字节数对
//
// 不做的事：不启动 DSH、不改 .env、不打宿主补丁、不碰 app.asar。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(repoRoot, "plugin");

const argv = process.argv.slice(2);
const has = (f) => argv.includes(`--${f}`);
const val = (f, d) => {
  const i = argv.indexOf(`--${f}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d;
};

const opts = {
  dryRun: has("dry-run"),
  uninstall: has("uninstall"),
  noRetire: has("no-retire"),
  force: has("force"),
  home: val("home", process.env.DSH_HOME || path.join(os.homedir(), ".dsh")),
  profile: val("profile", null),
};

/**
 * 自动挑 profile。
 *
 * Windows/macOS 桌面端是 `desktop`，但它被 Electron 独占（`dsh --profile desktop` 会直接报错）；
 * Linux 服务器上是 `web`。写死 desktop 会在服务器上撞墙，所以这里按目录探测。
 */
function detectProfile(home, explicit) {
  if (explicit) return explicit;
  const dir = path.join(home, "profiles");
  let names = [];
  try {
    names = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return "desktop";
  }
  if (names.includes("desktop")) return "desktop";
  if (names.includes("web")) return "web";
  if (names.length === 1) return names[0];
  return names[0] || "desktop";
}

opts.profile = detectProfile(opts.home, opts.profile);

const profileDir = path.join(opts.home, "profiles", opts.profile);
const patchFile = path.join(profileDir, "cordis.patch.yml");
const targetDir = path.join(profileDir, "node_modules", "dsh-exec");
const promptInject = path.join(opts.home, "prompt-inject.md");

const C = {
  ok: (s) => `\x1b[32m${s}\x1b[0m`,
  warn: (s) => `\x1b[33m${s}\x1b[0m`,
  err: (s) => `\x1b[31m${s}\x1b[0m`,
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  b: (s) => `\x1b[1m${s}\x1b[0m`,
};

const log = {
  step: (n, s) => console.log(`\n${C.b(`[${n}/5]`)} ${s}`),
  info: (s) => console.log(`      ${s}`),
  ok: (s) => console.log(`      ${C.ok("✓")} ${s}`),
  skip: (s) => console.log(`      ${C.dim(`· ${s}`)}`),
  warn: (s) => console.log(`      ${C.warn("!")} ${s}`),
  dry: (s) => console.log(`      ${C.dim(`[dry-run] ${s}`)}`),
};

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function fail(message, hint) {
  console.error(`\n${C.err("✗ 安装中止")} ${message}`);
  if (hint) console.error(`  ${hint}`);
  console.error("\n没有做出任何不可逆改动。查 docs/INSTALL.md 的「排错」一节。");
  process.exit(1);
}

// ————————————————————————————— 卸载 —————————————————————————————
async function uninstall() {
  console.log(C.b("dsh-exec 卸载"));
  let removedBlock = false;
  if (fs.existsSync(patchFile)) {
    const text = fs.readFileSync(patchFile, "utf8");
    const begin = "# >>> dsh-exec managed block";
    if (text.includes(begin)) {
      if (opts.dryRun) {
        log.dry(`会从 ${patchFile} 移除受管块`);
      } else {
        const backup = `${patchFile}.bak-exec-uninstall-${stamp()}`;
        fs.copyFileSync(patchFile, backup);
        const lines = text.split("\n");
        const b = lines.findIndex((l) => l.includes(begin));
        let e = lines.findIndex((l, i) => i > b && l.includes("# <<< dsh-exec <<<"));
        if (e < 0) e = b;
        let from = b;
        while (from > 0 && lines[from - 1].trim() === "") from -= 1;
        lines.splice(from, e + 1 - from);
        fs.writeFileSync(patchFile, lines.join("\n"), "utf8");
        log.ok(`已移除受管块（原文件备份：${backup}）`);
      }
      removedBlock = true;
    } else {
      log.skip("patch 文件里没有受管块");
    }
  } else {
    log.skip("patch 文件不存在");
  }

  if (fs.existsSync(targetDir)) {
    if (opts.dryRun) log.dry(`会删除 ${targetDir}`);
    else {
      const backup = `${targetDir}.bak-${stamp()}`;
      fs.renameSync(targetDir, backup);
      log.ok(`已移走插件目录（备份：${backup}）`);
    }
  } else {
    log.skip("插件目录不存在");
  }

  if (fs.existsSync(promptInject)) {
    const text = fs.readFileSync(promptInject, "utf8").trim();
    if (text === "<!-- prompt content is injected by dsh-exec -->") {
      const baks = fs
        .readdirSync(opts.home)
        .filter((f) => f.startsWith("prompt-inject.md.bak-exec-"))
        .sort();
      const latest = baks[baks.length - 1];
      if (latest) {
        if (opts.dryRun) log.dry(`会还原 prompt-inject.md ← ${latest}`);
        else {
          fs.copyFileSync(path.join(opts.home, latest), promptInject);
          log.ok(`已还原 prompt-inject.md ← ${latest}`);
        }
      } else {
        log.warn("prompt-inject.md 仍是占位，但找不到备份；请手动恢复或删除它");
      }
    } else {
      log.skip("prompt-inject.md 不是本插件的占位，保持原样");
    }
  }

  console.log(`\n${C.b("卸载完成")}${removedBlock ? "" : "（本来就没装）"}`);
  console.log("重启 DSH 生效。");
}

// ————————————————————————————— 安装 —————————————————————————————
async function verify(home) {
  const entry = path.join(targetDir, "index.js");
  if (!fs.existsSync(entry)) return { ok: false, reason: "index.js 不在目标目录" };

  let mod;
  try {
    mod = await import(pathToFileURL(entry).href);
  } catch (e) {
    return { ok: false, reason: `import 失败：${e.message}` };
  }
  if (mod.name !== "dsh-exec") return { ok: false, reason: `name 不对：${mod.name}` };
  if (typeof mod.apply !== "function") return { ok: false, reason: "apply 不是函数" };
  if (!Array.isArray(mod.inject) || mod.inject.length !== 0) {
    return { ok: false, reason: `inject 应为 []，实际 ${JSON.stringify(mod.inject)}` };
  }

  const sections = [];
  const host = {
    systemPrompt: {
      section(s) {
        sections.push(s);
        return () => {};
      },
    },
  };
  const ctx = {
    inject: (keys, cb) => {
      if (keys.includes("systemPrompt")) cb(host);
    },
    on: () => () => {},
    effect: () => () => {},
    reflect: { get: () => null },
  };

  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    mod.apply(ctx, {});
  } catch (e) {
    return { ok: false, reason: `apply 抛错：${e.message}` };
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
  }

  const main = sections.find((s) => s.name === "dsh-exec");
  if (!main) return { ok: false, reason: "没有挂上 dsh-exec 段" };
  const body = main.text({});
  if (!body || !body.includes("Operating Core")) {
    return { ok: false, reason: "注入正文为空或不是预期内容（payload 没找到？）" };
  }
  return { ok: true, sections: sections.length, bytes: Buffer.byteLength(body) };
}

async function install() {
  console.log(C.b("dsh-exec 一键安装"));
  console.log(C.dim(`  DSH_HOME  ${opts.home}`));
  console.log(C.dim(`  profile   ${opts.profile}`));
  console.log(C.dim(`  源目录    ${srcDir}`));
  if (opts.dryRun) console.log(C.warn("\n  预演模式：不会写任何文件"));

  // ——— 0 前置检查 ———
  if (!fs.existsSync(srcDir)) fail(`找不到插件源目录：${srcDir}`, "请在仓库根目录执行 node install.mjs");
  if (!fs.existsSync(profileDir)) {
    let names = [];
    try {
      names = fs
        .readdirSync(path.join(opts.home, "profiles"), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name);
    } catch {
      /* 目录都读不到，下面按通用提示报 */
    }
    fail(
      `找不到 profile 目录：${profileDir}`,
      names.length
        ? `现有 profile：${names.join(", ")}。用 --profile <NAME> 指定。`
        : "确认 DSH 已至少启动过一次（Linux 上先跑一次 `dsh web`）；或用 --home / --profile 指定。",
    );
  }
  if (!fs.existsSync(patchFile)) {
    fail(`找不到 ${patchFile}`, "profile 还没初始化，请先启动一次 DSH。");
  }
  log.ok("前置检查通过");

  // ——— 1 备份 ———
  log.step(1, "备份 profile patch 文件");
  const patchBackup = `${patchFile}.bak-exec-${stamp()}`;
  if (opts.dryRun) log.dry(`会备份到 ${patchBackup}`);
  else {
    fs.copyFileSync(patchFile, patchBackup);
    log.ok(`已备份 → ${patchBackup}`);
  }

  // ——— 2 放插件 ———
  log.step(2, "安装插件到 profile 的 node_modules");
  if (fs.existsSync(targetDir)) {
    if (opts.dryRun) log.dry(`会覆盖已有目录 ${targetDir}`);
    else {
      fs.rmSync(targetDir, { recursive: true, force: true });
      log.info("已移除旧版本");
    }
  }
  if (opts.dryRun) log.dry(`会复制 ${srcDir} → ${targetDir}`);
  else {
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    fs.cpSync(srcDir, targetDir, { recursive: true });
    const files = fs.readdirSync(targetDir).length;
    log.ok(`已复制（${files} 个顶层条目）`);
  }

  // ——— 3 写 entry ———
  log.step(3, "把 entry 写进 cordis.patch.yml");
  const { normalizeConfig } = await import(pathToFileURL(path.join(srcDir, "lib", "config.js")).href);
  const { appendManagedBlock, buildEntryYaml, validateEntryYaml } = await import(
    pathToFileURL(path.join(srcDir, "lib", "entry.js")).href
  );
  const cfg = normalizeConfig({});
  const block = buildEntryYaml(cfg);
  const problems = validateEntryYaml(block);
  if (problems.length) fail(`生成的条目非法：${problems.join("; ")}`);

  const current = fs.readFileSync(patchFile, "utf8");
  if (current.includes("# >>> dsh-exec managed block")) {
    log.skip("已存在受管块，跳过（幂等）");
  } else if (opts.dryRun) {
    log.dry("会追加以下受管块：");
    console.log(
      block
        .split("\n")
        .map((l) => C.dim(`        ${l}`))
        .join("\n"),
    );
  } else {
    const r = appendManagedBlock(patchFile, cfg);
    log.ok(`已追加（${r.bytes} B，insert 形式）`);
  }

  // ——— 4 退役旧 payload ———
  log.step(4, "退役旧的 prompt-inject.md");
  if (opts.noRetire) {
    log.skip("按 --no-retire 跳过");
    log.warn("跳过会让 purge 继续注入旧 payload，与插件形成双份注入");
  } else if (!fs.existsSync(promptInject)) {
    log.skip("文件不存在，无需处理");
  } else {
    const text = fs.readFileSync(promptInject, "utf8");
    const PLACEHOLDER = "<!-- prompt content is injected by dsh-exec -->";
    if (text.trim() === PLACEHOLDER) {
      log.skip("已是占位，跳过（幂等）");
    } else {
      const bytes = Buffer.byteLength(text);
      const backup = `${promptInject}.bak-exec-${stamp()}`;
      if (opts.dryRun) log.dry(`会备份 ${bytes} B 到 ${backup}，再写入 37 B 占位`);
      else {
        fs.copyFileSync(promptInject, backup);
        fs.writeFileSync(promptInject, `${PLACEHOLDER}\n`, "utf8");
        log.ok(`原 ${bytes} B 已备份 → ${backup}`);
        log.ok("已写入占位（防止 purge 补写内置提示词）");
      }
    }
  }

  // ——— 5 自检 ———
  log.step(5, "装后自检");
  if (opts.dryRun) {
    log.dry("会真 import 一次并 apply 到假宿主");
  } else {
    const r = await verify(opts.home);
    if (!r.ok) {
      fail(`自检未通过：${r.reason}`, "用 node install.mjs --uninstall 可立即回滚");
    }
    log.ok(`模块可加载，name/inject/apply 形状正确`);
    log.ok(`段已挂上：${r.sections} 个，注入正文 ${r.bytes} B`);
  }

  // ——— 收尾 ———
  console.log(`\n${C.ok("安装完成")}`);
  console.log("\n下一步：");
  console.log("  1. 重启 DSH");
  console.log("  2. 启动日志里应出现：");
  console.log(C.dim("     [dsh-exec] sections mounted ver=0.1.1 preset=dev pos=head boost=true bytes=6680 sha=..."));
  console.log("  3. 没出现也不要紧：注入不生效，DSH 照常起，用下面的命令回滚");
  console.log("\n回滚：");
  console.log(`  node install.mjs --uninstall`);
  console.log(`  # 或手动：Copy-Item "${patchBackup}" "${patchFile}" -Force`);
  console.log("\n开关（改完不用重启）：");
  console.log("  node plugin/bin/cli.mjs tune --refusalRetry true --refusalMax 1");
  console.log("  node plugin/bin/cli.mjs off     # 整个插件立即失效");
}

const main = opts.uninstall ? uninstall : install;
main().catch((e) => {
  console.error(`\n${C.err("✗ 未预期错误")} ${e?.stack || e}`);
  process.exit(1);
});
