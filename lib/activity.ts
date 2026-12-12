import { liquidationFees } from "./liquidation.ts";
import { usdValue, receiptAmounts } from "./domain.ts";
import {
  activityKinds,
  type ActivityKind,
  type ActivitySlice,
  type MarketEvent,
  type Reserve,
} from "./types.ts";

const HOUR = 3600;
const DAY = 24 * HOUR;
export const activityPeriods = {
  "24h": { count: 24, interval: HOUR },
  "7D": { count: 7, interval: DAY },
  "30D": { count: 30, interval: DAY },
  "90D": { count: 90, interval: DAY },
};
export type ActivityPeriod = keyof typeof activityPeriods;
export type ActivityRange = ActivityPeriod | "All";

// Use half-open ranges in Unix seconds so the snapshot block belongs to the last bar.
export function activityWindow(timestamp: number, period: ActivityRange, origin?: number) {
  if (period === "All") {
    if (origin === undefined || origin > timestamp) throw Error("Missing market origin");
    return { from: origin, to: timestamp + 1, interval: DAY };
  }
  const { count, interval } = activityPeriods[period];
  const to = timestamp + 1;
  return { from: to - count * interval, to, interval };
}

function emptyBuckets(
  start: number,
  interval: number,
  length: number,
): (ActivitySlice & Required<Pick<ActivitySlice, "usd" | "pricedCounts">>)[] {
  return Array.from({ length }, (_, index) => ({
    start: start + index * interval,
    counts: {},
    usd: {},
    pricedCounts: {},
  }));
}

export function pricedBuckets(
  events: MarketEvent[],
  reserves: Reserve[],
  start: number,
  from: number,
  end: number,
  interval: number,
  length: number,
) {
  const bins = emptyBuckets(start, interval, length);
  const assets = new Map(reserves.map((reserve) => [reserve.id, reserve]));
  // Compare transactions at snapshot prices. A single transaction can emit several logs of one kind.
  const transactionTotals = new Map<string, { usd: bigint; safes: MarketEvent["safe"][] }>();
  for (const event of events) {
    if (event.timestamp < from || event.timestamp > end) continue;
    const bin = bins[Math.min(length - 1, Math.floor((event.timestamp - start) / interval))];
    const { kind } = event;
    bin.counts[kind] = (bin.counts[kind] ?? 0) + 1;
    if (kind === "liquidation") {
      bin.liquidatedSafes ??= [];
      if (!bin.liquidatedSafes.includes(event.safe)) bin.liquidatedSafes.push(event.safe);
      const fees = liquidationFees(event, assets);
      if (fees) {
        bin.fees = {
          count: (bin.fees?.count ?? 0) + 1,
          gross: (BigInt(bin.fees?.gross ?? 0) + fees.gross).toString(),
          revenue: (BigInt(bin.fees?.revenue ?? 0) + fees.revenue).toString(),
        };
      }
    }
    const reserve = assets.get(event.reserveId);
    const volume = reserve ? usdValue(event.amount, reserve) : null;
    if (volume === null) continue;
    bin.pricedCounts[kind] = (bin.pricedCounts[kind] ?? 0) + 1;
    bin.usd[kind] = (BigInt(bin.usd[kind] ?? "0") + volume).toString();
    const key = bin.start + ":" + kind + ":" + event.transaction;
    const tx = transactionTotals.get(key) ?? { usd: 0n, safes: [] };
    if (!tx.safes.includes(event.safe)) tx.safes.push(event.safe);
    const total = (tx.usd += volume);
    transactionTotals.set(key, tx);
    const top = bin.largest?.[kind];
    if (
      !top ||
      total > BigInt(top.usd) ||
      (total === BigInt(top.usd) && event.transaction < top.transaction)
    ) {
      bin.largest ??= {};
      bin.largest[kind] = { transaction: event.transaction, usd: total.toString(), safes: tx.safes };
    }
  }
  return bins;
}

export function summarizeActivity(
  events: MarketEvent[],
  reserves: Reserve[],
  from: number,
  end: number,
  interval: number,
) {
  const start = Math.floor(from / interval) * interval;
  return pricedBuckets(
    events,
    reserves,
    start,
    from,
    end,
    interval,
    Math.floor((end - start) / interval) + 1,
  );
}

