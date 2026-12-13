import { matchingAccounts } from "./account-directory.ts";
import { snapshotMode } from "./runtime.ts";
import { DatabaseSync } from "node:sqlite";
import { matchingPositions } from "./census.ts";
import {
  receiptAccounts,
  receiptFilter,
  receiptSelection,
  marketHistory,
  openActivityLedger,
  origin,
  reportFile,
} from "./market-history.ts";
import { trendReport } from "./live-trends.ts";
import { matchingTrends } from "./whales.ts";

import { lendingAudience, positionHealth, positionLabels, positionRisk } from "./domain.ts";
import { activityWindow } from "./activity.ts";
import { activityKinds } from "./types.ts";
import { tiers } from "./exposure.ts";
import type { Address } from "./types.ts";
import { pageOfNotices } from "./feed.ts";
import { noticeSource } from "./notice-source.ts";
import type { Cell } from "./csv.ts";
import type { ExportWindow } from "./export-window.ts";

export const sources = ["positions", "accounts", "balances", "transactions", "notifications"];
const stamp = (time: number) => (time ? new Date(time * 1000).toISOString() : "");
const usd = (n: number) => Number(n.toFixed(8));
type Params = Record<string, string | undefined>;

export function* records(
  table: string,
  params: Params,
  labels: Record<string, string>,
  watched: Address[],
  batch?: ExportWindow,
): Generator<Cell[]> {
  const base = ["Safe address", "Label"];
  if (table === "positions") {
    yield [
      ...base,
      "Lending group",
      "Collateral USD",
      "Debt USD",
      "Debt / collateral (%)",
      "Health / 100",
      "Status",
      "Block",
      "Snapshot UTC",
    ];
    for (const { position: p, block, time, exited } of matchingPositions(
      params,
      labels,
      undefined,
      undefined,
      batch,
    )) {
      const collateral = Number(p.collateral + "e-26"),
        debt = Number(p.debt + "e-53");
      const risk = positionRisk(p);
      yield [
        p.address,
        labels[p.address] ?? "",
        lendingAudience(p, exited),
        collateral,
        debt,
        collateral ? (debt / collateral) * 100 : null,
        positionHealth(p),
        positionLabels[risk],
        block,
        stamp(time),
      ];
    }
    return;
  }
  if (table === "balances") {
    const report = trendReport();
    if (!report) throw Error("Trends unavailable");
    const days =
      [1, 7, 30, report.days].find((n) => n === Number(params.days) && n <= report.days) ?? report.days;
    const { filtered } = matchingTrends(report, days, params, labels);
    yield [
      ...base,
      "Collateral USD",
      "Change USD",
      "Peak USD",
      "Drawdown USD",
      "Debt USD",
      "Supplied USD",
      "Withdrawn USD",
      "Borrowed USD",
      "Repaid USD",
      "Days",
      "Snapshot UTC",
    ];
    for (const r of batch?.slice(filtered, report.head.time) ?? filtered)
      yield [
        r.address,
        labels[r.address] ?? "",
        ...[r.collateral, r.change, r.peak, r.drawdown, r.debt, r.supply, r.withdraw, r.borrow, r.repay].map(
          usd,
        ),
        days,
        stamp(report.head.time),
      ];
    return;
  }
  if (table === "notifications") {
    const source = noticeSource();
    const { selected } = pageOfNotices(source, params, watched, labels, true);
    const hits = new Map<string, { count: number; kind: string; time: number }>();
    for (const row of selected) {
      const entry = hits.get(row.safe);
      if (entry) entry.count++;
      else hits.set(row.safe, { count: 1, kind: row.kind, time: row.timestamp });
    }
    yield [...base, "Matching notifications", "Last event", "Last event UTC"];
    for (const [address, row] of batch?.slice([...hits], source.end) ?? hits)
      yield [address, labels[address] ?? "", row.count, row.kind, stamp(row.time)];
    return;
  }
  const range = (["24h", "7D", "30D", "90D"] as const).find((k) => params.range === k) ?? "All";
  const kind = activityKinds.find((k) => params.kind === k) ?? "all";
  const report = marketHistory();
  if (!report) throw Error("History unavailable");
  if (table === "accounts") {
    yield [
      ...base,
      "Supplied USD",
      "Withdrawn USD",
      "Borrowed USD",
      "Repaid USD",
      "Liquidated USD",
      "Gross volume USD",
      "Events",
      "First activity UTC",
      "Last activity UTC",
      "Period",
      "Snapshot UTC",
    ];
    for (const r of matchingAccounts(
      range,
      kind,
      params,
      labels,
      undefined,
      undefined,
      batch,
      report.head.time,
    ))
      yield [
        r.address,
        labels[r.address] ?? "",
        ...[r.supply, r.withdraw, r.borrow, r.repay, r.liquidation, r.volume].map(usd),
        r.events,
        stamp(r.first),
        stamp(r.last),
        range,
        stamp(report.head.time),
      ];
    return;
  }
  const min = tiers.find((n) => n === Number(params.min)) ?? 0;
  const receiptPeriod = snapshotMode ? "24h" : range;
  const { from, to } = activityWindow(report.head.time, receiptPeriod, origin(report.head));
  yield [...base, "Matching events", "Action filter", "Minimum USD", "Period", "Snapshot UTC"];
  const snapshot = stamp(report.head.time);
  function row(safe: string, n: number) {
    return [safe, labels[safe] ?? "", n, kind, min, receiptPeriod, snapshot];
  }
  const accounts = receiptAccounts(params.q, labels);
  if (!min && !snapshotMode) {
    const db = new DatabaseSync(reportFile, { readOnly: true });
    try {
      const field = kind === "all" ? "events" : "n_" + kind;
      const filter = receiptFilter("address", accounts);
      for (const r of db
        .prepare(
          "SELECT address," +
            field +
            " AS n FROM directory WHERE period=? AND verified=1 AND " +
            field +
            ">0" +
            filter.sql +
            " ORDER BY n DESC,address",
        )
        .iterate(range, ...filter.args))
        yield row(String(r.address), Number(r.n));
    } finally {
      db.close();
    }
    return;
  }
  const db = openActivityLedger(report.head);
  if (!db) throw Error("Event index unavailable");
  try {
    db.prepare("ATTACH DATABASE ? AS market").run(reportFile);
    const { source, where, args } = receiptSelection(
      report.head,
      { min, from, to, kind, page: 0, accounts },
      report.reserves,
      db,
    );
    const sql =
      "WITH hits AS (SELECT safe,count(*) n" +
      source +
      where +
      " GROUP BY safe) SELECT safe,n FROM hits JOIN market.directory d ON d.period='All' AND d.address=hits.safe WHERE d.verified=1 ORDER BY n DESC,safe";
    if (batch) {
      // The hosted ledger is a single day. Count grouped Safes before slicing.
      const total = Number(db.prepare("SELECT count(*) n FROM (" + sql + ")").get(...args)?.n);
      const bounds = batch.bounds(total, report.head.time);
      for (const r of db.prepare(sql + " LIMIT ? OFFSET ?").iterate(...args, ...bounds))
        yield row(String(r.safe), Number(r.n));
    } else {
      for (const r of db.prepare(sql).iterate(...args)) yield row(String(r.safe), Number(r.n));
    }
  } finally {
    db.close();
  }
}
