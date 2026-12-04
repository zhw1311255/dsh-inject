// 会话级预算追踪。形状照搬 purge 1.7.26 的 createTracker：
// 长开进程没有 session/removed 事件，只能用 Map 插入顺序做 FIFO 兜底。
const SESSION_CAP = 200;
const SESSION_EVICT = 50;

export function createTracker() {
  const bySession = new Map();

  function slot(sessionId) {
    const id = String(sessionId || "");
    if (!id) return null;
    let cur = bySession.get(id);
    if (!cur) {
      if (bySession.size >= SESSION_CAP) {
        let i = 0;
        for (const k of bySession.keys()) {
          if (i >= SESSION_EVICT) break;
          bySession.delete(k);
          i += 1;
        }
      }
      cur = { retry: 0, continue: 0, lastContinueSeq: 0, lastRetryKey: "", failStreak: 0 };
      bySession.set(id, cur);
    }
    return cur;
  }

  return {
    /** 同一 key 只消耗一次预算，避免同一个错误被反复重试。 */
    takeRetry(sessionId, key, max) {
      const cur = slot(sessionId);
      if (!cur || max <= 0) return false;
      if (key && cur.lastRetryKey === key) return false;
      if (cur.retry >= max) return false;
      cur.retry += 1;
      cur.lastRetryKey = key || "";
      return true;
    },
    takeContinue(sessionId, seq, max, maxFailStreak = 3) {
      const cur = slot(sessionId);
      if (!cur || max <= 0) return false;
      if (seq && cur.lastContinueSeq === seq) return false;
      if (cur.continue >= max) return false;
      if ((cur.failStreak || 0) >= maxFailStreak) return false;
      cur.continue += 1;
      cur.lastContinueSeq = seq || 0;
      return true;
    },
    /** 续跑失败要退预算，否则一次网络抖动就吃掉全部额度。 */
    refundContinue(sessionId, seq) {
      const cur = slot(sessionId);
      if (!cur || cur.continue <= 0) return;
      cur.continue -= 1;
      cur.failStreak = (cur.failStreak || 0) + 1;
      if (seq) {
        cur.failedSeqs = cur.failedSeqs || new Set();
        if (cur.failedSeqs.size >= 256) {
          const oldest = cur.failedSeqs.values().next().value;
          if (oldest !== undefined) cur.failedSeqs.delete(oldest);
        }
        cur.failedSeqs.add(seq);
      }
    },
    reset(sessionId) {
      const id = String(sessionId || "");
      if (id) bySession.delete(id);
    },
    /** 正常完成后清账，让下一轮重新有预算。 */
    resetIfCompleted(sessionId, reason) {
      if (reason?.kind === "completed" || reason?.kind === "blocked") {
        const cur = bySession.get(String(sessionId || ""));
        if (cur) {
          cur.failStreak = 0;
          cur.failedSeqs = undefined;
        }
        this.reset(sessionId);
      }
    },
    peek(sessionId) {
      const cur = bySession.get(String(sessionId || ""));
      return cur ? { ...cur, failedSeqs: undefined } : null;
    },
    size() {
      return bySession.size;
    },
  };
}