export function rollingActivity(events: MarketEvent[], reserves: Reserve[], from: number, end: number, full = false) {
  function series(period: "24h" | "90D") {
    const window = activityWindow(end, period);
    const first = full && period === "90D" ? from : Math.max(from, window.from);
    const length = Math.ceil((window.to - first) / window.interval);
    const start = window.to - length * window.interval;
    return pricedBuckets(events, reserves, start, first, end, window.interval, length);
  }
  return { hourlySlices: series("24h"), dailySlices: series("90D") };
}

export function groupActivity(
  slices: readonly ActivitySlice[],
  start: number,
  end: number,
  interval: number,
) {
  const bins = emptyBuckets(start, interval, Math.floor((end - start) / interval) + 1);
  for (const slice of slices) {
    if (slice.start < start || slice.start > end) continue;
    const bin = bins[Math.floor((slice.start - start) / interval)];
    for (const kind of activityKinds) {
      bin.counts[kind] = (bin.counts[kind] ?? 0) + (slice.counts[kind] ?? 0);
      bin.pricedCounts[kind] = (bin.pricedCounts[kind] ?? 0) + (slice.pricedCounts?.[kind] ?? 0);
      bin.usd[kind] = (BigInt(bin.usd[kind] ?? "0") + BigInt(slice.usd?.[kind] ?? "0")).toString();
    }
  }
  return bins;
}

export function priceReceiptSample(
  slices: ActivitySlice[],
  receipts: MarketEvent[],
  reserves: Reserve[],
  end: number,
  interval: number,
): ActivitySlice[] {
  if (!slices.length || slices.every((slice) => slice.usd !== undefined)) return slices;
  const start = slices[0].start;
  const length = Math.floor((slices[slices.length - 1].start - start) / interval) + 1;
  const sample = pricedBuckets(receipts, reserves, start, start, end, interval, length);
  const byStart = new Map(sample.map((bin) => [bin.start, bin]));
  return slices.map((slice) => {
    if (slice.usd !== undefined) return slice;
    const bin = byStart.get(slice.start);
    return { ...slice, usd: bin?.usd ?? {}, pricedCounts: bin?.pricedCounts ?? {} };
  });
}

// Keep unknown amounts distinct from empty or zero-value actions.
export function tooltipActions(slice: ActivitySlice, kinds: readonly ActivityKind[]) {
  return kinds.filter(
    (type) =>
      BigInt(slice.usd?.[type] ?? 0) > 0n || (slice.counts[type] ?? 0) > (slice.pricedCounts?.[type] ?? 0),
  );
}

export function sumActivity(slices: ActivitySlice[], kinds: readonly ActivityKind[] = activityKinds) {
  let events = 0;
  let priced = 0;
  let usd = 0n;
  for (const slice of slices) {
    for (const kind of kinds) {
      events += slice.counts[kind] ?? 0;
      priced += slice.pricedCounts?.[kind] ?? 0;
      usd += BigInt(slice.usd?.[kind] ?? "0");
    }
  }
  return { events, priced, usd };
}

export function netDeposits(slices: ActivitySlice[]): bigint | null {
  if (!slices.length) return null;
  const supplied = sumActivity(slices, ["supply"]);
  const withdrawn = sumActivity(slices, ["withdraw"]);
  if (supplied.priced !== supplied.events || withdrawn.priced !== withdrawn.events) return null;
  return supplied.usd - withdrawn.usd;
}

export function sortByAmount(events: MarketEvent[], reserves: Reserve[], sort: "newest" | "asc" | "desc") {
  if (sort === "newest") return events;
  const amountKey = receiptAmounts(reserves);
  const direction = sort === "asc" ? 1 : -1;
  const ranked = events.map((event) => ({ event, key: amountKey(event.reserveId, event.amount) }));
  ranked.sort((a, b) => {
    if (a.key === b.key) return 0;
    if (a.key === null) return 1;
    if (b.key === null) return -1;
    return a.key > b.key ? direction : -direction;
  });

  return ranked.map((row) => row.event);
}
