import { NEAR, WAD, formatHealthScore, healthScore, usdValue } from "./domain.ts";
import type { Position, Reserve } from "./types.ts";

// Keep the contract boundaries exact. Only round the chart labels.
export const bands = [
  { min: 0n, color: "#f8788a" },
  { min: WAD, color: "#f3b35e" },
  { min: NEAR, color: "#e7c786" },
  { min: (WAD * 125n) / 100n, color: "#ad9dff" },
  { min: (WAD * 15n) / 10n, color: "#8783e6" },
  { min: WAD * 2n, color: "#7978cb" },
  { min: WAD * 3n, color: "#6466b3" },
].map((band, i, all) => {
  if (!i) return { ...band, label: "Below threshold", tick: "Below" };
  const low = healthScore(band.min)!;
  const next = all[i + 1];
  const high = next ? healthScore(next.min)! : 100;
  return {
    ...band,
    label: formatHealthScore(low) + "–" + (next ? formatHealthScore(high) : "100"),
    tick: Math.round(low) + "–" + Math.round(high),
  };
});

export function bandOf(position: Position) {
  if (position.healthFactor === null || !BigInt(position.debt)) return -1;
  return bands.findLastIndex((band) => BigInt(position.healthFactor!) >= band.min);
}

export function portfolio(positions: Position[]) {
  const debts = positions
    .filter((p) => BigInt(p.debt) > 0n)
    .map((p) => BigInt(p.debt))
    .sort((a, b) => (a === b ? 0 : a > b ? -1 : 1));
  const total = debts.reduce((a, b) => a + b, 0n);
  const collateral = positions.reduce((sum, p) => sum + BigInt(p.collateral), 0n);
  const largest = debts.slice(0, 10).reduce((a, b) => a + b, 0n);
  return {
    debt: Number(total + "e-53"),
    collateral: Number(collateral + "e-26"),
    ratio: collateral ? Number(total) / 1e25 / Number(collateral) : null,
    concentration: total ? (Number(largest) / Number(total)) * 100 : null,
    borrowers: debts.length,
  };
}

export type Exposure = "collateral" | "debt";
export const TOP_ASSETS = 5;

// The legend, donut hit targets and selected table filter use the same ranking.
export function exposureSlices(rows: ReturnType<typeof assetBreakdown>["rows"], total: bigint) {
  if (!total) return [];
  const parts: { label: string; value: bigint }[] = rows
    .slice(0, TOP_ASSETS)
    .map(({ reserve, value }) => ({ label: reserve.symbol, value }));
  if (rows.length > TOP_ASSETS) {
    const rest = rows.slice(TOP_ASSETS).reduce((sum, row) => sum + row.value, 0n);
    parts.push({ label: "Other", value: rest });
  }
  let offset = 0;
  return parts.map(({ label, value }) => {
    const share = (Number(value) / Number(total)) * 100;
    const slice = { label, value, share, offset };
    offset += share;
    return slice;
  });
}

export function assetBreakdown(positions: Position[], reserves: Reserve[], side: Exposure) {
  const assets = new Map(reserves.map((r) => [r.id, r]));
  const totals = new Map<number, { reserve: Reserve; value: bigint; accounts: number }>();
  let missing = 0;
  for (const p of positions) {
    if (!p.balances) {
      missing++;
      continue;
    }
    for (const b of p.balances) {
      const amount = side === "collateral" ? (b.collateral ? b.supplied : "0") : b.debt;
      if (!BigInt(amount)) continue;
      const reserve = assets.get(b.reserveId);
      const value = reserve && usdValue(amount, reserve);
      if (!reserve || value == null) {
        missing++;
        continue;
      }
      const entry = totals.get(reserve.id) ?? { reserve, value: 0n, accounts: 0 };
      entry.value += value;
      entry.accounts++;
      totals.set(reserve.id, entry);
    }
  }
  const rows = [...totals.values()].sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1));
  return { rows, missing, total: rows.reduce((a, b) => a + b.value, 0n) };
}

export function pct(value: number, precision = 1) {
  if (value && Math.abs(value) < 0.1) return "<0.1%";
  return value.toLocaleString("en-US", { maximumFractionDigits: precision }) + "%";
}

export function money(value: number) {
  if (value > 0 && value < 0.01) return "<$0.01";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: Math.abs(value) >= 10 ? 0 : 2,
    minimumFractionDigits: 0,
  });
}
export function compact(value: number) {
  if (Math.abs(value) < 1000) return money(value);
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}
