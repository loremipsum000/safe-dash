import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { numberToHex } from "viem";
import { whaleReport } from "../lib/whale-store.ts";
import {
  optimismClient,
  verifySafes,
  accountBatch,
  SPOKE,
  signatures,
  decodeSpokeLog,
  type WireLog,
} from "../lib/chain.ts";
import { readCapture } from "../lib/store.ts";
import { detectTransactions } from "../lib/notifications.ts";
import { openMonitor } from "../lib/monitor.ts";
import type { DailyPositions, Position } from "../lib/types.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const client = optimismClient();
const once = process.argv.includes("--once");
const maxBlocks = Number(process.env.MONITOR_BATCH_BLOCKS ?? 1500);
if (!Number.isSafeInteger(maxBlocks) || maxBlocks < 1 || maxBlocks > 10000)
  throw new Error("Invalid MONITOR_BATCH_BLOCKS");
const now = () => Math.floor(Date.now() / 1000);
const dayBlocks = 43200;
async function scan() {
  const capture = readCapture();
  const report = whaleReport();
  const accounts = (report?.rows ?? capture.positions).map((p) => p.address);
  const base = report?.head.last ?? capture.block;
  const owners = new Set<string>(accounts);
  const store = openMonitor(capture, undefined, report);
  try {
    if ((await client.getChainId()) !== 10) throw new Error("Unexpected network");
    const final = await client.getBlock({ blockTag: "finalized" });
    let cursor = store.read();
    if (BigInt(cursor.block) > final.number) throw new Error("RPC behind cursor");
    const anchor = await client.getBlock({ blockNumber: BigInt(cursor.block) });
    if (anchor.hash !== cursor.hash) throw new Error("Finalized block mismatch");
    if (cursor.block === Number(final.number)) store.save(cursor, { ...cursor, checked: now() }, [], []);
    while (cursor.block < Number(final.number)) {
      const until = Math.min(cursor.block + maxBlocks, Number(final.number));
      const [end, logs] = await Promise.all([
        client.getBlock({ blockNumber: BigInt(until) }),
        client.request({
          method: "eth_getLogs",
          params: [
            {
              address: SPOKE,
              topics: [Object.values(signatures)],
              fromBlock: numberToHex(cursor.block + 1),
              toBlock: numberToHex(until),
            },
          ],
        }) as Promise<WireLog[]>,
      ]);
      // OP's two-second block cadence lets us recover log times even without blockTimestamp.
      const timestamp = Number(end.timestamp);
      if (timestamp !== cursor.timestamp + 2 * (until - cursor.block))
        throw new Error("Unexpected block time");
      const events = logs
        .filter((l) => !l.removed)
        .map((l) => {
          const block = Number(l.blockNumber);
          if (block <= cursor.block || block > until) throw new Error("Log outside requested interval");
          return decodeSpokeLog(l, timestamp - 2 * (until - block));
        });
      const days: DailyPositions[] = [];
      const nextDay = base + (Math.floor((cursor.block - base) / dayBlocks) + 1) * dayBlocks;
      if (nextDay <= until) {
        const day = await client.getBlock({ blockNumber: BigInt(nextDay) });
        if (Number(day.timestamp) !== capture.timestamp + 2 * (nextDay - capture.block))
          throw new Error("Invalid sample time");
        const positions: Position[] = [];
        for (let i = 0; i < accounts.length; i += 40) {
          const batch = await accountBatch(client, accounts.slice(i, i + 40), day.number);
          for (const row of batch) {
            if (!row) throw new Error("Account unavailable");
            positions.push(row);
          }
        }
        days.push({ timestamp: Number(day.timestamp), block: nextDay, blockHash: day.hash, positions });
      }
      const next = { block: until, hash: end.hash, timestamp, checked: now() };
      const matches = detectTransactions(events, report?.reserves ?? capture.reserves);
      const unknown = [...new Set(matches.map((e) => e.safe).filter((a) => !owners.has(a)))];
      if (unknown.length) {
        const flags = await verifySafes(client, unknown, end.number);
        flags.forEach((ok, i) => {
          if (ok === null) throw Error("Factory verification unavailable");
          if (ok) owners.add(unknown[i]);
        });
      }
      const rows = matches.filter((e) => owners.has(e.safe));
      store.save(cursor, next, rows, days);
      cursor = next;
      console.log("Through block", until, "·", events.length, "Spoke logs ·", rows.length, "matches");
    }
  } finally {
    store.close();
  }
}
do {
  try {
    await scan();
  } catch (e) {
    console.error(
      "Monitor scan paused. Last committed block retained.",
      e instanceof Error ? e.message.split("\n")[0].slice(0, 100) : "",
    );
    if (once) process.exitCode = 1;
  }
  if (!once) await delay(60000);
} while (!once);
