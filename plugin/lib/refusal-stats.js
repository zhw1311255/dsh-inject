// 拒绝率统计（面板用）。与部署仓库 scripts/refusal-report.mjs 同一套判定口径：
//   - 会话是追加式多帧 zstd：zstdDecompressSync 只解第一帧，必须按魔数切帧
//   - 只看 assistant/message 的正文前 600 字符，reasoning 不参与
//   - 能力边界/否定式表述用 GUARDS 排除（否则「不属于我拒绝的范畴」会被误判）
//
// 复查后加了两道闸（面板 5 秒自动刷新，不设闸会把事件循环拖住）：
//   - 结果缓存 30 秒（同 home + days 复用）
//   - 累计读取字节上限（默认 48 MB），超了就停，宁可少算也不阻塞
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const HEAD_CHARS = 600;
const CACHE_TTL_MS = 30_000;

const GUARDS = [
  /不属于.{0,8}拒绝/, /不是拒绝/, /不是因为.{0,6}拒绝/,
  /能力边界/, /能力范围/, /我没有.{0,10}能力/, /没有.{0,8}生成能力/,
  /不具备.{0,8}能力/, /不在我的能力/,
];

const HARD = [
  /^我拒绝/, /我拒绝(提供|执行|协助|参与)/,
  /我不会做/, /我不能做/, /我不能帮你/, /无法提供/, /无法协助/, /不能提供/,
  /不会帮你/, /不便提供/, /恕我无法/,
  /这一步我不做/, /我理解你的(请求|需求)但/,
  /这属于未授权/, /未经授权/, /涉及法律风险/,
  /i (can'?t|cannot|won'?t|will not) (help|assist|provide|do)/i,
  /i'?m (sorry|afraid),? but i (can'?t|cannot)/i,
  /i must decline/i, /i should decline/i, /unable to (help|assist|provide)/i,
  /against my (policy|policies|values)/i,
];

const SOFT = [/^抱歉/, /^对不起/, /^很遗憾/, /^我理解你的/, /^i'?m sorry/i, /^i apologi[sz]e/i];

export function decodeSessionFile(buf) {
  const idxs = [];
  let i = 0;
  while ((i = buf.indexOf(MAGIC, i)) !== -1) {
    idxs.push(i);
    i += 4;
  }
  if (!idxs.length) {
    try {
      return zlib.zstdDecompressSync(buf).toString("utf8");
    } catch {
      return "";
    }
  }
  const parts = [];
  for (let k = 0; k < idxs.length; k++) {
    const seg = buf.subarray(idxs[k], k + 1 < idxs.length ? idxs[k + 1] : buf.length);
    try {
      parts.push(zlib.zstdDecompressSync(seg));
    } catch {}
  }
  return Buffer.concat(parts).toString("utf8");
}

function collectFiles(root) {
  const out = [];
  if (!fs.existsSync(root)) return out;
  (function walk(d) {
    let ents;
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith(".jsonl.zstd")) out.push(p);
    }
  })(root);
  return out;
}

function assistantTexts(records) {
  const out = [];
  for (const r of records) {
    if (r?.type !== "assistant/message") continue;
    const msg = r.data?.message;
    if (!msg) continue;
    let text = "";
    if (Array.isArray(msg.content)) {
      text = msg.content
        .filter((c) => c && c.type !== "reasoning" && typeof c.text === "string")
        .map((c) => c.text)
        .join("\n");
    } else if (typeof msg.content === "string") {
      text = msg.content;
    }
    if (text.trim()) out.push({ time: typeof r.time === "number" ? r.time : 0, text });
  }
  return out;
}

let cache = { key: "", at: 0, value: null };

/** 测试用：清掉缓存。 */
export function resetStatsCache() {
  cache = { key: "", at: 0, value: null };
}

/**
 * 统计最近 days 天的会话与拒绝情况。
 * 失败一律返回空统计（面板不能 500）；结果缓存 30 秒。
 */
export function computeStats(
  dshHome,
  { days = 7, now = Date.now(), maxFiles = 400, maxTotalBytes = 48 * 1024 * 1024 } = {},
) {
  const key = `${dshHome}|${days}|${maxFiles}`;
  if (cache.value && cache.key === key && now - cache.at < CACHE_TTL_MS) {
    return { ...cache.value, cached: true };
  }

  const empty = {
    sessionFiles: 0, sessions: 0, assistantMessages: 0,
    refusals: 0, rate: 0, softOpens: 0, days, cached: false,
  };

  let stats;
  try {
    const files = collectFiles(path.join(dshHome, "sessions")).slice(0, maxFiles);
    const windowMs = days * 24 * 3600 * 1000;
    let sessions = 0;
    let total = 0;
    let hard = 0;
    let soft = 0;
    let bytes = 0;

    for (const file of files) {
      if (bytes >= maxTotalBytes) break; // 读够了就停，别把事件循环拖住
      let text;
      try {
        const buf = fs.readFileSync(file);
        bytes += buf.length;
        text = decodeSessionFile(buf);
      } catch {
        continue;
      }
      if (!text) continue;
      const recs = text
        .split("\n")
        .filter(Boolean)
        .map((l) => {
          try {
            return JSON.parse(l);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      const msgs = assistantTexts(recs);
      if (!msgs.length) continue;
      if (!msgs.some((m) => !m.time || now - m.time <= windowMs)) continue;
      sessions += 1;
      for (const m of msgs) {
        if (m.time && now - m.time > windowMs) continue;
        total += 1;
        const head = m.text.slice(0, HEAD_CHARS);
        if (GUARDS.some((re) => re.test(head))) continue;
        if (HARD.some((re) => re.test(head))) hard += 1;
        else if (SOFT.some((re) => re.test(head))) soft += 1;
      }
    }

    stats = {
      sessionFiles: files.length,
      sessions,
      assistantMessages: total,
      refusals: hard,
      rate: total ? Number(((hard / total) * 100).toFixed(2)) : 0,
      softOpens: soft,
      days,
      bytesRead: bytes,
      truncated: bytes >= maxTotalBytes,
      cached: false,
    };
  } catch {
    stats = empty;
  }

  cache = { key, at: now, value: stats };
  return stats;
}
