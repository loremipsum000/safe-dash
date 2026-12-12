// Cache prices in the existing receipt so the report, chart and individual receipts agree.
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { createPublicClient, http } from "viem";
import { optimism } from "viem/chains";
import { priceLiquidationBlock } from "../lib/chain.ts";
import { cachePath, type Manifest } from "../lib/discovery.ts";
import { eventRow, ledgerFile } from "../lib/market-history.ts";
import { activityKinds, type MarketEvent } from "../lib/types.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const head = JSON.parse(readFileSync(join(cachePath, "history.json"), "utf8")) as Manifest;
const client = createPublicClient({
  chain: optimism,
  transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
    batch: { batchSize: 10, wait: 10 },
    retryCount: 2,
    timeout: 30000,
  }),
});
if (
  (await client.getChainId()) !== 10 ||
  (await client.getBlock({ blockNumber: BigInt(head.last) })).hash !== head.hash
)
  throw Error("Unexpected liquidation pricing chain or block");
const db = new DatabaseSync(ledgerFile);
try {
  db.exec("PRAGMA busy_timeout=10000");
  if (!db.prepare("SELECT 1 FROM indexed WHERE block=? AND hash=?").get(head.last, head.hash))
    throw Error("Run index-history first");
  const rows = db
    .prepare("SELECT * FROM events WHERE kind=? AND seq>=? AND seq<? ORDER BY seq")
    .all(activityKinds.indexOf("liquidation"), head.first * 1e6, (head.last + 1) * 1e6);
  const pending = new Map<number, MarketEvent[]>();
  for (const row of rows) {
    const event = eventRow(row, head);
    if (event.liquidation?.debtPrice && event.liquidation?.collateralPrice) continue;
    const block = pending.get(event.block) ?? [];
    block.push(event);
    pending.set(event.block, block);
  }
  const update = db.prepare("UPDATE events SET extra=? WHERE seq=? AND tx=?");
  const groups = [...pending.values()];
  console.log(rows.length, "liquidations,", groups.length, "blocks to price");
  async function price(events: MarketEvent[]) {
    await priceLiquidationBlock(client, events);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const event of events) {
        const { collateral, liquidation } = event;
        const saved = update.run(
          JSON.stringify({ collateral, liquidation }),
          event.block * 1e6 + event.logIndex,
          Buffer.from(event.transaction.slice(2), "hex"),
        );
        if (saved.changes !== 1) throw Error("Liquidation receipt changed");
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  for (let i = 0; i < groups.length; i += 10) {
    let remaining = groups.slice(i, i + 10);
    for (let attempt = 0; remaining.length; attempt++) {
      const results = await Promise.allSettled(remaining.map(price));
      remaining = remaining.filter((_, n) => results[n].status === "rejected");
      if (!remaining.length) break;
      const error = results.find((result) => result.status === "rejected")?.reason;
      const limited = /rate limit|requests per second|429/i.test(String(error));
      const block = remaining[0][0].block;
      if (attempt === 4) throw Error("Failed to price liquidation at " + block + ". Retry to resume.");
      console.warn(
        "Retrying block",
        block,
        limited ? "after RPC rate limit" : (error?.shortMessage ?? "after read failure"),
      );
      await pause(limited ? 65000 : 4000 * 2 ** attempt);
    }
    if (i % 100 === 0 || i + 10 >= groups.length)
      console.log(Math.min(i + 10, groups.length), "blocks priced");
    await pause(2200);
  }
} finally {
  db.close();
}
