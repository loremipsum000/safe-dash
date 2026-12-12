import type { MarketEvent, Position } from "./types.ts";
export function mergeLending(
  captured: MarketEvent[],
  additional: MarketEvent[],
  end: number,
  from = end - 90 * 86400 + 1,
) {
  const rows = new Map<string, MarketEvent>();
  for (const e of [...captured, ...additional]) {
    if (e.timestamp >= from && e.timestamp <= end) rows.set(e.transaction + ":" + e.logIndex, e);
  }
  return [...rows.values()].sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
}

export function reading(p: Position, timestamp: number) {
  return {
    timestamp,
    debt: Number(p.debt) / 1e53,
    health: p.healthFactor === null ? null : Number(p.healthFactor) / 1e18,
  };
}
