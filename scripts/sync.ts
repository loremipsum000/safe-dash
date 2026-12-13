import { logMessage } from "../lib/log-message.ts";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { numberToHex } from "viem";
import {
  accountBatch,
  decodeSpokeLog,
  liquidationPrices,
  DEPLOYMENT_BLOCK,
  GATEWAY,
  marketReserves,
  optimismClient,
  safeDetails,
  signatures,
  SPOKE,
  verifySafes,
  type Client,
  type WireLog,
} from "../lib/chain.ts";
import { rankPositions } from "../lib/domain.ts";
import { rollingActivity, summarizeActivity } from "../lib/activity.ts";
import { openIndex, publicEvent } from "../lib/store.ts";
import {
  activityKinds,
  type ActivityKind,
  type Address,
  type DailyPositions,
  type Position,
} from "../lib/types.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const { values } = parseArgs({
  options: {
    hours: { type: "string", default: "1" },
    history: { type: "boolean" },
    "full-discovery": { type: "boolean" },
    "log-source": { type: "string", default: process.env.OPTIMISM_LOG_SOURCE || "blockscout" },
  },
});
const hours = Number(values.hours);
const source = values["log-source"];
const maxHours = 90 * 24;
const validOptions =
  Number.isInteger(hours) && hours >= 1 && hours <= maxHours && (source === "blockscout" || source === "rpc");
if (!validOptions) {
  console.error(`Use --hours 1–${maxHours} and --log-source blockscout or rpc.`);
  process.exit(1);
}

type Range = { from: number; to: number };
type Index = ReturnType<typeof openIndex>;
const CHUNK = 5_000;

async function blockscoutLogs(kind: ActivityKind, range: Range): Promise<WireLog[]> {
  const configuredUrl = process.env.OPTIMISM_LOG_URL || "https://explorer.optimism.io/api";
  const url = new URL(configuredUrl);
  for (const [key, value] of Object.entries({
    module: "logs",
    action: "getLogs",
    fromBlock: String(range.from),
    toBlock: String(range.to),
    address: SPOKE,
    topic0: signatures[kind],
  }))
    url.searchParams.set(key, value);
  if (process.env.OPTIMISM_BLOCKSCOUT_API_KEY)
    url.searchParams.set("apikey", process.env.OPTIMISM_BLOCKSCOUT_API_KEY);
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const data = (await response.json()) as {
      status?: string;
      message?: string;
      result?: WireLog[] | string | null;
    };
    if (response.status === 429 || /too many requests/i.test(data.message ?? "")) {
      if (attempt === 3)
        throw new Error("The log index is rate limited. Retry to resume, or provide an indexed endpoint.");
      const retryAfter = Number(response.headers.get("retry-after"));
      await delay(Math.min(30_000, Math.max(2 ** attempt * 1000, retryAfter * 1000 || 0)));
      continue;
    }
    if (!response.ok) throw new Error("The log index returned HTTP " + response.status + ".");
    if (Array.isArray(data.result) && data.status === "1") return data.result;
    if (
      Array.isArray(data.result) &&
      data.result.length === 0 &&
      /no (logs|records)/i.test(data.message ?? "")
    )
      return [];
    throw new Error(data.message || "The log index returned an invalid response.");
  }
  throw new Error("The log index is unavailable.");
}

async function rpcLogs(client: Client, kind: ActivityKind, range: Range): Promise<WireLog[]> {
  const logs = await client.request({
    method: "eth_getLogs",
    params: [
      {
        address: SPOKE,
        topics: [signatures[kind]],
        fromBlock: numberToHex(range.from),
        toBlock: numberToHex(range.to),
      },
    ],
  });
  return logs as WireLog[];
}

function isRangeLimit(error: unknown): boolean {
  return (
    error instanceof Error &&
    /block range|too many (logs|results)|response (size|limit)|query returned more|log response/i.test(
      error.message,
    )
  );
}

async function indexPage(
  db: Index,
  client: Client,
  kind: ActivityKind,
  range: Range,
  timestamps: Map<number, number>,
) {
  let wire: WireLog[];
  try {
    wire = await (source === "rpc" ? rpcLogs(client, kind, range) : blockscoutLogs(kind, range));
  } catch (error) {
    if (range.from === range.to || !isRangeLimit(error)) throw error;
    await split();
    return;
  }
  if (source === "blockscout" && wire.length >= 1000) {
    if (range.from === range.to)
      throw new Error("A single block reached the index result cap. Use a provider with a larger log limit.");
    await split();
    return;
  }
  const events = [];
  for (const log of wire) {
    if (log.removed) continue;
    const block = Number(log.blockNumber);
    if (block < range.from || block > range.to || log.topics[0] !== signatures[kind])
      throw new Error("The log index returned an unexpected event.");
    const reported = log.timeStamp ?? log.blockTimestamp;
    let timestamp = reported ? Number(reported) : timestamps.get(block);
    if (timestamp === undefined) {
      timestamp = Number((await client.getBlock({ blockNumber: BigInt(block) })).timestamp);
      timestamps.set(block, timestamp);
    }
    const event = decodeSpokeLog(log, timestamp);
    if (event.liquidation) {
      try {
        await liquidationPrices(client, event);
      } catch {
        console.warn("Historical prices unavailable for liquidation " + event.transaction);
      }
    }
    events.push(event);
  }
  db.commit(kind, range, events);

  async function split() {
    const middle = Math.floor((range.from + range.to) / 2);
    await indexPage(db, client, kind, { from: range.from, to: middle }, timestamps);
    await indexPage(db, client, kind, { from: middle + 1, to: range.to }, timestamps);
  }
}

