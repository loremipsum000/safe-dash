import { createPublicClient, http } from "viem";
import { optimism } from "viem/chains";
import { DatabaseSync } from "node:sqlite";
import { gzipSync, gunzipSync } from "node:zlib";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { accountBatch, verifySafes, marketReserves } from "../lib/chain.ts";
import {
  cachePath,
  indexFile,
  groupsFor,
  receiptsFor,
  type Manifest,
  type CompactAction,
} from "../lib/discovery.ts";
import { activityTotals, type WhaleReport, type Whale } from "../lib/whales.ts";
import {
  detectTransactions,
  detectPositions,
  largeBalance,
  levels,
  type Notice,
} from "../lib/notifications.ts";
import { readCapture } from "../lib/store.ts";
import { activityKinds, type Address, type Position } from "../lib/types.ts";
import { usdValue } from "../lib/domain.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const m = JSON.parse(readFileSync(join(cachePath, "complete.json"), "utf8")) as Manifest;
const days = (m.last - m.first + 1) / 43200;
if (!Number.isInteger(days) || days < 1 || days > 90) throw Error("Invalid report period");
const first = m.first;
const groups = groupsFor(m);
const keys = groups.map((g) => g.key);
const db = new DatabaseSync(indexFile, { readOnly: true });
const has = db.prepare("SELECT logs FROM ready WHERE slice=?");
if (!keys.every((k) => has.get(k))) throw Error("Run index-scan before publishing");
const client = createPublicClient({
  chain: optimism,
  batch: { multicall: { batchSize: 32768 } },
  transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
    timeout: 30000,
    retryCount: 0,
  }),
});
if ((await client.getChainId()) !== 10) throw Error("Expected OP Mainnet");
const [head, tail, reserves] = await Promise.all([
  client.getBlock({ blockNumber: BigInt(m.last) }),
  client.getBlock({ blockNumber: BigInt(first) }),
  marketReserves(client, BigInt(m.last)),
]);
if (
  head.hash !== m.hash ||
  tail.hash !== m.firstHash ||
  Number(head.timestamp) !== m.time ||
  head.timestamp - tail.timestamp !== BigInt(2 * (m.last - first))
)
  throw Error("Anchor mismatch");
const assets = new Map(reserves.map((r) => [r.id, r]));
const sums = new Map<Address, bigint[]>();
const candidates = new Set<Address>(readCapture().positions.map((p) => p.address));
const floor = BigInt(levels[0]) * 10n ** 26n;
let total = 0;
for (const { ranges } of groups)
  for (const { file } of ranges) {
    const rows = JSON.parse(gunzipSync(readFileSync(file)).toString()) as CompactAction[];
    for (const [a, , , , k, id, amount] of rows) {
      total++;
      const reserve = assets.get(id);
      const usd = reserve ? usdValue(amount, reserve) : null;
      if (usd === null) throw Error("Unpriced reserve " + id);
      let v = sums.get(a);
      if (!v) {
        v = [0n, 0n, 0n, 0n, 0n];
        sums.set(a, v);
      }
      v[k] += usd;
      if (v[k] >= floor || activityKinds[k] === "liquidation") candidates.add(a);
    }
  }
console.log(total, "logs", sums.size, "active", candidates.size, "candidates");
const cache = new DatabaseSync(join(cachePath, "readings.sqlite"));
cache.exec(
  "PRAGMA busy_timeout=5000;PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS readings(block INTEGER,safe TEXT,body TEXT,PRIMARY KEY(block,safe)) WITHOUT ROWID;",
);
const select = cache.prepare("SELECT body FROM readings WHERE block=?");
const insert = cache.prepare("INSERT OR IGNORE INTO readings VALUES(?,?,?)");
const load = (block: number) =>
  new Map(
    select.all(block).map((r) => {
      const p = JSON.parse(String(r.body)) as Position;
      return [p.address, p];
    }),
  );
let reads = 0,
  next = 0;
