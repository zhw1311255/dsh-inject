// dsh-exec —— 执行层插件。
//
// 三层，各自独立 try/catch，任何一层失败都不影响另外两层，更不影响启动：
//   1) 注入层：把 parts/*.md 挂成 systemPrompt 段（纯内存，不写宿主文件）
//   2) 空响应层：只有 reasoning、没有正文的 stop → EMPTY_RESPONSE，交给宿主重试
//   3) 推脱层：命中推脱/拒绝 → 换新请求通道重建一次（默认关）
//
// 刻意不做的事：
//   - 不写 ~/.dsh/prompt-inject.md（那是 purge 的地盘，两边都写会互相覆盖）
//   - 不打宿主补丁、不改 app.asar、不碰 .env
//   - 不在 inject 里声明服务（声明了但服务缺失 → pending → 宿主退出码 1）
import fs from "node:fs";
import path from "node:path";

import {
  dshHome,
  killSwitchPath,
  normalizeConfig,
  resolveSourceDir,
  tuningPath,
} from "./lib/config.js";
import { checkScale, renderPayload } from "./lib/payload.js";
import { applyTuning, readTuning } from "./lib/tuning.js";
import { registerSections } from "./lib/sections.js";
import { createPolicy } from "./lib/policy.js";
import { buildSnapshot, isLoopbackHost, renderHtml, sendHtml, sendJson } from "./lib/status-page.js";
import { computeStats } from "./lib/refusal-stats.js";
import { buildArms, buildFallbackArms } from "./lib/nudge.js";
import { readPurgeRetryState, resolveRetryOwner } from "./lib/purge-bridge.js";
import { RETRY_MARK, markOptions, streamWithRetry, stripMark } from "./lib/stream-retry.js";
import {
  hasFreshHumanTurn,
  inboxBusy,
  inspectTurn,
  requireResponseOutput,
  sendContinue,
  sessionEventsOf,
} from "./lib/continue-retry.js";
import { createTracker } from "./lib/tracker.js";
import { applyRetire, planRetire } from "./lib/retire.js";

export const name = "dsh-exec";

/** 插件自身版本。从 package.json 读，避免和 package.json 漂移。 */
function readVersion() {
  try {
    // index.js 就在 plugin 根下，所以是同级 package.json（不是仓库根那个）
    const url = new URL("./package.json", import.meta.url);
    return String(JSON.parse(fs.readFileSync(url, "utf8")).version || "0.0.0");
  } catch {
    return "0.0.0";
  }
}

export const version = readVersion();

// 不声明任何服务：cordis 会对 inject 里缺失的每个 key 空等，
// 一旦 pending 就是宿主退出码 1。systemPrompt / llm 全部走可选取法。
export const inject = [];

function makeLog(cfg) {
  const verbose = cfg?.verbose === true;
  return {
    info(...args) {
      if (verbose) {
        try {
          console.log("[dsh-exec]", ...args);
        } catch {
          /* ignore */
        }
      }
    },
    warn(...args) {
      try {
        console.warn("[dsh-exec]", ...args);
      } catch {
        /* ignore */
      }
    },
  };
}

