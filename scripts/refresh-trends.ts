import { DatabaseSync } from "node:sqlite";
import { existsSync, writeFileSync, renameSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createPublicClient, http } from "viem";
import { optimism } from "viem/chains";
import { accountBatch } from "../lib/chain.ts";
import { trendReport, trendTimes, trendFile, type Trends } from "../lib/live-trends.ts";
import { trendFlows } from "../lib/trend-flows.ts";
import { marketHistory, reportFile } from "../lib/market-history.ts";
import { whaleReport } from "../lib/whale-store.ts";
import type { Point } from "../lib/whales.ts";
import type { Position } from "../lib/types.ts";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const market = marketHistory();
const previous = trendReport();
const base = whaleReport();
if (!base || !previous || !market || market.head.last < previous.head.last) process.exit(0);
const { head } = market;
const times = trendTimes(base.head.time, head.time, base.days);
if (head.last === previous.head.last && times.every((t, i) => previous.times[i] === t)) process.exit(0);
const client = createPublicClient({
  chain: optimism,
  batch: { multicall: { batchSize: 32768 } },
  transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
    timeout: 18000,
    retryCount: 1,
  }),
});
if (
  (await client.getChainId()) !== 10 ||
  (await client.getBlock({ blockNumber: BigInt(head.last) })).hash !== head.hash
)
  throw Error("Unexpected trend block");
const addresses = base.rows.map((r) => r.address);
const series = base.rows.map(() => [] as Point[]);
let current: Position[] = [];
for (const timestamp of times) {
  const idx = previous.times.indexOf(timestamp);
  const original = base.days - (base.head.time - timestamp) / 86400;
  if (idx >= 0 || (Number.isInteger(original) && original >= 0 && original <= base.days)) {
    if (timestamp === head.time) current = previous.rows.map((r) => r.position);
    series.forEach((s, i) => s.push(idx >= 0 ? previous.rows[i].series[idx] : base.rows[i].series[original]));
    continue;
  }
  const block = BigInt(head.last - (head.time - timestamp) / 2);
  const anchor = await client.getBlock({ blockNumber: block });
  if (Number(anchor.timestamp) !== timestamp) throw Error("Trend time mismatch");
  const positions: Position[] = [];
  for (let i = 0; i < addresses.length; i += 280) {
    const part = addresses.slice(i, i + 280);
    const batch = await accountBatch(client, part, block);
    if (batch.length !== part.length) throw Error("Incomplete trend batch");
    for (const p of batch) {
      if (!p || p.address !== addresses[positions.length]) throw Error("Missing trend balance");
      series[positions.length].push([
        Number(p.collateral) / 1e26,
        Number(p.debt) / 1e53,
        p.healthFactor === null ? null : Number(p.healthFactor) / 1e18,
      ]);
      positions.push(p);
    }
  }
  current = positions;
  console.log("Read", positions.length, "Safes at", timestamp);
}
const db = new DatabaseSync(reportFile, { readOnly: true });
let flows;
try {
  if (JSON.parse(String(db.prepare("SELECT body FROM report").get()?.body)).head.hash !== head.hash)
    throw Error("Market changed during update");
  flows = trendFlows(db, market, base.days, addresses);
} finally {
  db.close();
}
const rows = addresses.map((address, i) => ({
  address,
  position: current[i],
  series: series[i],
  flows: flows[i],
}));
const report: Trends = { head, source: base.head.hash, days: base.days, times, rows };
const tmp = trendFile + "." + process.pid + ".tmp";
writeFileSync(tmp, gzipSync(JSON.stringify(report), { level: 1 }));
renameSync(tmp, trendFile);
