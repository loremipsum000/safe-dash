import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { numberToHex } from "viem";
import { alertRules, type AlertRule } from "../lib/alert-rules.ts";
import { openAlerts } from "../lib/alerts-store.ts";
import { accountBatch, decodeSpokeLog, optimismClient, signatures, SPOKE, type Client, type WireLog } from "../lib/chain.ts";
import { dateTimeLabel, DEBT_DECIMALS, EXPLORER, formatHealth, formatTokens, formatUsd } from "../lib/domain.ts";
import { readCapture } from "../lib/store.ts";
import type { Address, MarketEvent, Reserve } from "../lib/types.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const token = process.env.TELEGRAM_BOT_TOKEN;
const chat = process.env.TELEGRAM_CHAT_ID;
if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token) || !chat || !/^(-?\d+|@[A-Za-z0-9_]+)$/.test(chat) || !process.env.OPTIMISM_RPC_URL) {
  console.error("Set OPTIMISM_RPC_URL, TELEGRAM_BOT_TOKEN, and TELEGRAM_CHAT_ID in .env.local.");
  process.exit(1);
}

const CONFIRMATIONS = 6n;
const POLL_MS = 12_000;
const MAX_LOG_RANGE = 10n;
const CATCH_UP_BLOCKS = 100n;
const LOG_RULES = ["liquidation", "supply", "borrow", "withdraw", "repay"] as const;
const now = () => Math.floor(Date.now() / 1000);
const checkpoint = (block: { number: bigint; hash: Address }) => ({ block: Number(block.number), hash: block.hash });
type AlertStore = ReturnType<typeof openAlerts>;
type WatchedLog = (typeof LOG_RULES)[number];
type PendingMessage = Parameters<AlertStore["advance"]>[1][number];

function isWatchedLog(rule: AlertRule): rule is WatchedLog {
  return LOG_RULES.some(kind => kind === rule);
}

function eventMessage(event: MarketEvent & { kind: WatchedLog }, reserves: Map<number, Reserve>): PendingMessage {
  const amount = formatTokens(event.amount, reserves.get(event.reserveId), 6);
  const collateral = event.collateral
    ? "\n" + formatTokens(event.collateral.amount, reserves.get(event.collateral.reserveId), 6) + " collateral removed"
    : "";
  const action = event.kind === "liquidation" ? amount + " debt repaid" : amount;
  return {
    id: event.transaction + ":" + event.logIndex,
    safe: event.safe,
    rule: event.kind,
    observedAt: event.timestamp,
    text: `${alertRules[event.kind]} on Optimism\nSafe ${event.safe}\n${action}${collateral}\n${dateTimeLabel(event.timestamp)} UTC\n${EXPLORER}/tx/${event.transaction}#eventlog`,
  };
}

async function collectEvents(
  client: Client, watched: Map<Address, Set<WatchedLog>>, from: bigint, to: bigint, reserves: Map<number, Reserve>,
) {
  const addresses = [...watched.keys()];
  const kinds = [...new Set([...watched.values()].flatMap(rules => [...rules]))];
  const timestamps = new Map<number, number>();
  const messages: PendingMessage[] = [];
  for (let start = from; start <= to; start += MAX_LOG_RANGE) {
    const end = start + MAX_LOG_RANGE - 1n < to ? start + MAX_LOG_RANGE - 1n : to;
    for (let index = 0; index < addresses.length; index += 60) {
      const users = addresses.slice(index, index + 60).map(address => ("0x" + address.slice(2).padStart(64, "0")) as Address);
      const logs = await client.request({ method: "eth_getLogs", params: [{
        address: SPOKE, topics: [kinds.map(kind => signatures[kind]), null, null, users],
        fromBlock: numberToHex(start), toBlock: numberToHex(end),
      }] }) as WireLog[];
      for (const log of logs) {
        if (log.removed) continue;
        const owner = ("0x" + log.topics[3]?.slice(-40).toLowerCase()) as Address;
        const selected = watched.get(owner);
        const kind = kinds.find(kind => signatures[kind] === log.topics[0]);
        if (!kind || !selected?.has(kind)) continue;
        const block = Number(log.blockNumber);
        if (BigInt(block) < start || BigInt(block) > end) throw new Error("Unexpected event range");
        let timestamp = timestamps.get(block);
        if (timestamp === undefined) {
          timestamp = Number((await client.getBlock({ blockNumber: BigInt(block) })).timestamp);
          timestamps.set(block, timestamp);
        }
        messages.push(eventMessage({ ...decodeSpokeLog(log, timestamp), kind }, reserves));
      }
    }
  }
  return messages;
}