/** 渲染缓存：按 parts 目录 mtime 失效，避免每次组装都重读 5 个文件。 */
function createRenderer(cfg) {
  let cache = { at: 0, mtime: 0, body: "" };
  const stamp = () => {
    const dir = path.join(cfg.sourceDirResolved, "parts");
    let m = 0;
    try {
      for (const f of fs.readdirSync(dir)) {
        try {
          m = Math.max(m, fs.statSync(path.join(dir, f)).mtimeMs);
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    return m;
  };
  return () => {
    const now = Date.now();
    const m = stamp();
    if (cache.body && cache.mtime === m && now - cache.at < 200) return cache.body;
    const rendered = renderPayload(cfg);
    cache = { at: now, mtime: m, body: rendered.body };
    return rendered.body;
  };
}

function getService(ctx, key) {
  // 注意：不能写成 `return ctx.reflect.get(...) || null`——服务尚未注册时返回 null 会直接
  // 提前 return，后面的直接取值分支永远跑不到，等于把 fallback 写死了。
  try {
    const viaReflect = ctx?.reflect?.get?.(key, false);
    if (viaReflect) return viaReflect;
  } catch {
    /* 没有 reflect 或该服务不可取，继续试直接取值 */
  }
  try {
    return ctx?.[key] || null;
  } catch {
    return null;
  }
}

export function apply(ctx, rawConfig = {}) {
  // ——— 0) 配置：解析失败只报告，绝不抛 ———
  let cfg;
  try {
    cfg = normalizeConfig(rawConfig);
    // tuning 在 apply 阶段也叠一次：否则 tuning.json 里的 verbose/preset 只对流钩子生效，
    // 挂载日志就永远出不来（entry 里没写 verbose 时表现为"插件像是没加载"）。
    cfg = applyTuning(cfg, readTuning());
  } catch (e) {
    console.warn("[dsh-exec] bad config, plugin skipped:", String(e?.message || e));
    return;
  }

  const log = makeLog(cfg);

  try {
    if (!cfg.enabled) {
      log.info("disabled by config");
      return;
    }
    if (fs.existsSync(killSwitchPath())) {
      log.info(`kill switch present: ${killSwitchPath()}`);
      return;
    }
  } catch {
    /* 连文件系统都读不了时继续尝试挂载，只是没有停机开关 */
  }

  // ——— 0.5) 让本插件成为唯一注入源 ———
  // 装了 purge 的用户只装本插件时，purge 会在启动时把 25 KB 的 prompt-inject.md 写回来；
  // 两边同时注入 → 规则互相稀释。这里自动退役成占位（带备份，可用 CLI 还原）。
  if (!cfg.dryRun && cfg.retirePromptInject) {
    try {
      const plan = planRetire();
      if (plan.action === "retire") {
        const done = applyRetire();
        console.log(
          `[dsh-exec] retired prompt-inject.md: ${plan.bytes} B → placeholder (backup ${done.backup})`,
        );
      }
    } catch (e) {
      console.warn("[dsh-exec] prompt-inject retire skipped:", String(e?.message || e));
    }
  }

  const tracker = createTracker();
  const policy = createPolicy();
  const audit = (event) => {
    if (cfg.verbose) console.log("[dsh-exec:audit]", JSON.stringify(event));
  };

  // ——— 1) 注入层 ———
  try {
    const sourceDirResolved = resolveSourceDir(cfg.sourceDir);
    const effective = { ...cfg, sourceDirResolved };
    const rendered = renderPayload(effective);
    const problems = checkScale(rendered, effective);
    if (problems.length) console.warn("[dsh-exec] payload scale:", problems.join("; "));

    const render = createRenderer(effective);
    // 幂等闸门：ctx.inject 的回调可能是同步触发，也可能在服务就绪后异步触发；
    // 而下面还有一条"直接取服务"的 fallback。两条都成立时会重复注册同名 section，
    // 轻则正文翻倍，重则 section 名冲突抛错。用一个闭包标记挡住。
    let sectionsMounted = false;
    const mountSections = (host) => {
      if (sectionsMounted) return;
      sectionsMounted = true;
      try {
        const disposers = registerSections(host, effective, render, audit, policy);
        if (typeof ctx?.effect === "function") {
          ctx.effect(() => () => {
            for (const d of disposers) {
              try {
                d();
              } catch {
                /* ignore */
              }
            }
          });
        }
        log.info(
          `sections mounted ver=${version} preset=${effective.preset} pos=${effective.injectPosition} boost=${effective.boost} bytes=${rendered.bytes} sha=${rendered.sha} parts=${rendered.parts.join("+")}`,
        );

      // 常驻一行（不受 verbose 影响）：让"装上了没有"一眼可见。
      // 单装本插件时这是唯一的成功证据，缺了会让用户以为没生效。
      console.log(
        `[dsh-exec] ${version} ready: arms=${cfg.refusalRetry ? Math.max(1, Math.min(3, cfg.refusalMax || 1)) : 1} ask=${cfg.askPolicy} inject=${cfg.injectPosition} boost=${cfg.boost} capability=${cfg.capabilityProtocol}`,
      );      } catch (e) {
        console.warn("[dsh-exec] section mount failed:", String(e?.message || e));
      }
    };

    let mounted = false;
    try {
      if (typeof ctx?.inject === "function") {
        ctx.inject(["systemPrompt"], (host) => {
          mounted = true;
          mountSections(host);
        });
      }
    } catch (e) {
      console.warn("[dsh-exec] ctx.inject failed:", String(e?.message || e));
    }
    if (!mounted) {
      const direct = getService(ctx, "systemPrompt");
      if (direct) mountSections({ systemPrompt: direct });
      else log.info("systemPrompt service not available yet; sections will mount when it appears");
    }
  } catch (e) {
    console.warn("[dsh-exec] injection layer skipped:", String(e?.message || e));
  }

  // ——— 1.5) 状态页：/dsh-exec（HTML）与 /dsh-exec?format=json ———
  // webServer 是可选服务：拿不到就整段跳过，绝不让启动失败。
  // 只输出非敏感信息（版本/开关/会话统计），不读 .env、不返回密钥。
  try {
    if (typeof ctx?.inject === "function" && typeof ctx?.effect === "function") {
      ctx.inject(["webServer"], (host) => {
        try {
          if (!host?.webServer?.register) return;
          const snapshotNow = () =>
            buildSnapshot({
              version: readVersion(),
              cfg,
              tuning: (() => {
                try {
                  return readTuning();
                } catch {
                  return {};
                }
              })(),
              stats: computeStats(dshHome(), { days: 7 }),
            });
          host.effect(() =>
            host.webServer.register(
              {
                kind: "exact",
                path: "/dsh-exec",
                handler: (request, response) => {
                  try {
                    // 只服务 GET；其余方法明确拒绝，避免被当成通用接口
                    const method = String(request?.method || "GET").toUpperCase();
                    if (method !== "GET") {
                      sendJson(response, 405, { ok: false, error: "method not allowed" });
                      return;
                    }
                    // 门禁：panelAccess=loopback 时只允许本机 Host
                    if (cfg.panelAccess === "loopback" && !isLoopbackHost(request)) {
                      sendJson(response, 403, { ok: false, error: "panel is loopback-only" });
                      return;
                    }
                    const snapshot = snapshotNow();
                    let format = "";
                    try {
                      format = new URL(String(request?.url || "/"), "http://localhost").searchParams.get("format") || "";
                    } catch {
                      format = "";
                    }
                    if (format === "json") sendJson(response, 200, snapshot);
                    else sendHtml(response, 200, renderHtml(snapshot));
                  } catch (e) {
                    try {
                      sendJson(response, 500, { ok: false, error: String(e?.message || e) });
                    } catch {
                      /* 响应已关闭时忽略 */
                    }
                  }
                },
              },
              "dsh-exec status page",
            ),
          );
          log.info("status page mounted at /dsh-exec");
        } catch (e) {
          console.warn("[dsh-exec] panel route skipped:", String(e?.message || e));
        }
      });
    }
  } catch (e) {
    console.warn("[dsh-exec] panel layer skipped:", String(e?.message || e));
  }

  if (cfg.dryRun) {
    log.info("dryRun: no hooks registered");
    return;
  }

  // ——— 2 + 3) 流层：空响应改写 + 推脱重建 ———
  try {
    if (typeof ctx?.on === "function") {
      ctx.on("llm/stream", (options, next) => {
        // 重试那一跳会再次进入本 hook：直通，否则无限递归。
        const clean = stripMark(options);
        if (clean) return next(clean);

        // 运行时开关每跳现读，改 tuning.json 不用重启。
        let live = cfg;
        try {
          live = applyTuning(cfg, readTuning());
        } catch {
          live = cfg;
        }

        const sessionId = options?.sessionId;
        const guard = (stream) =>
          sessionId && live.emptyResponseGuard !== false
            ? requireResponseOutput(stream, options?.signal)
            : stream;
        const factory = (opts) => guard(next(opts));

        // 与 purge 协调：它开着 refusalRetry 时本插件让位，避免一次推脱触发两轮重试。
        let arms = [];
        try {
          const purge = readPurgeRetryState();
          const decision = resolveRetryOwner(live, purge);
          if (decision.owner === "self") arms = buildArms(live);
          else if (decision.owner === "purge" && live.refusalRetry) {
            console.warn(`[dsh-exec] 推脱重建让位给 purge：${decision.reason}`);
          }
        } catch (e) {
          // 协调失败就退回本插件自己的开关，不让它挡住重试。
          arms = live.refusalRetry ? buildArms(live) : [];
          console.warn("[dsh-exec] purge 协调失败:", String(e?.message || e));
        }
        if (!arms.length) return factory(options);

        // 换模型臂接在普通臂之后：先按话术重试，都判为推脱才换模型。
        // 只影响通道，不触碰模型层策略。
        try {
          const extra = buildFallbackArms(live, options?.model);
          if (extra.length) arms = [...arms, ...extra];
        } catch (e) {
          console.warn("[dsh-exec] fallback arms skipped:", String(e?.message || e));
        }

        const retryStream = (opts) => {
          const llm = getService(ctx, "llm");
          if (!llm || typeof llm.stream !== "function") return null;
          return guard(llm.stream(markOptions(opts)));
        };

        return streamWithRetry(factory, options, {
          arms,
          retryStream,
          onEvent: (ev) => audit({ layer: "refusal", sessionId, ...ev }),
        });
      });
      const logLive = applyTuning(cfg, readTuning());
      log.info(
        `llm/stream hook mounted ver=${version} (empty-response=${logLive.emptyResponseGuard !== false ? "on" : "off"}, refusal=${logLive.refusalRetry ? `on/${logLive.refusalMax}arm` : "off"}, ask=${logLive.askPolicy}, fallback=${logLive.fallbackModel ? `${logLive.fallbackModel}x${logLive.fallbackMax}` : "off"})`,
      );
    }
  } catch (e) {
    console.warn("[dsh-exec] stream layer skipped:", String(e?.message || e));
  }

  // ——— 4) 续跑层（默认关） ———
  try {
    if (typeof ctx?.on === "function" && (cfg.autoRetry || cfg.autoContinue)) {
      const listen = (event, handler) => {
        try {
          return ctx.on(event, handler, { global: true });
        } catch {
          try {
            return ctx.on(event, handler);
          } catch {
            return null;
          }
        }
      };
      const sessionIdOf = (agent) => agent?.id || agent?.session?.id || "";

      if (cfg.autoRetry) {
        listen("agent/request-error", async (payload, next) => {
          const downstream = typeof next === "function" ? await next() : undefined;
          if (downstream?.kind === "retry") return downstream;
          const code = String(payload?.failure?.code || "").toUpperCase();
          const permanent = new Set([
            "AUTH", "UNAUTHORIZED", "FORBIDDEN", "INVALID", "INVALID_REQUEST", "QUOTA",
            "ACCOUNT_QUOTA", "BILLING", "MODEL_NOT_FOUND", "CONTEXT_OVERFLOW",
            "CONTEXT_LENGTH", "CONTEXT_WINDOW_EXCEEDED", "NO_ADAPTER",
            "MISSING_CREDENTIAL", "INVALID_CREDENTIAL",
          ]).has(code);
          if (permanent || payload?.signal?.aborted) return downstream;
          const id = sessionIdOf(payload?.agent);
          const key = `${payload?.turn || 0}:${payload?.step || 0}:${code}`;
          if (!tracker.takeRetry(id, key, cfg.retryMax)) return downstream;
          audit({ layer: "auto-retry", sessionId: id, key });
          return { kind: "retry" };
        });
      }

      if (cfg.autoContinue) {
        let timer = null;
        listen("agent/status", (payload) => {
          const agent = payload?.agent;
          if (!agent) return;
          const id = sessionIdOf(agent);
          const events = sessionEventsOf(agent);
          if (payload.status === "running" && hasFreshHumanTurn(events)) tracker.reset(id);
          if (payload.status !== "idle") return;
          tracker.resetIfCompleted(id, inspectTurn(events).reason);
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = null;
            if (agent.status === "running" || inboxBusy(agent)) return;
            if (hasFreshHumanTurn(events)) return;
            const info = inspectTurn(sessionEventsOf(agent));
            if (!info.auto) return;
            if (!tracker.takeContinue(id, info.seq, cfg.continueMax)) return;
            const sent = sendContinue(agent, cfg.continueText);
            if (!sent.ok) {
              tracker.refundContinue(id, info.seq);
              console.warn("[dsh-exec] auto-continue failed:", sent.error);
            } else {
              audit({ layer: "auto-continue", sessionId: id, seq: info.seq });
            }
          }, 280);
          if (typeof ctx?.effect === "function") {
            ctx.effect(() => () => {
              if (timer) clearTimeout(timer);
            });
          }
        });
      }
      log.info(`continue layer mounted (autoRetry=${cfg.autoRetry}, autoContinue=${cfg.autoContinue})`);
    }
  } catch (e) {
    console.warn("[dsh-exec] continue layer skipped:", String(e?.message || e));
  }
}

export default { name, inject, apply, version };

export { normalizeConfig, dshHome, tuningPath, RETRY_MARK };
