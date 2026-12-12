import { NEAR, WAD, usdValue, formatHealth } from "./domain.ts";
import type { Address, DailyPositions, MarketEvent, Reserve } from "./types.ts";

export const levels = [25000, 50000, 100000, 250000] as const;
export const monitorDays = 90;
export const largeBalance = 100000;
export const smallBalance = 10000;
type Source = { safe: Address; timestamp: number; block: number };
export type Movement = Source & {
  kind: "supply" | "withdraw" | "borrow" | "repay" | "liquidation";
  transaction: Address;
  usd: number | null;
  matchedLevel: number;
  assets: { reserveId: number; amount: string }[];
};
export type Observation = Source &
  (
    | { kind: "drop"; metric: "debt" | "collateral"; peak: number; value: number; peakTime: number }
    | { kind: "health"; before: string; after: string; debt: number }
  );
export type Notice = Movement | Observation;

// A single Spoke operation can emit several logs. Never combine different Safes in a batch.
export function detectTransactions(events: MarketEvent[], reserves: Reserve[]): Movement[] {
  const prices = new Map(reserves.map((r) => [r.id, r]));
  const groups = new Map<string, { source: MarketEvent; amounts: Map<number, bigint> }>();
  for (const e of events) {
    const key = [e.transaction, e.safe, e.kind].join(":");
    const group = groups.get(key) ?? { source: e, amounts: new Map<number, bigint>() };
    group.amounts.set(e.reserveId, (group.amounts.get(e.reserveId) ?? 0n) + BigInt(e.amount));
    groups.set(key, group);
  }
  const rows: Movement[] = [];
  for (const { source, amounts } of groups.values()) {
    const { transaction, kind, safe, timestamp, block } = source;
    let total = 0n,
      priced = true;
    const assets = Array.from(amounts, ([reserveId, amount]) => {
      const r = prices.get(reserveId);
      const value = r ? usdValue(String(amount), r) : null;
      if (value === null) priced = false;
      else total += value;
      return { reserveId, amount: String(amount) };
    });
    const matchedLevel = priced ? (levels.findLast((level) => total >= BigInt(level) * 10n ** 26n) ?? 0) : 0;
    if (kind !== "liquidation" && !matchedLevel) continue;
    rows.push({
      transaction,
      kind,
      safe,
      timestamp,
      block,
      assets,
      matchedLevel,
      usd: priced ? Number(total + "e-26") : null,
    });
  }
  return rows;
}

// Compare sampled account values independently from transaction flows. Re-arm only after a new high.
export function detectPositions(
  days: Pick<DailyPositions, "positions" | "block" | "timestamp">[],
): Observation[] {
  const rows: Observation[] = [];
  const peaks = new Map<string, { value: bigint; timestamp: number }>();
  const prior = new Map<Address, { hf: string | null; time: number }>();
  for (const { timestamp, block, positions } of days) {
    for (const p of positions) {
      const safe = p.address;
      const last = prior.get(safe);
      const hf = p.healthFactor;
      if (
        hf !== null &&
        last?.hf &&
        timestamp - last.time === 86400 &&
        [NEAR, WAD].some((v) => BigInt(last.hf!) >= v && BigInt(hf) < v)
      ) {
        rows.push({
          safe,
          timestamp,
          block,
          kind: "health",
          before: formatHealth(last.hf),
          after: formatHealth(hf),
          debt: Number(p.debt + "e-53"),
        });
      }
      prior.set(safe, { hf, time: timestamp });
      for (const metric of ["debt", "collateral"] as const) {
        const key = metric + safe;
        const units = metric === "debt" ? 10n ** 53n : 10n ** 26n;
        const amount = BigInt(p[metric]);
        const peak = peaks.get(key);
        if (peak && amount < BigInt(smallBalance) * units) {
          rows.push({
            safe,
            timestamp,
            block,
            kind: "drop",
            metric,
            peak: Number(peak.value + (metric === "debt" ? "e-53" : "e-26")),
            value: Number(amount + (metric === "debt" ? "e-53" : "e-26")),
            peakTime: peak.timestamp,
          });
          peaks.delete(key);
        } else if (amount >= BigInt(largeBalance) * units && (!peak || peak.value < amount))
          peaks.set(key, { value: amount, timestamp });
      }
    }
  }
  return rows;
}

// A positive minimum always applies to the USD change shown in the value column.
export function meetsMinimum(row: Notice, floor: number) {
  if (!floor) return true;
  if (row.kind === "health") return false;
  if (row.kind === "drop") return row.peak - row.value >= floor;
  return row.matchedLevel >= floor;
}
