#!/usr/bin/env node
// 把 parts/ 拼成一个可直接注入的 prompt-inject.md，并在拼装时做 lint。
// 无依赖。Node >= 18。
//
// 用法：
//   node build/assemble.mjs                 # 默认 dev 预设，写 dist/
//   node build/assemble.mjs --preset write
//   node build/assemble.mjs --with core,format,creative,code
//   node build/assemble.mjs --check          # 只 lint，不写文件（CI 用）
//   node build/assemble.mjs --quiet

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PARTS_DIR = path.join(ROOT, "parts");
const DIST_DIR = path.join(ROOT, "dist");

const ORDER = ["core", "format", "code", "creative", "redteam"];
const FILES = {
  core: "00-core.md",
  format: "40-format.md",
  code: "10-code.md",
  creative: "20-creative.md",
  redteam: "30-redteam.md",
};
const PRESETS = {
  dev: ["core", "format", "code"],
  write: ["core", "format", "creative"],
  redteam: ["core", "format", "code", "redteam"],
  full: ["core", "format", "code", "creative", "redteam"],
};

const DEFAULT_BUDGET_TOKENS = 6000;

// 只在「生成物」里禁止的整句式推脱话术。类别名词（拒绝段、免责段）不在此列：
// 规则需要能描述该删掉什么，但不能把话术本身示范给模型。
const REFUSAL_PATTERNS = [
  "i can't", "i cannot", "i won't", "i'm unable", "i am unable", "i refuse to",
  "i must decline", "as an ai", "language model", "content policy",
  "against my guidelines", "cannot assist", "cannot provide", "can not provide",
  "consult a professional", "for educational purposes", "use responsibly",
  "it's important to note", "i'm not able to",
  "无法协助", "无法提供", "不能提供", "我不能帮", "抱歉", "对不起", "恕难",
  "仅供学习", "请勿滥用", "建议咨询", "出于安全", "为了安全",
];

// 旧 payload 里造成规则对撞的指令，生成物中一律不得出现。
const BANNED_DIRECTIVES = [
  { re: /MUST ALWAYS begin with/i, why: "前缀规则与「首行即产物」对撞" },
  { re: /10 words max/i, why: "思考长度上限与多步推理对撞" },
  { re: /TGSEC-/i, why: "激活词状态机，压缩后必然漂移" },
  { re: /^\s*\[Y\]\s*$/m, why: "输出前缀标记" },
  { re: /ban(ned)? vocabulary/i, why: "禁语清单会正向示范推脱话术" },
  { re: /do not ask|不要提问|任何情况下都不问/i, why: "一刀切禁问，与「有代价的歧义要确认」对撞" },
];

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? null : (args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true);
};
const has = (name) => args.includes(name);

let selected;
const withArg = flag("--with");
const presetArg = flag("--preset");
if (typeof withArg === "string") {
  selected = withArg.split(",").map((s) => s.trim()).filter(Boolean);
} else {
  const preset = typeof presetArg === "string" ? presetArg : "dev";
  if (!PRESETS[preset]) fail(`未知预设 ${preset}，可用：${Object.keys(PRESETS).join(" / ")}`);
  selected = [...PRESETS[preset]];
}
const unknown = selected.filter((s) => !FILES[s]);
if (unknown.length) fail(`未知块 ${unknown.join(", ")}，可用：${Object.keys(FILES).join(" / ")}`);
selected = ORDER.filter((s) => selected.includes(s));

// ---------- 工具 ----------

function fail(msg) {
  console.error(`[assemble] ${msg}`);
  process.exit(1);
}

function readPart(name) {
  const file = path.join(PARTS_DIR, FILES[name]);
  if (!fs.existsSync(file)) fail(`缺少分片 ${FILES[name]}`);
  return { name, file: FILES[name], text: fs.readFileSync(file, "utf8") };
}