async function poll(client: Client, db: AlertStore) {
  const latest = await client.getBlock({ blockTag: "latest" });
  const confirmed = latest.number - CONFIRMATIONS;
  if (confirmed < 0n) return;
  let prior = db.status().checkpoint;
  if (prior === null) {
    const head = await client.getBlock({ blockNumber: confirmed });
    prior = checkpoint(head);
    db.advance(prior, []);
  } else if (BigInt(prior.block) <= confirmed) {
    const recorded = await client.getBlock({ blockNumber: BigInt(prior.block) });
    if (recorded.hash !== prior.hash) {
      const rewindTo = BigInt(prior.block) >= 60n ? BigInt(prior.block) - 60n : 0n;
      const base = checkpoint(await client.getBlock({ blockNumber: rewindTo }));
      db.rewind(prior, base);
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
    const reserves = new Map(readCapture().reserves.map(reserve => [reserve.id, reserve]));
    const messages = await collectEvents(client, logWatches, from, to, reserves);
    const checked = await client.getBlock({ blockNumber: to });
    if (checked.hash !== block.hash) throw new Error("Block changed during scan");
    db.advance(checkpoint(block), messages);
  }
  if (healthWatches.size && confirmed >= BigInt(prior.block)) {
    const head = await client.getBlock({ blockNumber: confirmed });
    const addresses = [...healthWatches];
    for (let i = 0; i < addresses.length; i += 40) {
      const reads = await accountBatch(client, addresses.slice(i, i + 40), confirmed);
      for (const position of reads) {
        if (!position) continue;
        const body = `Safe ${position.address}\nHF ${formatHealth(position.healthFactor)}\nDebt ${formatUsd(position.debt, DEBT_DECIMALS, 2)}\n${EXPLORER}/block/${head.number}`;
        db.observeHealth(position.address, Number(head.number), position.healthFactor, Number(head.timestamp), body);
      }
    }
  }
}

async function deliver(db: AlertStore, botToken: string, chatId: string): Promise<string | null> {
  const message = db.claim(now());
  if (!message) return null;
  let wait = Math.min(900, 2 ** Math.min(message.attempts, 9) * 10);
  try {
    const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: message.text, link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as { ok?: boolean; parameters?: { retry_after?: number } };
    if (response.ok && result.ok) {
      db.delivered(message.id, now());
      return null;
    }
    if (response.status === 429 && result.parameters?.retry_after) wait = Math.max(wait, result.parameters.retry_after);
  } catch {
    // Transport failures are retried without logging the bot URL.
  }
  db.retry(message.id, now() + wait);
  return "Telegram delivery failed. Pending alerts will retry.";
}

async function main(botToken: string, chatId: string) {
  const client = optimismClient();
  if (await client.getChainId() !== 10) {
    console.error("Configure an OP Mainnet RPC with chain ID 10.");
    process.exitCode = 1;
    return;
  }
  const db = openAlerts();
  let stopping = false;
  const stop = () => { stopping = true; };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  console.log("Watching Optimism and delivering alerts to the configured Telegram chat.");
  try {
    while (!stopping) {
      let error: string | null = null;
      try {
        await poll(client, db);
      } catch {
        error = "Optimism reads failed. The worker will retry.";
      }
      if (!stopping) {
        const deliveryError = await deliver(db, botToken, chatId);
        db.heartbeat(now(), deliveryError ?? error);
        await delay(POLL_MS);
      }
    }
  } finally {
    db.close();
  }
}

main(token, chat).catch(() => {
  console.error("The alerts worker could not start. Check the RPC and Telegram settings.");
  process.exitCode = 1;
});
