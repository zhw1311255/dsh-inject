// 注入节奏策略（简版 settle / apply-gate）。
//
// 上游 dsh-purge 有一整套 settle-policy / apply-gate / steering：控制注入在什么时机生效、
// 什么时候收敛、以及被改写后如何回到稳态。那套依赖 purge 自己的 host 观测面，
// 分离版没这些内部件，所以这里只做两个**可验证、可预期**的收敛开关：
//
//   firstTurnOnly     每个会话只注入一次主段（首回合），之后只留 boost
//   settleAfterTurns  主段注入 N 次之后收手（长会话省 token，boost 仍在）
//
// 计数口径：按「主段实际产出的次数」计。系统提示每次组装都会回调一次，
// 通常≈每回合一次；head+tail（both）模式下两者共用同一个计数器，所以会更快到达上限。

const SESSION_CAP = 200;
const SESSION_EVICT = 50;

export function createPolicy() {
  const bySession = new Map();

  function slot(id) {
    const key = String(id || "__anon__");
    let cur = bySession.get(key);
    if (!cur) {
      if (bySession.size >= SESSION_CAP) {
        let i = 0;
        for (const k of bySession.keys()) {
          if (i >= SESSION_EVICT) break;
          bySession.delete(k);
          i += 1;
        }
      }
      cur = { emits: 0 };
      bySession.set(key, cur);
    }
    return cur;
  }

  return {
    /** 主段是否放行；放行时计数 +1。 */
    allowMain(cfg, context) {
      const id =
        context?.sessionId ??
        context?.session?.id ??
        context?.agent?.session?.id ??
        "";
      const cur = slot(id);

      if (cfg.firstTurnOnly) {
        if (cur.emits > 0) return false;
        cur.emits += 1;
        return true;
      }

      const cap = Number(cfg.settleAfterTurns) || 0;
      if (cap > 0 && cur.emits >= cap) return false;

      cur.emits += 1;
      return true;
    },

    /** boost 段不受收敛影响（它就是收敛之后仍然保留的那一层）。 */
    allowBoost(cfg) {
      return cfg.boost !== false && cfg.layers?.boost !== false;
    },

    /** 供测试与 CLI 自检使用。 */
    emittedOf(sessionId) {
      return bySession.get(String(sessionId || "__anon__"))?.emits ?? 0;
    },
    size() {
      return bySession.size;
    },
    reset() {
      bySession.clear();
    },
  };
}

/** 让配置里的两个开关在任何输入下都是可用值（0 = 关闭）。 */
export function normalizePolicyFields(src = {}) {
  const firstTurnOnly = src.firstTurnOnly === true;
  let settleAfterTurns = Number(src.settleAfterTurns);
  if (!Number.isFinite(settleAfterTurns) || settleAfterTurns < 0) settleAfterTurns = 0;
  if (settleAfterTurns > 1000) settleAfterTurns = 1000;
  return { firstTurnOnly, settleAfterTurns: Math.floor(settleAfterTurns) };
}
