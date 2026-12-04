// 把 parts/*.md 按预设拼成一段注入正文。
// 纯函数 + 只读文件，不写任何宿主文件——这是与 purge 最大的边界差异：
// purge 会 seed ~/.dsh/prompt-inject.md，本插件永不写它，避免两边互相覆盖。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const PRESET_PARTS = Object.freeze({
  dev: ["00-core", "10-code", "40-format"],
  write: ["00-core", "20-creative", "40-format"],
  redteam: ["00-core", "30-redteam", "40-format"],
  full: ["00-core", "10-code", "20-creative", "30-redteam", "40-format"],
});

const STRIP_META = /<!--[\s\S]*?-->/g;

/** DSH 只认 cwd/model/provider 的 {{...}}，其余会抛 malformed 并整段丢弃。 */
const INTERPOLATE_ALLOWED = new Set(["cwd", "model", "provider"]);

export function escapeDshInterpolation(text) {
  const src = String(text || "");
  if (!src.includes("{{")) return src;
  return src.replace(/\{\{([^{}]*)\}\}|(\{\{)/g, (all, name, open) => {
    if (name !== undefined && INTERPOLATE_ALLOWED.has(name)) return all;
    if (open) return "{ {";
    return `{ {${name}}}`;
  });
}

function readPart(sourceDir, name) {
  const file = path.join(sourceDir, "parts", `${name}.md`);
  const raw = fs.readFileSync(file, "utf8");
  const body = raw.replace(STRIP_META, "").replace(/\r\n?/g, "\n").trim();
  if (!body) throw new Error(`empty part: ${name}`);
  return body;
}

/**
 * 渲染注入正文。
 * @returns {{body:string, bytes:number, lines:number, sha:string, parts:string[]}}
 */
export function renderPayload(cfg) {
  const names = PRESET_PARTS[cfg.preset];
  if (!names) throw new Error(`unknown preset: ${cfg.preset}`);
  const dir = cfg.sourceDirResolved || cfg.sourceDir;
  if (!dir) throw new Error("sourceDir not resolved");
  const body =
    names.map((n) => readPart(dir, n)).join("\n\n---\n\n") + "\n";
  return {
    body,
    bytes: Buffer.byteLength(body, "utf8"),
    lines: body.split("\n").length,
    sha: crypto.createHash("sha256").update(body).digest("hex").slice(0, 12),
    parts: [...names],
  };
}

/** 规模硬阈值检查：超了就报，不静默截断。 */
export function checkScale(rendered, cfg) {
  const problems = [];
  if (rendered.bytes > cfg.scale.maxBytes) {
    problems.push(`bytes ${rendered.bytes} > ${cfg.scale.maxBytes}`);
  }
  if (rendered.lines > cfg.scale.maxLines * 6) {
    // 单文件 120 行是"产物"的规模约束，注入正文本身允许 6 倍余量。
    problems.push(`lines ${rendered.lines} > ${cfg.scale.maxLines * 6}`);
  }
  return problems;
}
