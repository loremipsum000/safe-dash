import { indexedAccount } from "./ledger-store.ts";
import { whaleReport } from "./whale-store.ts";
import type { Anchor } from "./discovery.ts";
import { reading } from "./safe-readings.ts";
import { createPublicClient, http, numberToHex, pad } from "viem";
import { optimism } from "viem/chains";
import {
  accountBatch,
  decodeSpokeLog,
  marketReserves,
  safeDetails,
  signatures,
  SPOKE,
  verifySafes,
  type Client,
  type WireLog,
} from "./chain.ts";
import { activityKinds, type Address, type Capture, type Coverage, type MarketEvent } from "./types.ts";
import { readWalletActivity, type WalletTransaction } from "./wallet-activity.ts";

const day = 43_200; // OP Mainnet blocks since Bedrock, at two seconds per block
const rangeLimit = 10_000;
const selectors = Object.values(signatures);
type Head = { block: number; timestamp: number };

export function recentRanges(block: number, after: number) {
  const ranges = [];
  const first = Math.max(after + 1, block - day + 1);
  for (let to = block; to >= first; to -= rangeLimit) {
    ranges.push({ from: Math.max(first, to - rangeLimit + 1), to });
  }
  return ranges;
}

export function lendingLogs(logs: WireLog[], address: Address, head: Head, from: number, to: number) {
  const events: MarketEvent[] = [];
  for (const log of logs) {
    if (
      log.removed ||
      log.address.toLowerCase() !== SPOKE ||
      !selectors.includes(log.topics[0]) ||
      log.topics[3]?.toLowerCase() !== pad(address)
    )
      continue;
    const block = Number(log.blockNumber);
    if (!Number.isSafeInteger(block) || block < from || block > to || block > head.block)
      throw new Error("Invalid log range");
    const timestamp = head.timestamp - 2 * (head.block - block);
    if (log.blockTimestamp && Number(log.blockTimestamp) !== timestamp)
      throw new Error("Unexpected OP block time");
    const event = decodeSpokeLog(log, timestamp);
    if (event.safe === address) events.push(event);
  }
  return events;
}

async function recentLending(client: Client, address: Address, head: Head, after: number) {
  const ranges = recentRanges(head.block, after);
  const chunks = await Promise.allSettled(
    ranges.map(async ({ from, to }) => {
      const logs = await client.request({
        method: "eth_getLogs",
        params: [
          {
            address: SPOKE,
            topics: [selectors, null, null, pad(address)],
            fromBlock: numberToHex(from),
            toBlock: numberToHex(to),
          },
        ],
      });
      return lendingLogs(logs as WireLog[], address, head, from, to);
    }),
  );
  const events: MarketEvent[] = [];
  const windows: Coverage[] = [];
  for (const [i, chunk] of chunks.entries()) {
    if (chunk.status !== "fulfilled") continue;
    const { from, to } = ranges[i];
    windows.push({
      fromBlock: from,
      toBlock: to,
      from: head.timestamp - (head.block - from) * 2,
      to: head.timestamp - (head.block - to) * 2,
      kinds: [...activityKinds],
    });
    events.push(...chunk.value);
  }
  return { events, windows, partial: windows.length !== ranges.length };
}

// An explorer transfer alone is not a lending event. Recover older activity only
// from matching Spoke logs in successful receipts. This is sparse coverage.
async function walletReceipts(
  client: Client,
  address: Address,
  head: Head,
  transactions: WalletTransaction[],
  after: number,
  windows: Coverage[],
) {
  const candidates = transactions.filter(
    (t) =>
      !t.failed &&
      t.timestamp > after &&
      t.timestamp <= head.timestamp &&
      !windows.some((w) => t.timestamp >= w.from && t.timestamp <= w.to),
  );
  const results = await Promise.allSettled(
    candidates.map(async (t) => {
      const r = await client.getTransactionReceipt({ hash: t.hash });
      if (r.status !== "success" || r.transactionHash !== t.hash || Number(r.blockNumber) > head.block)
        return [];
      return lendingLogs(
        r.logs.map((log) => ({
          ...log,
          blockNumber: numberToHex(log.blockNumber),
          logIndex: numberToHex(log.logIndex),
        })) as WireLog[],
        address,
        head,
        Number(r.blockNumber),
        Number(r.blockNumber),
      );
    }),
  );
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

async function week(client: Client, address: Address, head: Head) {
  return Promise.all(
    Array.from({ length: 7 }, async (_, i) => {
      const timestamp = head.timestamp - (7 - i) * 86400;
      const [p] = await accountBatch(client, [address], BigInt(head.block - (7 - i) * day)).catch(() => []);
      return p ? reading(p, timestamp) : { timestamp, health: null, debt: null };
    }),
  );
}

function rpc(timeout = 10_000, signal?: AbortSignal) {
  return createPublicClient({
    chain: optimism,
    transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
      batch: { batchSize: 10 },
      timeout,
      retryCount: 0,
      fetchOptions: { cache: "no-store", signal },
    }),
  });
}

