import { numberToHex } from "viem";
import { alertMessages } from "./alert-messages.ts";
import { type AlertRule } from "./alert-rules.ts";
import { type openAlerts, rewindDepth } from "./alerts-store.ts";
import { accountBatch, decodeSpokeLog, signatures, SPOKE, type Client, type WireLog } from "./chain.ts";
import { DEBT_DECIMALS, EXPLORER, formatHealth, formatUsd } from "./domain.ts";
import { readCapture } from "./store.ts";
import type { Address, MarketEvent, Reserve } from "./types.ts";

const CONFIRMATIONS = 6n;
const MAX_LOG_RANGE = 10n;
const CATCH_UP_BLOCKS = 100n;
const LOG_RULES = ["liquidation", "supply", "borrow", "withdraw", "repay"] as const;
const checkpoint = (block: { number: bigint; hash: Address }) => ({
  block: Number(block.number),
  hash: block.hash,
});
type AlertStore = ReturnType<typeof openAlerts>;
type WatchedLog = (typeof LOG_RULES)[number];
function isWatchedLog(rule: AlertRule): rule is WatchedLog {
  return LOG_RULES.some((kind) => kind === rule);
}

async function collectEvents(
  client: Client,
  watched: Map<Address, Set<WatchedLog>>,
  from: bigint,
  to: bigint,
  reserves: Map<number, Reserve>,
) {
  const addresses = [...watched.keys()];
  const kinds = [...new Set([...watched.values()].flatMap((rules) => [...rules]))];
  const timestamps = new Map<number, number>();
  const events: MarketEvent[] = [];
  for (let start = from; start <= to; start += MAX_LOG_RANGE) {
    const end = start + MAX_LOG_RANGE - 1n < to ? start + MAX_LOG_RANGE - 1n : to;
    for (let index = 0; index < addresses.length; index += 60) {
      const users = addresses
        .slice(index, index + 60)
        .map((address) => ("0x" + address.slice(2).padStart(64, "0")) as Address);
      const logs = (await client.request({
        method: "eth_getLogs",
        params: [
          {
            address: SPOKE,
            topics: [kinds.map((kind) => signatures[kind]), null, null, users],
            fromBlock: numberToHex(start),
            toBlock: numberToHex(end),
          },
        ],
      })) as WireLog[];
      for (const log of logs) {
        if (log.removed) continue;
        const owner = ("0x" + log.topics[3]?.slice(-40).toLowerCase()) as Address;
        const selected = watched.get(owner);
        const kind = kinds.find((kind) => signatures[kind] === log.topics[0]);
        if (!kind || !selected?.has(kind)) continue;
        const block = Number(log.blockNumber);
        if (BigInt(block) < start || BigInt(block) > end) throw new Error("Unexpected event range");
        let timestamp = timestamps.get(block);
        if (timestamp === undefined) {
          timestamp = Number((await client.getBlock({ blockNumber: BigInt(block) })).timestamp);
          timestamps.set(block, timestamp);
        }
        events.push(decodeSpokeLog(log, timestamp));
      }
    }
  }
  return alertMessages(events, reserves);
}

async function pollAlerts(client: Client, db: AlertStore) {
  const latest = await client.getBlock({ blockTag: "latest" });
  const confirmed = latest.number - CONFIRMATIONS;
  let prior = db.status().checkpoint;
  if (confirmed < 0n || (prior && BigInt(prior.block) > confirmed)) {
    throw new Error("RPC is behind the alert checkpoint");
  }
  if (prior === null) {
    const head = await client.getBlock({ blockNumber: confirmed });
    prior = checkpoint(head);
    db.advance(prior, []);
  } else {
    const recorded = await client.getBlock({ blockNumber: BigInt(prior.block) });
    if (recorded.hash !== prior.hash) {
      const rewindTo = BigInt(Math.max(0, prior.block - rewindDepth));
      const anchor = await client.getBlock({ blockNumber: rewindTo });
      const base = checkpoint(anchor);
      db.rewind(prior, { ...base, timestamp: Number(anchor.timestamp) });
      prior = base;
    }
  }
  const from = BigInt(prior.block) + 1n;
  const to = confirmed < from + CATCH_UP_BLOCKS - 1n ? confirmed : from + CATCH_UP_BLOCKS - 1n;
  const watches = db.watches();
  const logWatches = new Map<Address, Set<WatchedLog>>();
  const healthWatches = new Set<Address>();
  for (const watch of watches) {
    if (isWatchedLog(watch.rule)) {
      const rules = logWatches.get(watch.safe) ?? new Set<WatchedLog>();
      rules.add(watch.rule);
      logWatches.set(watch.safe, rules);
    } else {
      healthWatches.add(watch.safe);
    }
  }

  if (from <= to) {
    const block = await client.getBlock({ blockNumber: to });
    const reserves = new Map(readCapture().reserves.map((reserve) => [reserve.id, reserve]));
    const messages = await collectEvents(client, logWatches, from, to, reserves);
    const checked = await client.getBlock({ blockNumber: to });
    if (checked.hash !== block.hash) throw new Error("Block changed during scan");
    db.advance(checkpoint(block), messages);
  }
  if (healthWatches.size) {
    const head = await client.getBlock({ blockNumber: to });
    if (head.hash !== db.status().checkpoint?.hash) throw new Error("Block changed before reading health");
    const addresses = [...healthWatches];
    for (let i = 0; i < addresses.length; i += 40) {
      const reads = await accountBatch(client, addresses.slice(i, i + 40), to);
      for (const position of reads) {
        if (!position) continue;
        const body = `Safe ${position.address}\nHF ${formatHealth(position.healthFactor)}\nDebt ${formatUsd(position.debt, DEBT_DECIMALS, 2)}\n${EXPLORER}/block/${head.number}`;
        db.observeHealth(
          position.address,
          Number(head.number),
          position.healthFactor,
          Number(head.timestamp),
          body,
        );
      }
    }
    const checked = await client.getBlock({ blockNumber: to });
    if (checked.hash !== head.hash) throw new Error("Block changed during health check");
  }
}

// A failed scan can leave orphaned alerts in the queue. Wait until the stored
// checkpoint has been checked against the chain before claiming any of them.
export async function alertCycle(client: Client, db: AlertStore, deliver: () => Promise<string | null>) {
  try {
    await pollAlerts(client, db);
  } catch {
    return "Optimism reads failed. The worker will retry.";
  }
  return deliver();
}
