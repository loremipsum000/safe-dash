// Incremental OP Mainnet discovery. Persist only compact action data outside the published bundle.
import { existsSync, mkdirSync, writeFileSync, renameSync, readFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { gzipSync } from "node:zlib";
import { setTimeout as pause } from "node:timers/promises";
import { numberToHex } from "viem";
import {
  DEPLOYMENT_BLOCK,
  SPOKE,
  signatures,
  optimismClient,
  type WireLog,
  decodeSpokeLog,
} from "../lib/chain.ts";
import type { CompactAction, Manifest } from "../lib/discovery.ts";
import { activityKinds, type Address } from "../lib/types.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const c = optimismClient();
const path = "data/discovery-v1";
mkdirSync(path, { recursive: true });
const history = process.argv.includes("--history");
const incremental = history && process.argv.includes("--incremental");
const ready = path + (history ? "/history.json" : "/complete.json");
const days = history ? 90 : Number(process.env.SCAN_DAYS || 90);
const parallel = Number(process.env.SCAN_CONCURRENCY || 2);
if (
  !Number.isInteger(days) ||
  days < 1 ||
  days > 90 ||
  !Number.isInteger(parallel) ||
  parallel < 1 ||
  parallel > 6
)
  throw Error("Invalid scan limits");
if ((await c.getChainId()) !== 10) throw Error("Expected OP Mainnet");
const finalized = await c.getBlock({ blockTag: "finalized" });
// Keep the daily sample hour stable across refreshes so old readings can be reused.
const priorFile = existsSync(ready) ? ready : path + "/complete.json";
const prior = existsSync(priorFile) ? (JSON.parse(readFileSync(priorFile, "utf8")) as Manifest) : null;
const height = Number(finalized.number);
const last =
  !incremental && process.env.SCAN_END
    ? Number(process.env.SCAN_END)
    : prior && !history
      ? prior.last + Math.floor((height - prior.last) / 43200) * 43200
      : height;
if (prior && height < prior.last) throw Error("Provider behind previous scan");
if (prior && last >= prior.last) {
  const previous = await c.getBlock({ blockNumber: BigInt(prior.last) });
  if (previous.hash !== prior.hash) throw Error("Previous finalized block changed");
}
const first = history ? DEPLOYMENT_BLOCK : last - days * 43200 + 1;
if (!Number.isSafeInteger(last) || last > Number(finalized.number)) throw Error("Expected finalized block");
if (last < first || (history && prior && last < prior.last)) throw Error("Invalid history range");
const [head, tail] = await Promise.all([last, first].map((n) => c.getBlock({ blockNumber: BigInt(n) })));
if (history && tail.hash !== "0x44ca49839d4e48f319b0f7b07d91395ff848b7b7c7d24912e5b3dbeec099fc64")
  throw Error("Unexpected Spoke deployment block");
if (Number(head.timestamp - tail.timestamp) !== 2 * (last - first)) throw Error("Unexpected OP timestamps");
const stamp = (n: number) => Number(head.timestamp) - (last - n) * 2;
console.log("OP", first, last, head.hash, Number(head.timestamp));
const width = 3600;
type Item = CompactAction;
const index = new Map(activityKinds.map((k, i) => [signatures[k], i]));
function pack(l: WireLog, lo: number, hi: number): Item {
  const kind = index.get(l.topics[0]),
    block = Number(l.blockNumber);
  if (
    l.address.toLowerCase() !== SPOKE ||
    l.removed ||
    kind === undefined ||
    l.topics.length !== 4 ||
    block < lo ||
    block > hi ||
    !Number.isSafeInteger(block) ||
    l.data.length < 130 ||
    (l.blockTimestamp && Number(l.blockTimestamp) !== stamp(block))
  )
    throw Error("Malformed OP log");
  // All four ordinary actions have indexed (reserve, caller, user) and the raw amount in word two.
  const row: Item = [
    ("0x" + l.topics[3].slice(-40).toLowerCase()) as Address,
    block,
    Number(l.logIndex),
    l.transactionHash,
    kind,
    Number(l.topics[1]),
    BigInt("0x" + l.data.slice(66, 130)).toString(),
  ];
  if (activityKinds[kind] === "liquidation") {
    const e = decodeSpokeLog(l, stamp(block));
    row[5] = e.reserveId;
    row[6] = e.amount;
    row.push(e.collateral, e.liquidation);
  }
  return row;
}
let nextRead = 0;
async function scan(a: number, b: number): Promise<Item[]> {
  for (let n = 0; ; n++) {
    try {
      const start = Math.max(Date.now(), nextRead);
      nextRead = start + 650;
      await pause(start - Date.now());
      const logs = (await c.request({
        method: "eth_getLogs",
        params: [
          {
            address: SPOKE,
            topics: [Object.values(signatures)],
            fromBlock: numberToHex(a),
            toBlock: numberToHex(b),
          },
        ],
      })) as WireLog[];
      const rows = logs.map((l) => pack(l, a, b));
      const checked = new Set<number>();
      for (let i = 0; i < rows.length; i++) {
        const [safe, block, , , k, id, amount] = rows[i];
        if (checked.has(k)) continue;
        checked.add(k);
        const e = decodeSpokeLog(logs[i], stamp(block));
        if (e.safe !== safe || e.kind !== activityKinds[k] || e.reserveId !== id || e.amount !== amount)
          throw Error("Unexpected Spoke ABI");
      }
      return rows;
    } catch (e) {
      if (b > a && /too large|too many|limit exceeded/i.test(String(e))) {
        const mid = Math.floor((a + b) / 2);
        return [...(await scan(a, mid)), ...(await scan(mid + 1, b))];
      }
      if (n >= 6) throw e;
      if (/requests per second|rate limit|429/i.test(String(e))) {
        nextRead = Date.now() + 65000;
        console.log("Rate limit, cooling down");
      }
      await pause(1200 * 2 ** n);
    }
  }
}
const ranges: { a: number; b: number; file: string }[] = [];
// Reuse the last partial segment too. The next interval starts one block after it.
const previous = incremental && prior?.first === first && existsSync(ready) ? prior : null;
const resume = previous ? previous.last + 1 : first;
for (let b = last; b >= resume; ) {
  const a = Math.max(resume, Math.floor(b / width) * width);
  ranges.push({ a, b, file: path + "/" + a + "-" + b + ".gz" });
  b = a - 1;
}
const anchor = {
  last,
  first,
  hash: head.hash,
  time: Number(head.timestamp),
  firstHash: tail.hash,
  ranges: ranges.concat(previous?.ranges ?? []),
};
writeFileSync(path + "/" + (history ? "pending-history" : last) + ".json", JSON.stringify(anchor));
let next = 0,
  done = 0,
  total = 0;
await Promise.all(
  Array.from({ length: parallel }, async () => {
    while (next < ranges.length) {
      const { a, b, file } = ranges[next++];
      if (!existsSync(file)) {
        const rows = await scan(a, b);
        total += rows.length;
        const tmp = file + "." + process.pid;
        writeFileSync(tmp, gzipSync(JSON.stringify(rows), { level: 1 }));
        renameSync(tmp, file);
      }
      if (++done % 12 === 0 || done === ranges.length)
        console.log(new Date().toISOString(), done, "/", ranges.length, "ranges ·", total, "new logs");
    }
  }),
);
writeFileSync(ready + "." + process.pid, JSON.stringify(anchor));
renameSync(ready + "." + process.pid, ready);
