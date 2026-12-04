// 生成 profile cordis.patch.yml 的条目。
//
// 必须是 insert 形式：宿主 dsh-app-boot 的 applyEntryPatches 对「普通条目」是按 id
// 匹配已有条目，匹配不到只 warn 然后 continue；只有 `- insert:` 分支会 push 进树里。
// 这一条是实测出来的，写成 `- id: dsh-exec` 会静默不生效。
export function buildEntryYaml(cfg) {
  const lines = [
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
    `        autoRetry: ${cfg.autoRetry}`,
    `        retryMax: ${cfg.retryMax}`,
    `        autoContinue: ${cfg.autoContinue}`,
    `        continueMax: ${cfg.continueMax}`,
    `        continueText: '${cfg.continueText}'`,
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
