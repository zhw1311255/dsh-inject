import { renderPayload, EXEC_BOOST_TEXT } from "../lib/exec-payload.js";
import { BOOST_TEXT } from "../lib/boost.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const approxTokens = (bytes) => Math.round(bytes / 3.75);
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "payload");

const dev = renderPayload("dev", dir);
const full = renderPayload("full", dir);
const boost = Buffer.byteLength(BOOST_TEXT, "utf8");
const execBoost = Buffer.byteLength(EXEC_BOOST_TEXT, "utf8");
const capSrc = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "lib", "capability-protocol.js"), "utf8");
const capMatch = capSrc.match(/OFFICIAL_PROTOCOL\s*=\s*`([\s\S]*?)`;/);
const cap = capMatch ? Buffer.byteLength(capMatch[1], "utf8") : 0;

const rows = [
  ["dsh-exec payload (dev)", dev.bytes],
  ["dsh-exec payload (full)", full.bytes],
  ["dsh-exec-boost", execBoost],
  ["purge boost", boost],
  ["capability protocol", cap],
];
for (const [name, bytes] of rows) {
  console.log(`${name.padEnd(26)} ${String(bytes).padStart(6)} B  ≈ ${String(approxTokens(bytes)).padStart(5)} tokens`);
}
const added = dev.bytes + execBoost + boost + cap;
console.log("-".repeat(58));
console.log(`合并包合计注入（dev）  ${String(added).padStart(6)} B  ≈ ${approxTokens(added)} tokens`);