async function indexRange(
  db: Index,
  client: Client,
  kind: ActivityKind,
  range: Range,
  timestamps: Map<number, number>,
) {
  for (const gap of db.gaps(kind, range)) {
    for (let from = gap.from; from <= gap.to; from += CHUNK) {
      await indexPage(db, client, kind, { from, to: Math.min(from + CHUNK - 1, gap.to) }, timestamps);
    }
  }
}

// OP Mainnet produces one block every two seconds. Verify each timestamp
// before attaching the series to a snapshot of the same Safe addresses.
async function historicalPositions(client: Client, positions: Position[], block: number, timestamp: number) {
  const history: DailyPositions[] = [];
  const addresses = positions.map((p) => p.address);
  const hoursBack = [
    ...Array.from({ length: 90 }, (_, i) => (90 - i) * 24),
    ...Array.from({ length: 23 }, (_, i) => 23 - i),
  ];
  for (const hours of hoursBack) {
    const number = block - hours * 1800;
    if (number < DEPLOYMENT_BLOCK) throw new Error("Not enough Spoke history.");
    const blockNumber = BigInt(number);
    const anchor = await client.getBlock({ blockNumber });
    if (Number(anchor.timestamp) !== timestamp - hours * 3600)
      throw new Error("Historical block time mismatch.");
    const rows: Position[] = [];
    for (let i = 0; i < addresses.length; i += 40) {
      const reads = await accountBatch(client, addresses.slice(i, i + 40), blockNumber);
      for (const row of reads) {
        if (!row) throw new Error("Incomplete historical position data at block " + number);
        rows.push(row);
      }
    }
    history.push({
      block: number,
      blockHash: anchor.hash,
      timestamp: Number(anchor.timestamp),
      positions: rows,
    });
    console.log("Read " + rows.length + " historical positions at block " + number + ".");
  }
  return { history: history.slice(0, 90), hourlyHistory: history.slice(89) };
}

async function main() {
  const client = optimismClient();
  if ((await client.getChainId()) !== 10) throw new Error("Configure an OP Mainnet RPC with chain ID 10.");
  const head = await client.getBlock({ blockTag: "finalized" });
  const to = Number(head.number);
  const timestamp = Number(head.timestamp);
  const range = { from: Math.max(DEPLOYMENT_BLOCK, to - 1800 * hours + 1), to };
  const discovery = { from: values["full-discovery"] ? DEPLOYMENT_BLOCK : range.from, to };
  const first = await client.getBlock({ blockNumber: BigInt(range.from) });
  const from = Number(first.timestamp);
  const times = new Map<number, number>([
    [range.from, from],
    [to, timestamp],
  ]);
  const db = openIndex();
  try {
    console.log(
      "Optimism block " + to + ". Indexing " + range.from + "–" + range.to + " through " + source + ".",
    );
    for (const kind of activityKinds) {
      await indexRange(db, client, kind, kind === "borrow" ? discovery : range, times);
      console.log("Indexed " + kind + " events.");
    }
    const recent = db.activity(range);
    const borrowed = db.borrowed(discovery);
    const verified = new Set(recent.filter((event) => event.caller === GATEWAY).map((event) => event.safe));
    const candidates = [...new Set([...recent.map((event) => event.safe), ...borrowed])].filter(
      (address) => !verified.has(address),
    );
    for (let i = 0; i < candidates.length; i += 75) {
      const group = candidates.slice(i, i + 75);
      const membership = await verifySafes(client, group, head.number);
      if (membership.includes(null))
        throw new Error("Some Safe membership reads failed. Retry to publish a complete snapshot.");
      membership.forEach((value, j) => {
        if (value) verified.add(group[j]);
      });
    }
    const events = recent.filter((event) => verified.has(event.safe));
    const cohort = [
      ...new Set([
        ...borrowed,
        ...events.filter((event) => event.kind !== "withdraw").map((event) => event.safe),
      ]),
    ].filter((address) => verified.has(address));
    const positions: Position[] = [];
    const missingPositions: Address[] = [];
    for (let i = 0; i < cohort.length; i += 40) {
      const group = cohort.slice(i, i + 40);
      const reads = await accountBatch(client, group, head.number);
      reads.forEach((position, j) => {
        if (position) positions.push(position);
        else missingPositions.push(group[j]);
      });
    }
    const reserves = await marketReserves(client, head.number);
    const ranked = rankPositions(positions);
    // Bound the concurrency of reserve reads. A failed Lens read leaves the verified account totals intact.
    for (let i = 0; i < ranked.length; i += 4) {
      await Promise.all(
        ranked.slice(i, i + 4).map(async (position, offset) => {
          try {
            ranked[i + offset] = await safeDetails(client, position.address, head.number);
          } catch {
            console.warn("Reserve details unavailable for " + position.address);
          }
        }),
      );
    }
    const history = values.history ? await historicalPositions(client, ranked, to, timestamp) : {};
    db.publish({
      ...history,
      mode: "indexed",
      block: to,
      blockHash: head.hash,
      timestamp,
      positions: ranked,
      missingPositions,
      reserves,
      recentReceipts: events.slice(0, 300).map(publicEvent),
      activitySafes: [...new Set(events.map((event) => event.safe))],
      shortSlices: summarizeActivity(events, reserves, Math.max(from, timestamp - 3600), timestamp, 300),
      ...rollingActivity(events, reserves, from, timestamp),
      windows: [{ from, to: timestamp, fromBlock: range.from, toBlock: range.to, kinds: [...activityKinds] }],
      discovery: { fromBlock: discovery.from, toBlock: discovery.to },
    });
    console.log(
      "Published " +
        ranked.length +
        " Safe reads and " +
        events.length +
        " verified events. Unavailable reads: " +
        missingPositions.length +
        ".",
    );
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error(logMessage(error));
  process.exitCode = 1;
});
