// Build a local, indexed ledger without changing the published market until the entire range is ready.
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { cachePath, groupsFor, type Manifest, type CompactAction } from "../lib/discovery.ts";
import { DEPLOYMENT_BLOCK, marketReserves, optimismClient } from "../lib/chain.ts";
import { receiptAmounts } from "../lib/domain.ts";
import { activityKinds } from "../lib/types.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const follow = process.argv.includes("--follow");
const read = (file: string): Manifest => JSON.parse(readFileSync(join(cachePath, file), "utf8"));
const m = read(follow ? "pending-history.json" : "history.json");
const groups = groupsFor(m);
const client = optimismClient();
if (m.first !== DEPLOYMENT_BLOCK || (await client.getChainId()) !== 10)
  throw Error("Incorrect history origin");
const [end, reserves] = await Promise.all([
  client.getBlock({ blockNumber: BigInt(m.last) }),
  marketReserves(client, BigInt(m.last)),
]);
if (end.hash !== m.hash || Number(end.timestamp) !== m.time) throw Error("Invalid history head");
const amountKey = receiptAmounts(reserves);
const precision = Math.max(...reserves.map((r) => r.decimals));
const db = new DatabaseSync(join(cachePath, "market.sqlite"));
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=10000;
PRAGMA cache_size=-98304;
PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, safe TEXT NOT NULL, tx BLOB, kind INTEGER, reserve INTEGER, amount TEXT, units TEXT, extra TEXT);
CREATE TABLE IF NOT EXISTS parts(low INTEGER,high INTEGER,logs INTEGER,PRIMARY KEY(low, high));
CREATE TABLE IF NOT EXISTS indexed(block INTEGER PRIMARY KEY,hash TEXT,body TEXT);
CREATE TABLE IF NOT EXISTS config(precision INTEGER);
`);
if (!db.prepare("SELECT 1 FROM config").get()) db.prepare("INSERT INTO config VALUES (?)").run(precision);
if (db.prepare("SELECT precision FROM config").get()?.precision !== precision)
  throw Error("Reserve precision changed. Rebuild market.sqlite.");
const done = db.prepare("SELECT logs FROM parts WHERE low=? AND high=?");
const mark = db.prepare("INSERT INTO parts VALUES(?,?,?)");
const insert = db.prepare("INSERT OR IGNORE INTO events VALUES (?,?,?,?,?,?,?,?)");
const count = db.prepare("SELECT count(*) AS n FROM events WHERE seq >= ? AND seq < ?");
let total = 0;
try {
  for (const [i, { ranges }] of groups.entries()) {
    for (const { a, b, file } of ranges) {
      const prev = done.get(a, b);
      if (prev) {
        total += Number(prev.logs);
        continue;
      }
      if (follow) for (let wait = 0; !existsSync(file) && wait < 240; wait++) await pause(1500);
      const rows = JSON.parse(gunzipSync(readFileSync(file)).toString()) as CompactAction[];
      const seen = new Set<number>();
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const [safe, block, index, tx, kind, id, amount, collateral, liquidation] of rows) {
          // OP log indices are block-local. The bound preserves exact integer ordering.
          const seq = block * 1000000 + index;
          const units = amountKey(id, amount);
          if (
            !Number.isSafeInteger(seq) ||
            index < 0 ||
            index >= 1000000 ||
            block < a ||
            block > b ||
            seen.has(seq) ||
            !units ||
            !activityKinds[kind] ||
            !/^0x[0-9a-f]{40}$/.test(safe) ||
            !/^0x[0-9a-f]{64}$/.test(tx)
          )
            throw Error("Invalid event in " + file);
          seen.add(seq);
          // Compact lexicographic sort key, retaining every significant digit.
          const digits = units.replace(/^0+/, "") || "0";
          const key = String(digits.length).padStart(3, "0") + digits;
          insert.run(
            seq,
            safe,
            Buffer.from(tx.slice(2), "hex"),
            kind,
            id,
            amount,
            key,
            collateral ? JSON.stringify({ collateral, liquidation }) : null,
          );
        }
        if (count.get(a * 1000000, (b + 1) * 1000000)?.n !== rows.length)
          throw Error("Inconsistent overlapping scan");
        mark.run(a, b, rows.length);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      total += rows.length;
    }
    if (i % 5 === 0) console.log(i + 1, groups.length, total, "indexed");
  }
  if (follow) {
    for (let i = 0; i < 60; i++) {
      if (existsSync(join(cachePath, "history.json")) && read("history.json").hash === m.hash) break;
      await pause(1000);
    }
    if (read("history.json").hash !== m.hash) throw Error("Scan not complete");
  }
  if (count.get(m.first * 1000000, (m.last + 1) * 1000000)?.n !== total)
    throw Error("Receipt count mismatch");
  console.log("Indexing", total, "receipts");
  db.exec(`
    CREATE INDEX IF NOT EXISTS owner_events ON events(safe,seq);
    CREATE INDEX IF NOT EXISTS kind_events ON events(kind,seq);
    CREATE INDEX IF NOT EXISTS amount_events ON events(units,seq DESC);
    CREATE INDEX IF NOT EXISTS kind_amount ON events(kind,units,seq DESC);
    CREATE INDEX IF NOT EXISTS reserve_amount ON events(reserve,units,kind);
  `);
  const { ranges, ...head } = m;
  db.prepare("INSERT OR REPLACE INTO indexed VALUES (?,?,?)").run(
    m.last,
    m.hash,
    JSON.stringify({ head, reserves, total }),
  );
  console.log("Indexed", total, "Spoke logs", m.first, m.last);
} finally {
  db.close();
}
