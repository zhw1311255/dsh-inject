import fs from "node:fs";
import path from "node:path";

// 生成 profile cordis.patch.yml 的条目。
// 必须是 insert 形式：宿主 dsh-app-boot 的 applyEntryPatches 对「普通条目」是按 id
// 匹配已有条目，匹配不到只 warn 然后 continue；只有 `- insert:` 分支会 push 进树里。
// 这一条是实测出来的，写成 `- id: dsh-exec` 会静默不生效。
//
// 块首尾加注释标记，好让 CLI 幂等追加、精确移除，也避免手改时被误删。
export const MARK_BEGIN = "# >>> dsh-exec managed block — 由 dsh-exec CLI 维护，勿手改 >>>";
export const MARK_END = "# <<< dsh-exec <<<";

export function buildEntryYaml(cfg) {
  const lines = [
    MARK_BEGIN,
    "- insert:",
    "    - id: dsh-exec",
    "      name: 'dsh-exec'",
    "      config:",
    "        enabled: true",
    "        dryRun: false",
    "        verbose: false",
    `        preset: ${cfg.preset}`,
    "        sourceDir: ''",
    `        injectPosition: ${cfg.injectPosition}`,
    `        boost: ${cfg.boost}`,
    "        excludePresets: []",
    "        excludeSessions: []",
    "        layers: { main: true, boost: true }",
    `        askPolicy: ${cfg.askPolicy}`,
    `        scale: { maxBytes: ${cfg.scale.maxBytes}, maxLines: ${cfg.scale.maxLines} }`,
    `        refusalRetry: ${cfg.refusalRetry}`,
    `        refusalMax: ${cfg.refusalMax}`,
    `        refusalSeed: ${cfg.refusalSeed}`,
    `        refusalDecompose: ${cfg.refusalDecompose}`,
    `        retryOwner: ${cfg.retryOwner}`,
    `        emptyResponseGuard: ${cfg.emptyResponseGuard}`,
    `        autoRetry: ${cfg.autoRetry}`,
    `        retryMax: ${cfg.retryMax}`,
    `        autoContinue: ${cfg.autoContinue}`,
    `        continueMax: ${cfg.continueMax}`,
    `        continueText: '${cfg.continueText}'`,
    MARK_END,
  ];
  return lines.join("\n") + "\n";
}

/** 粗校验：必须包含 insert 头，且不能出现顶层 `- id:` 这种会被跳过的写法。 */
export function validateEntryYaml(text) {
  const problems = [];
  const src = String(text || "");
  if (!/^-\s*insert:\s*$/m.test(src)) problems.push("missing top-level `- insert:`");
  if (/^-\s*id:/m.test(src)) problems.push("bare `- id:` entry would be skipped by the host");
  if (!/^\s+-\s*id:\s*dsh-exec\s*$/m.test(src)) problems.push("missing nested `id: dsh-exec`");
  if (!/^\s+name:\s*'dsh-exec'\s*$/m.test(src)) problems.push("missing nested `name: 'dsh-exec'`");
  return problems;
}

export function hasManagedBlock(text) {
  return String(text || "").includes(MARK_BEGIN);
}

/**
 * 把受管块追加到 patch 文件。幂等：已有标记就不动。
 * 用 UTF-8 无 BOM 写，避免 PowerShell 5.1 的 `-Encoding utf8` 在文件中间塞 BOM 把 YAML 弄坏。
 */
export function appendManagedBlock(file, cfg) {
  const text = buildEntryYaml(cfg);
  const problems = validateEntryYaml(text);
  if (problems.length) throw new Error(`entry invalid: ${problems.join("; ")}`);

  let current = "";
  try {
    current = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (hasManagedBlock(current)) return { action: "already", file, bytes: Buffer.byteLength(text) };

  const sep = current.length && !current.endsWith("\n") ? "\n\n" : current.length ? "\n" : "";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, current + sep + text, { encoding: "utf8", flag: "w" });
  return { action: "appended", file, bytes: Buffer.byteLength(text) };
}

/** 按标记精确移除受管块，连同它前面的空行。 */
export function removeManagedBlock(file) {
  let current;
  try {
    current = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return { action: "absent", file };
    throw e;
  }
  const lines = current.split("\n");
  const begin = lines.findIndex((l) => l.includes(MARK_BEGIN));
  if (begin < 0) return { action: "absent", file };
  let end = lines.findIndex((l, i) => i > begin && l.includes(MARK_END));
  if (end < 0) end = begin; // 标记残缺：只删开头那行，宁可少删也不误删用户内容
  let from = begin;
  while (from > 0 && lines[from - 1].trim() === "") from -= 1;
  const removed = lines.slice(begin, end + 1).join("\n").length;
  lines.splice(from, end + 1 - from);
  fs.writeFileSync(file, lines.join("\n"), { encoding: "utf8", flag: "w" });
  return { action: "removed", file, removedBytes: removed };
}
