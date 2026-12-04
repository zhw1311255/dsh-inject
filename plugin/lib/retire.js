// prompt-inject.md 的退役计划。
//
// 背景：purge 在启动时会读 ~/.dsh/prompt-inject.md 并注入（readInjectFallback），
// 而本插件用自己的 systemPrompt 段注入内容。两边都开就是两份注入，旧那份里还有
// 互相冲突的指令，会把新的也一起废掉。
//
// 退役不能简单删文件：purge 的 seedPromptInjectAtBoot 在「文件不存在或为空」时会
// 补写它的内置加密提示词，等于换了个更大的东西回来。所以必须留一行非空占位。
import fs from "node:fs";
import path from "node:path";

import { dshHome } from "./config.js";

/** 短、非空、无指令语义。purge 会把它原样注入，约 37 字节。 */
export const RETIRE_PLACEHOLDER = "<!-- prompt content is injected by dsh-exec -->\n";

export function promptInjectPath(home = dshHome()) {
  return path.join(home, "prompt-inject.md");
}

/**
 * 算出该做什么，不做任何写入。
 * @returns {{action:"missing"|"already"|"retire", file:string, bytes:number}}
 */
export function planRetire(home = dshHome()) {
  const file = promptInjectPath(home);
  let raw = null;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return { action: "missing", file, bytes: 0 };
  }
  const bytes = Buffer.byteLength(raw, "utf8");
  if (raw.trim() === RETIRE_PLACEHOLDER.trim()) return { action: "already", file, bytes };
  return { action: "retire", file, bytes };
}

/**
 * 执行退役：备份原文件到 .bak-exec-<时间戳>，再写占位。
 * 返回做了哪些事，供 CLI 打印；任何一步失败都向上抛，由 CLI 报错。
 */
export function applyRetire(home = dshHome(), now = new Date()) {
  const plan = planRetire(home);
  if (plan.action !== "retire") return { ...plan, backup: null };

  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
  const backup = `${plan.file}.bak-exec-${stamp}`;
  fs.copyFileSync(plan.file, backup);
  fs.writeFileSync(plan.file, RETIRE_PLACEHOLDER, "utf8");
  return { ...plan, action: "retired", backup };
}

/** 还原：把最近一次备份写回去。 */
export function revertRetire(backupFile, home = dshHome()) {
  if (!backupFile) throw new Error("需要指定备份文件");
  if (!fs.existsSync(backupFile)) throw new Error(`备份不存在: ${backupFile}`);
  fs.copyFileSync(backupFile, promptInjectPath(home));
  return { restored: backupFile, file: promptInjectPath(home) };
}
