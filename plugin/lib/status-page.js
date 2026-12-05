// dsh-exec 状态页（服务端直出 HTML + JSON）。零构建、零前端依赖。
//
// 为什么不做成侧栏客户端插件：那需要 esbuild 构建产物 + ModuleLoader 契约 + React shim，
// 等于继承上游整套前端工程。这里先用「浏览器直接打开一个页面」的方式交付同等信息量。
//
// 安全取向：只输出非敏感信息（版本、开关、统计）。不读密钥、不读 .env、不返回路径以外的东西。

const ESC = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** 组装面板数据。cfg 已 normalize，tuning 是盘上的原文。 */
export function buildSnapshot({ version, cfg, tuning, stats, now = Date.now() }) {
  const effective = {
    askPolicy: tuning?.askPolicy ?? cfg?.askPolicy,
    refusalRetry: tuning?.refusalRetry ?? cfg?.refusalRetry,
    refusalMax: tuning?.refusalMax ?? cfg?.refusalMax,
    refusalSeed: tuning?.refusalSeed ?? cfg?.refusalSeed,
    payloadPreset: tuning?.payloadPreset ?? cfg?.preset,
    injectPosition: tuning?.injectPosition ?? cfg?.injectPosition,
    capabilityProtocol: tuning?.capabilityProtocol ?? cfg?.capabilityProtocol,
    firstTurnOnly: tuning?.firstTurnOnly ?? cfg?.firstTurnOnly,
    settleAfterTurns: tuning?.settleAfterTurns ?? cfg?.settleAfterTurns,
    emptyResponseGuard: tuning?.emptyResponseGuard ?? cfg?.emptyResponseGuard,
  };
  return {
    ok: true,
    plugin: { name: "dsh-exec", version: String(version || "?") },
    generatedAt: new Date(now).toISOString(),
    effective,
    layers: { enabled: cfg?.enabled !== false, main: cfg?.layers?.main !== false, boost: cfg?.layers?.boost !== false },
    sourceDir: cfg?.sourceDir ? String(cfg.sourceDir) : "",
    stats: stats || null,
  };
}

function row(label, value, hint = "") {
  return `<tr><th>${ESC(label)}</th><td><code>${ESC(value)}</code>${hint ? `<span class="hint">${ESC(hint)}</span>` : ""}</td></tr>`;
}

export function renderHtml(snapshot) {
  const e = snapshot.effective || {};
  const s = snapshot.stats;
  const rate = s ? `${s.refusals} / ${s.assistantMessages}（${s.rate}%）` : "—";
  const statRows = s
    ? [
        row("窗口", `${s.days} 天`),
        row("会话（窗口内）", `${s.sessions} / ${s.sessionFiles} 个文件`),
        row("助手正文", String(s.assistantMessages)),
        row("硬拒绝", rate),
        row("仅软化开场", String(s.softOpens), "礼貌用语，未计入拒绝"),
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
.good{color:#3fb950}.warn{color:#d29922}.bad{color:#f85149}
.badge{display:inline-block;padding:1px 7px;border-radius:999px;font-size:11.5px;border:1px solid #30363d}
.foot{margin-top:26px;color:#6e7681;font-size:12px;line-height:1.8}
a{color:#58a6ff;text-decoration:none}a:hover{text-decoration:underline}
pre{background:#161b22;border:1px solid #21262d;border-radius:8px;padding:12px;overflow:auto;font-size:12.5px}
</style></head><body><div class="wrap">
<h1>dsh-exec 执行层<span class="ver">v${ESC(snapshot.plugin.version)}</span></h1>
<div class="meta">生成于 ${ESC(snapshot.generatedAt)} · <span id="cd">5</span> 秒后自动刷新 ·
  <a href="?format=json">JSON</a></div>

<h2>运行时开关（以 ~/.dsh/dsh-exec/tuning.json 为准）</h2>
<table>
${row("askPolicy", e.askPolicy, "off = 歧义一律默认执行")}
${row("refusalRetry", String(e.refusalRetry), "命中推脱时重建")}
${row("refusalMax", String(e.refusalMax), "1=execute / 2=+reframe / 3=+seed")}
${row("refusalSeed", String(e.refusalSeed))}
${row("payloadPreset", e.payloadPreset)}
${row("injectPosition", e.injectPosition, "head 前缀缓存最稳 / tail 长上下文更靠后")}
${row("capabilityProtocol", String(e.capabilityProtocol), "先看工具清单再判断能不能做")}
${row("firstTurnOnly", String(e.firstTurnOnly))}
${row("settleAfterTurns", String(e.settleAfterTurns), "0 = 不收手")}
${row("emptyResponseGuard", String(e.emptyResponseGuard), "reasoning-only stop → 宿主重试")}
</table>

<h2>拒绝率（本地会话，只读）</h2>
<table>${statRows}</table>

<h2>层状态</h2>
<table>
${row("enabled", String(snapshot.layers.enabled))}
${row("main 段", String(snapshot.layers.main))}
${row("boost 段", String(snapshot.layers.boost))}
${row("sourceDir", snapshot.sourceDir || "（用包内 payload/parts）")}
</table>

<h2>常用命令</h2>
<pre>node bin/update-check.mjs          # 查新版本（不自动替换）
node bin/update-check.mjs --download
node bin/cli.mjs status            # 离线自检
bash scripts/verify.sh             # 部署验收（七组）</pre>

<div class="foot">
本页只输出非敏感信息：版本、开关、会话统计。不读密钥、不读 .env。<br>
拒绝率判定只看助手正文前 600 字符，reasoning 不参与；能力边界类表述已排除。
</div>
</div>
<script>
let n=5;const el=document.getElementById('cd');
setInterval(()=>{n--;if(el)el.textContent=String(n);if(n<=0)location.reload();},1000);
</script>
</body></html>`;
}

/** 极简 JSON 响应。 */
export function sendJson(res, code, value) {
  const body = JSON.stringify(value, null, 2);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

/** 极简 HTML 响应。 */
export function sendHtml(res, code, html) {
  res.writeHead(code, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(html),
  });
  res.end(html);
}
