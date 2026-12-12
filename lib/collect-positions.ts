import { createPublicClient, http } from "viem";
import { optimism } from "viem/chains";
import { accountBatch, marketReserves, safeDetails, verifySafes, type Client } from "./chain.ts";
import { rankPositions } from "./domain.ts";
import { portfolio } from "./portfolio.ts";
import { portfolioSeries } from "./position-history.ts";
import type { Address, Capture, Position, Reserve } from "./types.ts";

type Point = ReturnType<typeof portfolio> & { timestamp: number };
export type PositionSnapshot = {
  block: number;
  blockHash: Address;
  timestamp: number;
  positions: Position[];
  reserves: Reserve[];
  history: Point[];
  hourly: Point[];
};

// Use stable interior observation times so that a five-minute update doesn't
// require rereading 90 days of history. Each comparison starts at its exact cutoff.
export function comparisonTimes(origin: number, end: number, length: number, hourly: boolean) {
  const step = hourly ? 3600 : 86400;
  const aligned = origin + Math.round((end - origin) / step) * step;
  return Array.from({ length }, (_, i) => {
    const back = length - i;
    const exact = hourly ? back === 24 : back === 7 || back === 30 || back === 90;
    return (exact ? end : aligned) - back * step;
  });
}

function positionClient() {
  return createPublicClient({
    chain: optimism,
    batch: { multicall: { batchSize: 32768 } },
    transport: http(process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io", {
      timeout: 12000,
      retryCount: 1,
      fetchOptions: { cache: "no-store" },
    }),
  });
}

async function totalsAt(client: Client, addresses: Address[], blockNumber: bigint, timestamp: number) {
  const anchor = await client.getBlock({ blockNumber });
  if (Number(anchor.timestamp) !== timestamp) throw Error("Historical time mismatch");
  const positions: Position[] = [];
  for (let i = 0; i < addresses.length; i += 200) {
    const part = addresses.slice(i, i + 200);
    const reads = await accountBatch(client, part, blockNumber);
    if (reads.length !== part.length) throw Error("Incomplete historical batch");
    for (const row of reads) {
      if (!row) throw Error("Missing historical balance");
      positions.push(row);
    }
  }
  return { timestamp, ...portfolio(positions) };
}

export async function collectPositions(
  base: Capture,
  prior: PositionSnapshot | null,
  client: Client = positionClient(),
): Promise<PositionSnapshot> {
  const addresses = [...base.positions.map((p) => p.address), ...base.missingPositions];
  if (!addresses.length || new Set(addresses).size !== addresses.length) throw Error("Invalid portfolio");
  const [chain, head] = await Promise.all([client.getChainId(), client.getBlock({ blockTag: "latest" })]);
  const block = Number(head.number);
  const timestamp = Number(head.timestamp);
  const age = Date.now() / 1000 - timestamp;
  if (
    chain !== 10 ||
    block <= (prior ?? base).block ||
    age > 120 ||
    age < -30 ||
    timestamp !== base.timestamp + 2 * (block - base.block)
  )
    throw Error("Unexpected or stale OP Mainnet block");

  const reserves = await marketReserves(client, head.number);
  const prices = new Map(reserves.map((r) => [r.id, r.price]));
  const positions: Position[] = [];
  for (let i = 0; i < addresses.length; i += 200) {
    const part = addresses.slice(i, i + 200);
    const verified = await verifySafes(client, part, head.number);
    if (verified.length !== part.length || !verified.every(Boolean)) throw Error("Unverified Safe");
    for (let j = 0; j < part.length; j += 40) {
      // viem batches concurrent Lens reads into one multicall at the pinned block.
      const rows = await Promise.all(part.slice(j, j + 40).map((a) => safeDetails(client, a, head.number)));
      for (const row of rows) {
        if (!row.balances || row.balances.some((b) => BigInt(prices.get(b.reserveId) ?? "0") <= 0n))
          throw Error("Incomplete asset exposure");
        positions.push(row);
      }
    }
  }

  const latest = { timestamp, ...portfolio(positions) };
  const dailyBase = portfolioSeries(base);
  const hourlyBase = portfolioSeries(base, true);
  const known = new Map(
    [...dailyBase, ...hourlyBase, ...(prior?.history ?? []), ...(prior?.hourly ?? [])].map((point) => [
      point.timestamp,
      point,
    ]),
  );
  async function series(len: number, hourly: boolean) {
    const times = comparisonTimes(base.timestamp, timestamp, len - 1, hourly);
    for (const t of times) {
      if (known.has(t)) continue;
      const number = head.number - BigInt((timestamp - t) / 2);
      known.set(t, await totalsAt(client, addresses, number, t));
    }
    return [...times.map((t) => known.get(t)!), latest];
  }
  // An incomplete reference cohort can't be compared with the recovered one.
  const history = base.missingPositions.length ? [latest] : await series(dailyBase.length, false);
  const hourly = base.missingPositions.length ? [latest] : await series(hourlyBase.length, true);
  const confirmed = await client.getBlock({ blockNumber: head.number });
  if (confirmed.hash !== head.hash || confirmed.timestamp !== head.timestamp)
    throw Error("OP block changed during refresh");
  return {
    block,
    blockHash: head.hash,
    timestamp,
    positions: rankPositions(positions),
    reserves,
    history,
    hourly,
  };
}