const batchSize = 360;
async function rpc<T>(
  addresses: Address[],
  call: (a: Address[]) => Promise<(T | null)[]>,
  attempt = 0,
): Promise<T[]> {
  const start = Math.max(Date.now(), next);
  next = start + 720;
  await pause(start - Date.now());
  reads++;
  const result = await call(addresses).catch(() => []);
  if (result.length === addresses.length && result.every((v) => v !== null)) return result as T[];
  if (attempt < 2) {
    await pause(3000 * (attempt + 1));
    return rpc(addresses, call, attempt + 1);
  }
  if (addresses.length === 1) throw Error("No reading for " + addresses[0]);
  const half = Math.floor(addresses.length / 2);
  return [...(await rpc(addresses.slice(0, half), call)), ...(await rpc(addresses.slice(half), call))];
}
async function batches<T>(
  addresses: Address[],
  call: (a: Address[]) => Promise<(T | null)[]>,
  accept: (rows: T[], a: Address[]) => void,
) {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (cursor < addresses.length) {
        const part = addresses.slice(cursor, cursor + batchSize);
        cursor += batchSize;
        accept(await rpc(part, call), part);
      }
    }),
  );
}
const verified: Address[] = [];
await batches(
  [...candidates],
  (a) => verifySafes(client, a, head.number),
  (flags, part) =>
    flags.forEach((ok, i) => {
      if (ok) verified.push(part[i]);
    }),
);
verified.sort();
console.log(verified.length, "verified");
async function positions(block: number, accounts: Address[]) {
  const known = load(block);
  const needed = accounts.filter((a) => !known.has(a));
  await batches(
    needed,
    (a) => accountBatch(client, a, BigInt(block)),
    (rows) => {
      cache.exec("BEGIN");
      try {
        for (const p of rows) {
          if (!p || p.address === undefined) throw Error("Missing account");
          insert.run(block, p.address, JSON.stringify(p));
          known.set(p.address, p);
        }
        cache.exec("COMMIT");
      } catch (e) {
        cache.exec("ROLLBACK");
        throw e;
      }
    },
  );
  return accounts.map((a) => known.get(a)!);
}
const latest = await positions(m.last, verified);
const selected = latest.filter(
  (p) =>
    BigInt(p.collateral) >= BigInt(largeBalance) * 10n ** 26n ||
    BigInt(p.debt) >= BigInt(largeBalance) * 10n ** 53n ||
    sums
      .get(p.address)
      ?.slice(0, 4)
      .some((v) => v >= BigInt(largeBalance) * 10n ** 26n),
);
const accounts = selected.map((p) => p.address);
console.log(accounts.length, "large accounts");
const notices: Notice[] = [];
const rows: Whale[] = [];
const bySafe = new Map(selected.map((p) => [p.address, p]));
for (const address of verified) {
  const events = receiptsFor(db, m, keys, address);
  notices.push(...detectTransactions(events, reserves));
  const position = bySafe.get(address);
  if (position) {
    const flows = Object.fromEntries(
      [...new Set([1, 7, 30, days])]
        .filter((d) => d <= days)
        .map((d) => [d, activityTotals(events, reserves, m.time, d)]),
    );
    rows.push({ address, position, series: [], flows });
  }
}
db.close();
console.log(notices.length, "large actions and liquidations");
const history: { block: number; timestamp: number; positions: Position[] }[] = [];
// The opening balance is the state immediately before the first event block.
for (let i = 0; i <= days; i++) {
  const block = m.last - i * 43200;
  const timestamp = m.time - i * 86400;
  const values = i === 0 ? selected : await positions(block, accounts);
  history.push({ block, timestamp, positions: values });
  if (i % 5 === 0) console.log(i, "days", reads, "multicalls");
}
cache.close();
history.reverse();
for (const day of history)
  day.positions.forEach((p, i) => {
    if (p.address !== rows[i].address) throw Error("Misaligned account");
    rows[i].series.push([
      Number(p.collateral) / 1e26,
      Number(p.debt) / 1e53,
      p.healthFactor === null ? null : Number(p.healthFactor) / 1e18,
    ]);
  });
notices.push(...detectPositions(history));
const report: WhaleReport = {
  head: { first, last: m.last, hash: m.hash, firstHash: tail.hash, time: m.time },
  days,
  active: sums.size,
  screened: candidates.size,
  verified: verified.length,
  total,
  rows,
  notices,
  reserves,
};
const file = "data/whales.json.gz";
writeFileSync(file + ".tmp", gzipSync(JSON.stringify(report)));
renameSync(file + ".tmp", file);
console.log("Published", file, rows.length, "Safes", notices.length, "events", reads, "multicalls");
