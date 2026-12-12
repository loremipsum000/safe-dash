import type { Address, MarketEvent, Reserve, Position } from "./types.ts";
import type { Anchor } from "./discovery.ts";
import type { Notice } from "./notifications.ts";
import { usdValue } from "./domain.ts";

export const flowKinds = ["supply", "withdraw", "borrow", "repay"] as const;
export type FlowKind = (typeof flowKinds)[number];
export type Flows = Record<FlowKind, number>;
export type Point = [collateral: number, debt: number, health: number | null];
export type Whale = {
  address: Address;
  position: Position;
  series: Point[];
  flows: Record<number, Flows>;
};
export type WhaleReport = {
  head: Anchor;
  days: number;
  total: number;
  active: number;
  screened: number;
  verified: number;
  reserves: Reserve[];
  rows: Whale[];
  notices: Notice[];
};
export function activityTotals(events: MarketEvent[], reserves: Reserve[], end: number, days: number) {
  const assets = new Map(reserves.map((r) => [r.id, r]));
  const totals = { supply: 0n, withdraw: 0n, borrow: 0n, repay: 0n };
  for (const e of events) {
    if (e.kind === "liquidation" || e.timestamp <= end - days * 86400 || e.timestamp > end) continue;
    const r = assets.get(e.reserveId);
    const value = r ? usdValue(e.amount, r) : null;
    if (value === null) throw Error("Missing reserve price");
    totals[e.kind] += value;
  }
  return Object.fromEntries(flowKinds.map((k) => [k, Number(totals[k] + "e-26")])) as Flows;
}
export function forPeriod(row: Whale, days: number) {
  const points = row.series.slice(-days - 1);
  const [collateral, debt] = points.at(-1)!;
  const peak = Math.max(...points.map((p) => p[0]));
  const change = collateral - points[0][0];
  return {
    address: row.address,
    points,
    collateral,
    debt,
    change,
    peak,
    drawdown: peak - collateral,
    ...row.flows[days],
  };
}

export function matchingTrends(
  report: Pick<WhaleReport, "rows"> & { times: number[] },
  days: number,
  params: Record<string, string | undefined>,
  labels: Record<string, string>,
) {
  const keys = ["collateral", "change", "peak", "drawdown", "debt", ...flowKinds] as const;
  const sort = keys.find((k) => k === params.sort) ?? "collateral";
  const asc = params.dir === "asc";
  const scope = ["Gainers", "Decliners", "Below $10K"].find((s) => s === params.scope) ?? "All";
  const q = typeof params.q === "string" ? params.q.trim().toLowerCase() : "";

  const filtered = report.rows
    .filter((r) => !q || r.address.includes(q) || labels[r.address]?.toLowerCase().includes(q))
    .map((r) => ({ ...forPeriod(r, days), times: report.times.slice(-days - 1) }))
    .filter(
      (r) =>
        scope === "All" ||
        (scope === "Gainers"
          ? r.change > 0
          : scope === "Decliners"
            ? r.change < 0
            : r.peak >= 100000 && r.collateral < 10000),
    )
    .sort((a, b) => (a[sort] - b[sort]) * (asc ? 1 : -1) || a.address.localeCompare(b.address));

  return { filtered, sort, asc, scope };
}
