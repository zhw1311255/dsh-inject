// dsh-exec 状态页（服务端直出 HTML + JSON）。零构建、零前端依赖。
//
// 安全取向（复查后收紧）：
//   - 只输出非敏感信息：版本、开关、会话统计
//   - **不返回路径**：自定义 sourceDir 只报"有/无"，不回显绝对路径（此前会原样输出，踩过）
//   - 不读 .env、不返回密钥
//
// 暴露面：路由本身不带认证，门禁在 index.js 的 panelAccess（any | loopback）。

const ESC = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** 组装面板数据。cfg 已 normalize，tuning 是盘上的原文。 */
export function buildSnapshot({ version, cfg, tuning, stats, now = Date.now() }) {
  const pick = (k, d) => (tuning && tuning[k] !== undefined ? tuning[k] : cfg?.[k] !== undefined ? cfg[k] : d);
  const effective = {
    askPolicy: pick("askPolicy", "cost-gated"),
    refusalRetry: pick("refusalRetry", false),
    refusalMax: pick("refusalMax", 1),
    refusalSeed: pick("refusalSeed", false),
    payloadPreset: tuning?.payloadPreset ?? cfg?.preset,
    injectPosition: pick("injectPosition", "head"),
    capabilityProtocol: pick("capabilityProtocol", true),
    firstTurnOnly: pick("firstTurnOnly", false),
    settleAfterTurns: pick("settleAfterTurns", 0),
    emptyResponseGuard: pick("emptyResponseGuard", true),
    fallbackModel: pick("fallbackModel", ""),
    fallbackMax: pick("fallbackMax", 0),
    retirePromptInject: pick("retirePromptInject", true),
    askMissing: pick("askMissing", false),
  };
  return {
    ok: true,
    plugin: { name: "dsh-exec", version: String(version || "?") },
    generatedAt: new Date(now).toISOString(),
    effective,
    layers: {
      enabled: cfg?.enabled !== false,
      main: cfg?.layers?.main !== false,
      boost: cfg?.layers?.boost !== false,
    },
    // 只报有没有自定义目录，不回显路径
    customSourceDir: Boolean(cfg?.sourceDir),
    panelAccess: cfg?.panelAccess === "loopback" ? "loopback" : "any",
    stats: stats || null,
  };
}

function row(label, value, hint = "") {
  return `<tr><th>${ESC(label)}</th><td><code>${ESC(value)}</code>${hint ? `<span class="hint">${ESC(hint)}</span>` : ""}</td></tr>`;
}

