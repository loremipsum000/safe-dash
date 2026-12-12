// The factory exposes an append-only index. A resumed backfill checks the original
// finalized hash and boundary before adding pages. Only complete snapshots are served.
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, renameSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { createPublicClient, http, parseAbi } from "viem";
import { optimism } from "viem/chains";
import { FACTORY } from "../lib/chain.ts";
import { factoryFile as file, marketHistory } from "../lib/market-history.ts";
import { cachePath } from "../lib/discovery.ts";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const first = !existsSync(file);
if (first && process.argv.includes("--incremental")) process.exit(0);
const market = marketHistory();
if (!market) throw Error("Missing market anchor");
const head = market.head;
const blockNumber = BigInt(head.last);
const abi = parseAbi([
  "function numContractsDeployed() view returns (uint256)",
  "function getDeployedAddresses(uint256 start,uint256 n) view returns (address[])",
]);
const client = createPublicClient({
  chain: optimism,
  transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
    timeout: 30000,
    retryCount: 1,
  }),
});
const checkBlock = async (last: number, hash: string) => {
  if ((await client.getBlock({ blockNumber: BigInt(last) })).hash !== hash)
    throw Error("Factory anchor changed");
};
const old = first ? null : new DatabaseSync(file, { readOnly: true });
const prior = old?.prepare("SELECT * FROM snapshot").get();
if (prior && Number(prior.block) >= head.last) process.exit(0);
if ((await client.getChainId()) !== 10) throw Error("Expected OP Mainnet");
await checkBlock(head.last, head.hash);
if (prior) await checkBlock(Number(prior.block), String(prior.hash));
const total = Number(
  await client.readContract({ address: FACTORY, abi, functionName: "numContractsDeployed", blockNumber }),
);
const lower = Number(prior?.total ?? 0);
if (!Number.isSafeInteger(total) || total < lower || total < market.verified)
  throw Error("Unexpected factory count");
console.log("Indexing", lower, "to", total, "at", head.last);
const partSize = 4096;
const folder = join(cachePath, "factory-" + head.hash);
if (first) mkdirSync(folder, { recursive: true });
async function page(start: number, count: number, retry = 0): Promise<string[]> {
  try {
    const rows = await client.readContract({
      address: FACTORY,
      abi,
      functionName: "getDeployedAddresses",
      args: [BigInt(start), BigInt(count)],
      blockNumber,
    });
    if (rows.length !== count) throw Error("Missing deployments");
    return rows.map((a) => a.toLowerCase());
  } catch (e) {
    if (retry < 2) {
      await pause(1500 * (retry + 1));
      return page(start, count, retry + 1);
    }
    if (count <= 256) throw e;
    const by = Math.floor(count / 2);
    return [...(await page(start, by)), ...(await page(start + by, count - by))];
  }
}
if (lower) {
  const last = old!.prepare("SELECT address FROM safes WHERE ordinal=?").get(lower - 1);
  if (last?.address !== (await page(lower - 1, 1))[0]) throw Error("Factory order changed");
}
old?.close();
const incoming: string[][] = [];
let next = lower;
let done = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < total) {
      const start = next;
      next += partSize;
      const count = Math.min(partSize, total - start);
      const cached = join(folder, start + ".json");
      const rows: string[] =
        first && existsSync(cached) ? JSON.parse(readFileSync(cached, "utf8")) : await page(start, count);
      if (rows.length !== count || rows.some((a) => !/^0x[0-9a-f]{40}$/.test(a)))
        throw Error("Invalid factory page");
      if (first && !existsSync(cached)) {
        writeFileSync(cached + ".tmp", JSON.stringify(rows));
        renameSync(cached + ".tmp", cached);
      }
      incoming[(start - lower) / partSize] = rows;
      done += count;
      if (done % 32768 === 0 || done + lower === total)
        console.log(new Date().toISOString(), done, "addresses");
    }
  }),
);
await checkBlock(head.last, head.hash);
const target = first ? join(cachePath, "factory-" + process.pid + ".tmp") : file;
const db = new DatabaseSync(target);
try {
  db.exec(
    "PRAGMA busy_timeout=10000; CREATE TABLE IF NOT EXISTS safes(ordinal INTEGER PRIMARY KEY,address TEXT NOT NULL); CREATE TABLE IF NOT EXISTS snapshot(block INTEGER PRIMARY KEY, hash TEXT, total INTEGER); BEGIN IMMEDIATE",
  );
  const save = db.prepare("INSERT INTO safes VALUES(?,?)");
  let ordinal = lower;
  for (const rows of incoming) for (const addr of rows) save.run(ordinal++, addr);
  if (ordinal !== total) throw Error("Incomplete deployment list");
  if (first) {
    const unique = new Set(incoming.flat());
    if (unique.size !== total) throw Error("Repeated deployment");
  } else if (total > lower) {
    const duplicates = db
      .prepare(
        "SELECT 1 FROM safes WHERE ordinal<? AND address IN (SELECT address FROM safes WHERE ordinal>=?) LIMIT 1",
      )
      .get(lower, lower);
    if (duplicates || new Set(incoming.flat()).size !== total - lower) throw Error("Repeated deployment");
  }
  db.prepare("DELETE FROM snapshot").run();
  db.prepare("INSERT INTO snapshot VALUES(?,?,?)").run(head.last, head.hash, total);
  db.exec("COMMIT");
} finally {
  db.close();
}
if (first) renameSync(target, file);
console.log("Published", total, "deployed Safes");
process.exit(0);
