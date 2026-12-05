#!/usr/bin/env node
// 自更新检查（离线安全，绝不静默覆盖）。
//
// 为什么不做成上游那种「自动下载并替换自己」：
//   上游是发给终端用户的独立发行版，替身才能自动升级；本插件是 git clone + release 安装，
//   静默自替换会让「装的是哪个版本」变得不可追踪。这里只做三件事：
//     1) 查最新版和本地版本比
//     2) --download 时把包下到缓存目录并校验 SHA256
//     3) 打印明确的安装命令，由人决定执行
//
// 用法:
//   node bin/update-check.mjs
//   node bin/update-check.mjs --json
//   node bin/update-check.mjs --download
//   node bin/update-check.mjs --repo owner/name --asset dsh-exec-0.3.0.tgz
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const has = (f) => argv.includes(`--${f}`);
const val = (f, d) => {
  const i = argv.indexOf(`--${f}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d;
};

const REPO = val("repo", process.env.DSH_EXEC_REPO || "zhw1311255/dsh-config-jp");
const DSH_HOME = process.env.DSH_HOME || path.join(process.env.HOME || process.env.USERPROFILE || ".", ".dsh");
const CACHE = path.join(DSH_HOME, "plugins-cache");

function localVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version || "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function cmp(a, b) {
  const pa = String(a).replace(/^v/, "").split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, "").split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { accept: "application/vnd.github+json", "user-agent": "dsh-exec-update-check" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const current = localVersion();
  let release;
  try {
    release = await fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`);
  } catch (e) {
    const msg = `无法访问 GitHub（${e.message}）。离线环境属正常，不做任何改动。`;
    if (has("json")) console.log(JSON.stringify({ ok: false, current, error: msg }, null, 2));
    else console.log(`dsh-exec 当前版本 ${current}\n${msg}`);
    process.exit(0);
  }

  const tag = String(release.tag_name || "").replace(/^v/, "");
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const wanted = val("asset", "");
  const asset =
    assets.find((a) => wanted && a.name === wanted) ||
    assets.find((a) => /^dsh-exec-.*\.tgz$/.test(a.name)) ||
    null;
  // 两类版本号不可直接比较：仓库 release 是 v1.3.0，插件是 0.3.0。
  // 以资产文件名里的插件版本为准（dsh-exec-<ver>.tgz），tag 只用来定位 release。
  const assetVersion = asset ? (String(asset.name).match(/^dsh-exec-(.+)\.tgz$/)?.[1] ?? "") : "";
  const newer = assetVersion ? cmp(assetVersion, current) > 0 : false;

  if (has("download")) {
    if (!asset) {
      console.error(`最新 release v${tag} 里没有 dsh-exec 包资产`);
      process.exit(1);
    }
    fs.mkdirSync(CACHE, { recursive: true });
    const dest = path.join(CACHE, asset.name);
    console.log(`下载 ${asset.name} ...`);
    const res = await fetch(asset.browser_download_url, { headers: { "user-agent": "dsh-exec-update-check" } });
    if (!res.ok) {
      console.error(`下载失败 HTTP ${res.status}`);
      process.exit(1);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
    const sha = crypto.createHash("sha256").update(buf).digest("hex");

    // 与仓库里的 SHA256SUMS.txt 对照（有就校验，没有就只报自己算的）
    let expect = "";
    try {
      const sumsAsset = assets.find((a) => a.name === "SHA256SUMS.txt");
      if (sumsAsset) {
        const r2 = await fetch(sumsAsset.browser_download_url, { headers: { "user-agent": "dsh-exec-update-check" } });
        if (r2.ok) {
          const text = await r2.text();
          const line = text.split("\n").find((l) => l.includes(asset.name));
          if (line) expect = line.trim().split(/\s+/)[0];
        }
      }
    } catch {}

    const ok = expect ? expect === sha : true;
    console.log(`  文件   ${dest}`);
    console.log(`  SHA256 ${sha}`);
    if (expect) console.log(`  期望   ${expect}  ${ok ? "✓ 匹配" : "✗ 不匹配"}`);
    if (!ok) {
      console.error("校验不匹配，已删除下载文件，未做任何安装。");
      try { fs.unlinkSync(dest); } catch {}
      process.exit(1);
    }
    console.log("");
    console.log("下一步（自己执行，脚本不会替你装）：");
    console.log(`  dsh plugin --profile <profile> add ${dest}`);
    process.exit(0);
  }

  if (has("json")) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          current,
          latestPlugin: assetVersion || null,
          latestReleaseTag: tag,
          newer,
          asset: asset?.name ?? null,
          url: asset?.browser_download_url ?? null,
          repo: REPO,
        },
        null,
        2,
      ),
    );
    process.exit(0);
  }

  console.log(`dsh-exec 当前版本 ${current}`);
  console.log(`最新 release    v${tag || "?"}（${REPO}）`);
  if (!tag) {
    console.log("没有解析到 tag，跳过比较。");
  } else if (newer) {
    console.log(`有新版本可用。下载并校验： node bin/update-check.mjs --download`);
  } else {
    console.log("已是最新（或本地版本更新）。");
  }
  if (asset) console.log(`资产            ${asset.name}（${asset.size} B）`);
}

main().catch((e) => {
  console.error("update-check 失败:", e?.message || e);
  process.exit(1);
});
