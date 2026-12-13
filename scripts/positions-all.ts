// A census is pinned to one complete pair of market and factory snapshots.
// Keep the manifest and completed batches so an interrupted run resumes at the same block.
import { logMessage } from "../lib/log-message.ts";
import { publishCensus } from "../lib/publish-census.ts";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { setTimeout as pause } from "node:timers/promises";
import { createPublicClient, http } from "viem";
import { optimism } from "viem/chains";
import { censusFile, readCensus } from "../lib/census.ts";
import { accountBatch, safeDetails } from "../lib/chain.ts";
import { cachePath, type Anchor } from "../lib/discovery.ts";
import { factoryFile, factorySnapshot, marketHistory, reportFile } from "../lib/market-history.ts";
import type { Address, Position, Reserve } from "../lib/types.ts";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
mkdirSync(cachePath, { recursive: true });
const previous = readCensus();
const incremental = !!previous && process.argv.includes("--incremental");
const manifest = join(cachePath, incremental ? "positions-update.json.gz" : "positions-pending.json.gz");
if (incremental && previous.head.last >= (factorySnapshot()?.block ?? 0)) process.exit(0);
type Plan = { head: Anchor; reserves: Reserve[]; total: number; active: Address[] };
function plan(): Plan {
  if (existsSync(manifest)) return JSON.parse(gunzipSync(readFileSync(manifest)).toString());
  const registry = factorySnapshot(),
    market = marketHistory();
  if (!registry || !market || registry.block !== market.head.last)
    throw Error("Wait for matching market and factory blocks");
  const db = new DatabaseSync(reportFile, { readOnly: true });
  try {
    const active = db
      .prepare("SELECT address FROM directory WHERE period='All' AND verified=1 ORDER BY address")
      .all()
      .map((row) => row.address as Address);
    if (
      active.length !== market.verified ||
      JSON.parse(String(db.prepare("SELECT body FROM report").get()?.body)).head.hash !== market.head.hash
    )
      throw Error("Market changed during snapshot");
    const value = { head: market.head, reserves: market.reserves, total: registry.total, active };
    writeFileSync(manifest + ".tmp", gzipSync(JSON.stringify(value)));
    renameSync(manifest + ".tmp", manifest);
    return value;
  } finally {
    db.close();
  }
}
const snapshot = plan();
const { head, total, active } = snapshot;
const blockNumber = BigInt(head.last);
const client = createPublicClient({
  chain: optimism,
  batch: { multicall: { batchSize: 90000 } },
  transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
    timeout: 22000,
    retryCount: 0,
  }),
});
async function confirm() {
  if ((await client.getChainId()) !== 10 || (await client.getBlock({ blockNumber })).hash !== head.hash)
    throw Error("Unexpected Optimism block");
}
await confirm();
if (incremental && previous.head.last >= head.last) {
  unlinkSync(manifest);
  process.exit(0);
}
if (
  incremental &&
  (previous.total > total ||
    previous.participants > active.length ||
    (await client.getBlock({ blockNumber: BigInt(previous.head.last) })).hash !== previous.head.hash)
)
  throw Error("Census anchor changed");
const folder = join(cachePath, (incremental ? "positions-update-" : "positions-") + head.hash);
mkdirSync(folder, { recursive: true });
const source = new DatabaseSync(factoryFile, { readOnly: true });
const all = source
  .prepare("SELECT address FROM safes WHERE ordinal<? ORDER BY ordinal")
  .all(total)
  .map((r) => r.address as Address);
source.close();
const known = new Set(active);
const dormant = all.filter((a) => !known.has(a));
if (all.length !== total || new Set(all).size !== total || dormant.length + known.size !== total)
  throw Error("Factory coverage mismatch");
