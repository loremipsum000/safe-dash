import type { DatabaseSync } from "node:sqlite";
import { bounds, eventRow } from "./ledger-store.ts";
import type { Anchor } from "./discovery.ts";
import { pricedBuckets } from "./activity.ts";
import { usdValue } from "./domain.ts";
import { activityKinds, type Address, type ActivityKind, type MarketEvent, type Reserve } from "./types.ts";

// Cache raw token amounts, never previous USD values. Each fresh report reprices
// everything at one block, including the competition for the largest transaction.
type Quantity = [kind: ActivityKind, reserve: number, amount: string, count: number];
type Chunk = { totals: Quantity[]; candidates: MarketEvent[] };

export function summarizeChunk(events: MarketEvent[]): Chunk {
  const sums = new Map<string, Quantity>();
  const groups = new Map<string, MarketEvent[]>();
  for (const e of events) {
    const key = e.kind + "-" + e.reserveId;
    const total = sums.get(key) ?? [e.kind, e.reserveId, "0", 0];
    total[2] = String(BigInt(total[2]) + BigInt(e.amount));
    total[3]++;
    sums.set(key, total);
    const group = e.kind + e.transaction;
    const rows = groups.get(group) ?? [];
    rows.push(e);
    groups.set(group, rows);
  }
  const candidates: MarketEvent[] = [];
  const best = new Map<string, { amount: bigint; events: MarketEvent[] }>();
  for (const rows of groups.values()) {
    const first = rows[0];
    // Multi-asset transactions can change rank at new prices. Liquidations also
    // carry per-event fees. Retain all of both, and one winner per other asset.
    if (first.kind === "liquidation" || rows.some((r) => r.reserveId !== first.reserveId)) {
      candidates.push(...rows);
      continue;
    }
    const key = first.kind + "-" + first.reserveId;
    const amount = rows.reduce((a, r) => a + BigInt(r.amount), 0n);
    const old = best.get(key);
    if (
      !old ||
      old.amount < amount ||
      (old.amount === amount && old.events[0].transaction > first.transaction)
    )
      best.set(key, { amount, events: rows });
  }
  for (const row of best.values()) candidates.push(...row.events);
  return { totals: [...sums.values()], candidates };
}

export function priceChunks(chunks: Chunk[], reserves: Reserve[], start: number, length: number) {
  const assets = new Map(reserves.map((r) => [r.id, r]));
  const [bin] = pricedBuckets(
    chunks.flatMap((c) => c.candidates),
    reserves,
    start,
    start,
    start + length,
    length,
    1,
  );
  bin.counts = {};
  bin.pricedCounts = {};
  bin.usd = {};
  for (const { totals } of chunks)
    for (const [kind, id, amount, count] of totals) {
      const asset = assets.get(id);
      if (!asset || asset.decimals > 18) throw Error("Unsupported market asset or precision");
      const value = usdValue(amount, asset);
      if (value === null) throw Error("Missing market price");
      bin.usd[kind] = String(BigInt(bin.usd[kind] ?? 0) + value);
      bin.pricedCounts[kind] = bin.counts[kind] = (bin.counts[kind] ?? 0) + count;
    }
  return bin;
}

// The pricing job fills in liquidation receipts after indexing. Older caches
// may contain those receipts before their block prices were written.
function completePrices(chunk: Chunk) {
  return chunk.candidates.every(
    (event) =>
      event.kind !== "liquidation" || (event.liquidation?.debtPrice && event.liquidation.collateralPrice),
  );
}

// Rolling days move every five minutes. Only their two partial hours need to
// be read from the ledger again. Transactions cannot span block boundaries.
export function chartReader(db: DatabaseSync, cache: DatabaseSync, head: Anchor, reserves: Reserve[]) {
  cache.exec("CREATE TABLE IF NOT EXISTS hours(first INTEGER PRIMARY KEY,body TEXT)");
  const saved = cache.prepare("SELECT body FROM hours WHERE first=?");
  const save = cache.prepare("INSERT OR REPLACE INTO hours VALUES(?,?)");
  const read = db.prepare("SELECT * FROM events WHERE seq >= ? AND seq < ? ORDER BY seq");
  return function slice(start: number, length: number) {
    const chunks: Chunk[] = [];
    for (let t = start; t < start + length;) {
      const end = Math.min(start + length, (Math.floor(t / 3600) + 1) * 3600);
      const [lo, hi] = bounds(head, t, end);
      const full = hi - lo === 1800e6;
      const row = full && saved.get(lo);
      let part: Chunk | undefined = row ? JSON.parse(String(row.body)) : undefined;
      if (!part || !completePrices(part)) {
        part = summarizeChunk(read.all(lo, hi).map((r) => eventRow(r, head)));
        if (full && completePrices(part)) save.run(lo, JSON.stringify(part));
      }
      chunks.push(part);
      t = end;
    }
    return priceChunks(chunks, reserves, start, length);
  };
}

export type Flow = { first: number; last: number; counts: number[]; raw: Record<number, string> };
export function moveFlows(
  db: DatabaseSync,
  head: Anchor,
  flow: Map<Address, Flow>,
  from: number,
  to: number,
  remove = false,
) {
  if (from >= to) return;
  const [lo, hi] = bounds(head, from, to);
  const read = db.prepare(
    "SELECT safe,seq,kind,reserve,amount FROM events WHERE seq>=? AND seq<? ORDER BY seq",
  );
  const affected = new Set<Address>();
  const sign = remove ? -1 : 1;
  for (let i = lo; i < hi; i += 43200e6) {
    for (const r of read.all(i, Math.min(i + 43200e6, hi))) {
      const safe = String(r.safe) as Address;
      const timestamp = head.time - (head.last - Math.floor(Number(r.seq) / 1e6)) * 2;
      const row: Flow = flow.get(safe) ?? {
        first: timestamp,
        last: timestamp,
        counts: [0, 0, 0, 0, 0],
        raw: {},
      };
      const index = Number(r.kind);
      const key = Number(r.reserve) * activityKinds.length + index;
      const amount = BigInt(row.raw[key] ?? 0) + BigInt(sign) * BigInt(String(r.amount));
      row.counts[index] += sign;
      if (amount < 0n || row.counts[index] < 0) throw Error("Missing prior flow");
      if (amount) row.raw[key] = String(amount);
      else delete row.raw[key];
      if (remove) {
        affected.add(safe);
        if (!row.counts.some(Boolean)) flow.delete(safe);
      } else {
        row.first = Math.min(row.first, timestamp);
        row.last = Math.max(row.last, timestamp);
        flow.set(safe, row);
      }
    }
  }
  if (!remove) return;
  const first = db.prepare("SELECT seq FROM events WHERE safe=? AND seq>=? AND seq<? ORDER BY seq LIMIT 1");
  for (const address of affected) {
    const row = flow.get(address);
    if (row) {
      const seq = first.get(address, hi, (head.last + 1) * 1e6)?.seq;
      if (!seq) throw Error("Missing first activity");
      row.first = head.time - (head.last - Math.floor(Number(seq) / 1e6)) * 2;
    }
  }
}