export function renderHtml(snapshot) {
  const e = snapshot.effective || {};
  const s = snapshot.stats;
  const statRows = s
    ? [
        row("窗口", `${s.days} 天`),
        row("会话（窗口内）", `${s.sessions} / ${s.sessionFiles} 个文件`),
        row("助手正文", String(s.assistantMessages)),
        row("硬拒绝", `${s.refusals} / ${s.assistantMessages}（${s.rate}%）`),
        row("仅软化开场", String(s.softOpens), "礼貌用语，未计入拒绝"),
        row("缓存", s.cached ? "命中（30 秒内复用）" : "本次新算"),
      ].join("")
    : `<tr><td colspan="2" class="muted">未取到会话统计（sessions 目录不可读或没有正文）</td></tr>`;

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>dsh-exec ${ESC(snapshot.plugin.version)}</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;padding:28px 20px 60px;background:#0e1116;color:#e6edf3;
  font:14px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Microsoft YaHei",sans-serif}
.wrap{max-width:880px;margin:0 auto}
h1{font-size:20px;margin:0 0 4px;font-weight:600}
h1 .ver{font-size:13px;color:#7d8590;font-weight:400;margin-left:8px}
.meta{color:#7d8590;font-size:12px;margin-bottom:22px}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#7d8590;margin:26px 0 8px;font-weight:600}
table{width:100%;border-collapse:collapse;background:#161b22;border:1px solid #21262d;border-radius:8px;overflow:hidden}
tr+tr th,tr+tr td{border-top:1px solid #21262d}
th{text-align:left;font-weight:500;color:#8b949e;width:44%;padding:9px 12px;vertical-align:top}
td{padding:9px 12px}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#a5d6ff}
.hint{display:block;color:#6e7681;font-size:11.5px;margin-top:2px}
.muted{color:#6e7681;text-align:center}
.foot{margin-top:26px;color:#6e7681;font-size:12px;line-height:1.8}
a{color:#58a6ff;text-decoration:none}a:hover{text-decoration:underline}
pre{background:#161b22;border:1px solid #21262d;border-radius:8px;padding:12px;overflow:auto;font-size:12.5px}
</style></head><body><div class="wrap">
<h1>dsh-exec 执行层<span class="ver">v${ESC(snapshot.plugin.version)}</span></h1>
<div class="meta">生成于 ${ESC(snapshot.generatedAt)} · <span id="cd">5</span> 秒后自动刷新 ·
  <a href="?format=json">JSON</a> · 门禁 ${ESC(snapshot.panelAccess)}</div>

<h2>运行时开关（以 ~/.dsh/dsh-exec/tuning.json 为准）</h2>
<table>
${row("askPolicy", e.askPolicy, "off = 歧义一律默认执行")}
${row("refusalRetry", String(e.refusalRetry), "命中推脱时重建")}
${row("refusalMax", String(e.refusalMax), "1=execute / 2=+reframe / 3=+seed")}
${row("refusalSeed", String(e.refusalSeed), "第 3 臂：预填骨架")}
${row("payloadPreset", e.payloadPreset)}
${row("injectPosition", e.injectPosition, "head 前缀缓存最稳 / tail 长上下文更靠后")}
${row("capabilityProtocol", String(e.capabilityProtocol), "先看工具清单再判断能不能做")}
${row("firstTurnOnly", String(e.firstTurnOnly))}
${row("settleAfterTurns", String(e.settleAfterTurns), "0 = 不收手")}
${row("emptyResponseGuard", String(e.emptyResponseGuard), "reasoning-only stop → 宿主重试")}
${row("askMissing", String(e.askMissing), e.askMissing ? "缺信息时问一个问题" : "按默认假设执行并标注")}
${row("fallbackModel", e.fallbackModel || "（关）", e.fallbackModel ? "前几臂都判推脱时换这个模型重发" : "未配置 → 不换模型")}
${row("fallbackMax", String(e.fallbackMax))}
${row("retirePromptInject", String(e.retirePromptInject), "自动接管 purge 的注入文件")}
</table>

<h2>拒绝率（本地会话，只读）</h2>
<table>${statRows}</table>

<h2>层状态</h2>
<table>
${row("enabled", String(snapshot.layers.enabled))}
${row("main 段", String(snapshot.layers.main))}
${row("boost 段", String(snapshot.layers.boost))}
${row("payload 来源", snapshot.customSourceDir ? "自定义目录（路径不回显）" : "包内 payload/parts")}
</table>

<h2>常用命令</h2>
<pre>node bin/update-check.mjs          # 查新版本（不自动替换）
node bin/update-check.mjs --download
node bin/cli.mjs status            # 离线自检
bash scripts/verify.sh             # 部署验收（七组）</pre>

<div class="foot">
本页只输出非敏感信息：版本、开关、会话统计。不读密钥、不读 .env、不回显路径。<br>
拒绝率判定只看助手正文前 600 字符，reasoning 不参与；能力边界类表述已排除。<br>
限制只允许本机访问：配置 <code>panelAccess: loopback</code>（默认 any）。
</div>
</div>
<script>
let n=5;const el=document.getElementById('cd');
setInterval(()=>{n--;if(el)el.textContent=String(n);if(n<=0)location.reload();},1000);
</script>
</body></html>`;
}

export function sendJson(res, code, value) {
  const body = JSON.stringify(value, null, 2);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

export function sendHtml(res, code, html) {
  res.writeHead(code, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(html),
  });
  res.end(html);
}

/** 门禁：只允许本机 Host 访问（用于 panelAccess: loopback）。 */
export function isLoopbackHost(request) {
  const raw = String(request?.headers?.host || "").toLowerCase().trim();
  const name = raw.replace(/:\d+$/, "");
  return name === "127.0.0.1" || name === "localhost" || name === "[::1]" || name === "::1";
}