type Task = { addresses: Address[]; detail: boolean; file: string };
const tasks: Task[] = [];
// Every account that has ever used this Spoke is re-read, even after it closes.
// Previously empty deployments enter that set on their first indexed lending event.
const outside = incremental ? all.slice(previous.total).filter((a) => !known.has(a)) : dormant;
if (incremental) {
  // Keep checking any positions discovered by the direct scan outside of the event index.
  const prior = new DatabaseSync(censusFile, { readOnly: true });
  try {
    for (const row of prior.prepare("SELECT id FROM positions WHERE body IS NOT NULL ORDER BY id").all()) {
      const address = all[Number(row.id)];
      if (!known.has(address)) outside.push(address);
    }
  } finally {
    prior.close();
  }
}
for (const [list, size, detail] of [
  [outside, 1250, false],
  [active, incremental ? 210 : 128, true],
] as const) {
  for (let i = 0; i < list.length; i += size)
    tasks.push({
      addresses: list.slice(i, i + size),
      detail,
      file: join(folder, (detail ? "assets" : "totals") + i + ".gz"),
    });
}
console.log(
  "Reading",
  total,
  "Safes at",
  head.last,
  "including",
  active.length,
  "lending accounts in",
  tasks.length,
  "batches",
);
let slot = 0;
async function batch(list: Address[], detail: boolean, attempt = 0): Promise<Position[]> {
  const start = Math.max(slot, Date.now());
  slot = start + 280;
  await pause(start - Date.now());
  try {
    const rows = detail
      ? await Promise.all(list.map((a) => safeDetails(client, a, blockNumber)))
      : await accountBatch(client, list, blockNumber);
    if (rows.length !== list.length || rows.some((row, i) => row?.address !== list[i]))
      throw Error("Incomplete call");
    const values = rows as Position[];
    if (!detail) {
      const extra = values.filter((p) => p.collateral !== "0" || p.debt !== "0");
      if (extra.length) {
        const full = await batch(
          extra.map((p) => p.address),
          true,
        );
        const map = new Map(full.map((p) => [p.address, p]));
        return values.map((p) => map.get(p.address) ?? p);
      }
    }
    return values;
  } catch (error) {
    if (attempt < 2) {
      await pause(1500 * (attempt + 1));
      return batch(list, detail, attempt + 1);
    }
    if (list.length === 1) {
      // eslint-disable-next-line preserve-caught-error -- Node prints uncaught causes, including private RPC URLs.
      throw Error("Could not read Safe " + list[0] + " · " + logMessage(error));
    }
    const mid = Math.floor(list.length / 2);
    console.warn("Splitting batch", list.length, logMessage(error));
    return [...(await batch(list.slice(0, mid), detail)), ...(await batch(list.slice(mid), detail))];
  }
}
let next = 0,
  done = 0,
  processed = 0;
await Promise.all(
  Array.from({ length: 3 }, async () => {
    while (next < tasks.length) {
      const { addresses, detail, file } = tasks[next++];
      if (!existsSync(file)) {
        const rows = await batch(addresses, detail);
        writeFileSync(file + ".tmp", gzipSync(JSON.stringify(rows), { level: 1 }));
        renameSync(file + ".tmp", file);
      }
      processed += addresses.length;
      if (++done % 30 === 0 || done === tasks.length)
        console.log(new Date().toISOString(), processed, "Safes", done, "/", tasks.length);
    }
  }),
);
await confirm();
const positions: Position[] = [];
for (const { file, addresses, detail } of tasks) {
  const rows: Position[] = JSON.parse(gunzipSync(readFileSync(file)).toString());
  if (
    rows.length !== addresses.length ||
    rows.some((row, i) => row.address !== addresses[i] || (detail && !row.balances))
  )
    throw Error("Invalid saved batch");
  for (const p of rows) if (p.debt !== "0" || p.collateral !== "0" || p.balances?.length) positions.push(p);
}
console.log("Read", total, "Safes with", positions.length, "open balances");

publishCensus(snapshot, positions);
unlinkSync(manifest);
rmSync(folder, { recursive: true, force: true });
console.log("Published", head.last);
process.exit(0);
