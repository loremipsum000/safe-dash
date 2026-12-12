import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { loadEnvFile } from "node:process";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { createPublicClient, http } from "viem";
import { optimism } from "viem/chains";
import { verifySafes } from "../lib/chain.ts";
import { cachePath, type Manifest, type CompactAction } from "../lib/discovery.ts";
import type { Address } from "../lib/types.ts";
import { marketHistory, openLedger, reportFile } from "../lib/market-history.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const prefetch = process.argv.includes("--prefetch");
const m = JSON.parse(
  readFileSync(join(cachePath, prefetch ? "pending-history.json" : "history.json"), "utf8"),
) as Manifest;
const client = createPublicClient({
  chain: optimism,
  batch: { multicall: { batchSize: 32768 } },
  transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
    timeout: 30000,
    retryCount: 1,
  }),
});
if (
  (await client.getChainId()) !== 10 ||
  (await client.getBlock({ blockNumber: BigInt(m.last) })).hash !== m.hash
)
  throw Error("Invalid account verification block");
const incremental = process.argv.includes("--incremental");
const db = new DatabaseSync(join(cachePath, incremental ? "latest-membership.sqlite" : "membership.sqlite"));
db.exec(
  "CREATE TABLE IF NOT EXISTS verified(hash TEXT,address TEXT,valid INTEGER, PRIMARY KEY(hash,address)) WITHOUT ROWID",
);
if (incremental) db.prepare("DELETE FROM verified WHERE hash<>?").run(m.hash);
const known = new Set(
  db
    .prepare("SELECT address FROM verified WHERE hash=?")
    .all(m.hash)
    .map((r) => String(r.address)),
);
const addresses = new Set<Address>();
if (prefetch) {
  for (const { file } of m.ranges) {
    if (!existsSync(file)) continue;
    const rows = JSON.parse(gunzipSync(readFileSync(file)).toString()) as CompactAction[];
    for (const [a] of rows) addresses.add(a);
  }
} else {
  const ledger = new DatabaseSync(join(cachePath, "market.sqlite"), { readOnly: true });
  if (!ledger.prepare("SELECT 1 FROM indexed WHERE hash=?").get(m.hash))
    throw Error("Run index-history first");
  const previous = incremental ? marketHistory() : null;
  const anchor = previous && previous.head.last <= m.last ? openLedger(previous.head) : null;
  let first = m.first;
  if (previous && anchor) {
    anchor.close();
    first = previous.head.last + 1;
    // Recheck newly active addresses. Unchanged accounts retain the last verified flag.
    db.prepare("ATTACH DATABASE ? AS published").run(reportFile);
    db.prepare(
      "INSERT OR IGNORE INTO verified SELECT ?,address,verified FROM published.directory WHERE period='All'",
    ).run(m.hash);
    db.exec("DETACH DATABASE published");
  }
  for (const row of ledger
    .prepare("SELECT DISTINCT safe FROM events NOT INDEXED WHERE seq >= ? AND seq < ?")
    .all(first * 1e6, (m.last + 1) * 1e6))
    addresses.add(String(row.safe) as Address);
  ledger.close();
}
const needed = [...addresses].filter((a) => incremental || !known.has(a)).sort();
console.log(addresses.size, "addresses", needed.length, "to check");
const save = db.prepare("INSERT OR REPLACE INTO verified VALUES(?,?,?)");
let next = 0,
  completed = 0,
  cursor = 0;
async function check(batch: Address[], retry = 0): Promise<void> {
  const start = Math.max(Date.now(), next);
  next = start + 780;
  await pause(start - Date.now());
  const flags = await verifySafes(client, batch, BigInt(m.last)).catch(() => []);
  if (flags.length !== batch.length || flags.some((v) => v === null)) {
    if (retry < 2) {
      await pause(3000 * (retry + 1));
      return check(batch, retry + 1);
    }
    if (batch.length <= 10) throw Error("Could not verify every address. Retry to resume.");
    const mid = Math.floor(batch.length / 2);
    await check(batch.slice(0, mid));
    return check(batch.slice(mid));
  }
  db.exec("BEGIN");
  flags.forEach((value, i) => save.run(m.hash, batch[i], Number(value)));
  db.exec("COMMIT");
  completed += batch.length;
  if (completed % 7200 === 0 || completed === needed.length) console.log(completed, "checked");
}
await Promise.all(
  Array.from({ length: 2 }, async () => {
    while (cursor < needed.length) {
      const part = needed.slice(cursor, cursor + 720);
      cursor += 720;
      await check(part);
    }
  }),
);
console.log(db.prepare("SELECT valid,count(*) AS n FROM verified WHERE hash=? GROUP BY valid").all(m.hash));
db.close();