// Factory membership gates Safe-only actions. The Spoke also accepts other
// lenders, including accounts that have since withdrawn their entire balance.
export function hasLendingProfile(
  verified: boolean,
  position: Capture["positions"][number],
  indexed: boolean,
  recent: number,
) {
  return (
    verified ||
    indexed ||
    recent > 0 ||
    BigInt(position.collateral) > 0n ||
    BigInt(position.debt) > 0n ||
    !!position.balances?.some((b) => BigInt(b.supplied) > 0n || BigInt(b.debt) > 0n)
  );
}
export async function lookupSafe(
  address: Address,
  capture: Capture,
  summary = false,
  index?: Anchor,
  signal?: AbortSignal,
) {
  const client = rpc(10_000, signal);
  const [chain, latest] = await Promise.all([client.getChainId(), client.getBlock({ blockTag: "latest" })]);
  const head = { block: Number(latest.number), timestamp: Number(latest.timestamp) };
  if (
    chain !== 10 ||
    head.block < capture.block ||
    head.timestamp !== capture.timestamp + (head.block - capture.block) * 2
  )
    throw new Error("Unexpected OP Mainnet block");
  const block = latest.number;
  const stored = capture.positions.some((p) => p.address === address);
  const after = Math.max(stored ? capture.block : 0, index?.last ?? 0);
  if (head.block < after) throw Error("RPC behind index");
  const [verified, position, reserves, recent, samples] = await Promise.all([
    verifySafes(client, [address], block),
    safeDetails(client, address, block).catch(() => null),
    summary ? null : marketReserves(client, block).catch(() => null),
    summary ? null : recentLending(client, address, head, after),
    summary || stored || whaleReport()?.rows.some((r) => r.address === address)
      ? []
      : week(client, address, head),
  ]);
  const member = verified[0];
  if (typeof member !== "boolean" || !position) throw new Error("Could not read the lending position");
  if (
    !hasLendingProfile(
      member,
      position,
      !member && indexedAccount(address) !== undefined,
      recent?.events.length ?? 0,
    )
  )
    return null;
  return { ...head, verified: member, position, reserves, recent, samples };
}

export async function liveProfile(address: Address, capture: Capture, index?: Anchor, signal?: AbortSignal) {
  const [wallet, lookup] = await Promise.all([
    readWalletActivity(address, signal),
    lookupSafe(address, capture, false, index, signal).catch(() => undefined),
  ]);
  if (!lookup?.recent)
    return { wallet, status: lookup === null ? ("unknown" as const) : ("unavailable" as const) };
  const { recent, ...live } = lookup;
  const stored = capture.positions.some((p) => p.address === address);
  const after = Math.max(stored ? capture.timestamp : 0, index?.time ?? 0, live.timestamp - 90 * 86400);
  const gap =
    after < live.timestamp - 86400 ||
    recent.partial ||
    (!stored && (!index || index.last - index.first + 1 < 90 * day));
  if (gap) {
    const client = rpc(6000, signal);
    const older = await walletReceipts(client, address, live, wallet.transactions, after, recent.windows);
    for (const e of older)
      recent.windows.push({
        fromBlock: e.block,
        toBlock: e.block,
        from: e.timestamp,
        to: e.timestamp,
        kinds: [e.kind],
      });
    recent.events.push(...older);
  }
  return {
    wallet,
    status: "ok" as const,
    ...live,
    events: recent.events,
    windows: recent.windows,
    partial: gap,
    recentFailed: recent.partial,
  };
}

export type LiveProfile = Awaited<ReturnType<typeof liveProfile>>;
