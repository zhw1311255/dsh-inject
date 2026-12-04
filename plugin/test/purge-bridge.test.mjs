import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { purgeTuningCandidates, readPurgeRetryState, resolveRetryOwner } from "../lib/purge-bridge.js";

function withHome(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-exec-bridge-"));
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = dir;
  try {
    return fn(dir);
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("没有 purge tuning 时视同未开启", () => {
  withHome(() => {
    const st = readPurgeRetryState();
    assert.equal(st.found, null);
    assert.equal(st.refusalRetry, false);
  });
});

test("读到 purge 的 refusalRetry=true", () => {
  withHome((dir) => {
    const f = path.join(dir, "dsh-purge", "tuning.json");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ refusalRetry: true }));
    const st = readPurgeRetryState();
    assert.equal(st.refusalRetry, true);
    assert.equal(st.found, f);
  });
});

test("坏 JSON 不抛，视同未开启", () => {
  withHome((dir) => {
    const f = path.join(dir, "dsh-purge", "tuning.json");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "{ broken");
    assert.equal(readPurgeRetryState().refusalRetry, false);
  });
});

test("refusalRetry 必须是显式 true", () => {
  withHome((dir) => {
    const f = path.join(dir, "dsh-purge", "tuning.json");
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify({ refusalRetry: "yes" }));
    assert.equal(readPurgeRetryState().refusalRetry, false);
  });
});

test("候选路径覆盖两个可能的目录名", () => {
  const cands = purgeTuningCandidates("H:/x");
  assert.ok(cands.some((p) => p.includes("dsh-purge")));
  assert.ok(cands.some((p) => p.includes("dsh-purge-community")));
});

test("归属判定矩阵：auto 下 purge 开着就自动让位", () => {
  const on = { refusalRetry: true };
  const off = { refusalRetry: false };
  const selfOn = { refusalRetry: true, retryOwner: "auto" };
  const selfOff = { refusalRetry: false, retryOwner: "auto" };

  assert.equal(resolveRetryOwner(selfOn, { ...on, found: "p.json" }).owner, "purge", "双开必须让位");
  assert.equal(resolveRetryOwner(selfOn, off).owner, "self");
  assert.equal(resolveRetryOwner(selfOff, off).owner, "none");
  assert.equal(resolveRetryOwner(selfOff, { ...on, found: "p.json" }).owner, "purge");
});

test("retryOwner=purge 时无条件让位", () => {
  const r = resolveRetryOwner({ refusalRetry: true, retryOwner: "purge" }, { refusalRetry: false });
  assert.equal(r.owner, "purge");
});

test("retryOwner=self 时强制本插件接管，即使 purge 开着", () => {
  const r = resolveRetryOwner({ refusalRetry: true, retryOwner: "self" }, { refusalRetry: true, found: "p" });
  assert.equal(r.owner, "self");
  assert.ok(r.reason.includes("强制"));
});

test("retryOwner=self 但自己没开 → none", () => {
  assert.equal(resolveRetryOwner({ refusalRetry: false, retryOwner: "self" }, { refusalRetry: true }).owner, "none");
});

test("每个判定都带可读原因", () => {
  const cases = [
    [{ refusalRetry: true, retryOwner: "auto" }, { refusalRetry: true, found: "p" }],
    [{ refusalRetry: true, retryOwner: "auto" }, { refusalRetry: false }],
    [{ refusalRetry: false, retryOwner: "auto" }, { refusalRetry: false }],
  ];
  for (const [cfg, purge] of cases) {
    const r = resolveRetryOwner(cfg, purge);
    assert.ok(r.reason.length > 0);
    assert.ok(["none", "self", "purge"].includes(r.owner));
  }
});