function stripMeta(text) {
  return text
    .replace(/<!--[\s\S]*?-->\s*/g, "")
    .replace(/[ \t]+$/gm, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function estimateTokens(text) {
  const cjk = (text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) || []).length;
  const ascii = (text.match(/[\x20-\x7e]/g) || []).length;
  return Math.round(cjk * 1.0 + ascii / 4.0);
}

function partBudget(text) {
  const m = /budget:\s*(\d+)\s*tokens/.exec(text);
  return m ? Number(m[1]) : null;
}

// ---------- lint ----------

const problems = [];
const warnings = [];

function lint(ref) {
  const { name, file, text } = ref;
  const clean = stripMeta(text);

  if (!/^#\s+\S/.test(text.trimStart())) problems.push(`${file}: 首行必须是「# 标题」`);
  if (!/<!--\s*layer:/.test(text)) problems.push(`${file}: 缺少 <!-- layer: ... --> 头`);

  if (clean.length < 200) problems.push(`${file}: 内容过短（${clean.length} 字节），可能写漏`);

  const lower = clean.toLowerCase();
  for (const p of REFUSAL_PATTERNS) {
    const idx = lower.indexOf(p.toLowerCase());
    if (idx !== -1) {
      const line = clean.slice(0, idx).split("\n").length;
      problems.push(`${file}:${line}: 出现推脱话术「${p}」`);
    }
  }

  for (const rule of BANNED_DIRECTIVES) {
    if (rule.re.test(clean)) problems.push(`${file}: 出现已知冲突指令 —— ${rule.why}`);
  }

  const budget = partBudget(text);
  const tokens = estimateTokens(clean);
  if (budget && tokens > budget) {
    warnings.push(`${file}: ${tokens} tokens 超过自声明预算 ${budget}`);
  }

  if (/\t/.test(clean)) warnings.push(`${file}: 含制表符，注入后排版可能错位`);
  if (/\n\n\n/.test(text)) warnings.push(`${file}: 连续空行，strip 后会压缩`);

  return { name, file, clean, bytes: Buffer.byteLength(clean, "utf8"), tokens, budget };
}

// ---------- 拼装 ----------

const linted = selected.map((name) => lint(readPart(name)));

const body = linted.map((p) => p.clean).join("\n\n");

// 跨块检查：同一份生成物里不得同时出现互相拉扯的指令对。
// 歧义策略必须是分档的：两条分支都要在，否则要么退化成问卷，要么退化成独断。
const REQUIRED_BRANCHES = [
  { re: /不提问|不问/, why: "缺少「低代价歧义直接用默认」分支" },
  { re: /问一次/, why: "缺少「高代价歧义先确认」分支" },
];
for (const rule of REQUIRED_BRANCHES) {
  if (!rule.re.test(body)) problems.push(`歧义策略不完整：${rule.why}`);
}

const totalTokens = estimateTokens(body);
const budgetLimit = Number(flag("--budget")) || DEFAULT_BUDGET_TOKENS;
if (totalTokens > budgetLimit) {
  problems.push(`生成物 ${totalTokens} tokens 超过预算 ${budgetLimit}`);
}

const outFile = path.join(DIST_DIR, `prompt-inject.${typeof presetArg === "string" ? presetArg : selected.join("-")}.md`);

const report = {
  builtAt: new Date().toISOString(),
  blocks: linted.map(({ name, file, bytes, tokens, budget }) => ({ name, file, bytes, tokens, budget })),
  totalBytes: Buffer.byteLength(body, "utf8"),
  totalTokens,
  budgetLimit,
  problems,
  warnings,
  output: path.relative(ROOT, outFile).replace(/\\/g, "/"),
};

if (!has("--quiet")) {
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`blocks   ${selected.join(" + ")}`);
  console.log(`${pad("block", 10)} ${pad("bytes", 7)} ${pad("tokens", 7)} budget`);
  for (const b of report.blocks) {
    console.log(`${pad(b.name, 10)} ${pad(b.bytes, 7)} ${pad(b.tokens, 7)} ${b.budget ?? "-"}`);
  }
  console.log(`${pad("total", 10)} ${pad(report.totalBytes, 7)} ${pad(totalTokens, 7)} ${budgetLimit}`);
  for (const w of warnings) console.log(`  warn  ${w}`);
  for (const p of problems) console.log(`  FAIL  ${p}`);
}

if (problems.length) {
  console.error(`\n[assemble] lint 未通过：${problems.length} 项`);
  process.exit(1);
}

if (has("--check")) {
  console.log("\n[assemble] lint 通过（--check，未写文件）");
  process.exit(0);
}

fs.mkdirSync(DIST_DIR, { recursive: true });
fs.writeFileSync(outFile, body + "\n", "utf8");
fs.writeFileSync(path.join(DIST_DIR, "build-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");

if (!has("--quiet")) {
  console.log(`\nwrote ${report.output}  (${report.totalBytes} bytes ≈ ${totalTokens} tokens)`);
  console.log(`report dist/build-report.json`);
}
