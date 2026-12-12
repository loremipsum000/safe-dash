import { snapshotMode } from "@/lib/runtime";
import { DatabaseSync } from "node:sqlite";
import { matchingPositions, readCensus } from "@/lib/census";
import {
  receiptAccounts,
  receiptSelection,
  marketHistory,
  matchingAccounts,
  openActivityLedger,
  origin,
  reportFile,
} from "@/lib/market-history";
import { trendReport } from "@/lib/live-trends";
import { matchingTrends } from "@/lib/whales";
import { requestLabels } from "@/app/preferences";
import { lendingAudience, positionHealth, positionLabels, positionRisk } from "@/lib/domain";
import { activityWindow } from "@/lib/activity";
import { activityKinds } from "@/lib/types";
import { tiers } from "@/lib/exposure";
import { requestAlerts } from "@/app/preferences";
import type { Address } from "@/lib/types";
import { pageOfNotices } from "@/lib/feed";
import { noticeSource } from "@/lib/notice-source";
import { csvStream, type Cell } from "@/lib/csv";

const sources = ["positions", "accounts", "balances", "transactions", "notifications"];
const stamp = (time: number) => (time ? new Date(time * 1000).toISOString() : "");
const usd = (n: number) => Number(n.toFixed(8));
type Params = Record<string, string | undefined>;

function* records(
  table: string,
  params: Params,
  labels: Record<string, string>,
  watched: Address[],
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
    for (const { position: p, block, time, exited } of matchingPositions(params, labels)) {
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
        risk === "closed" ? "No balance" : positionLabels[risk],
        block,
        stamp(time),
      ];
    }
    return;
  }
  if (table === "balances") {
    const report = trendReport()!;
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
    for (const r of filtered)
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
    const { selected } = pageOfNotices(noticeSource(), params, watched, labels, true);
    const hits = new Map<string, { count: number; kind: string; time: number }>();
    for (const row of selected) {
      const entry = hits.get(row.safe);
      if (entry) entry.count++;
      else hits.set(row.safe, { count: 1, kind: row.kind, time: row.timestamp });
    }
    yield [...base, "Matching notifications", "Last event", "Last event UTC"];
    for (const [address, row] of hits)
      yield [address, labels[address] ?? "", row.count, row.kind, stamp(row.time)];
    return;
  }
  const range = (["24h", "7D", "30D", "90D"] as const).find((k) => params.range === k) ?? "All";
  const kind = activityKinds.find((k) => params.kind === k) ?? "all";
  const report = marketHistory()!;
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
    for (const r of matchingAccounts(range, kind, params, labels))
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
  function row(safe: string, n: number) {
    return [safe, labels[safe] ?? "", n, kind, min, receiptPeriod, stamp(report.head.time)];
  }
  const accounts = receiptAccounts(params.q, labels);
  if (!min && !snapshotMode) {
    const db = new DatabaseSync(reportFile, { readOnly: true });
    try {
      const field = kind === "all" ? "events" : "n_" + kind;
      for (const r of db
        .prepare(
          "SELECT address," +
            field +
            " AS n FROM directory WHERE period=? AND verified=1 AND " +
            field +
            ">0" +
            (accounts ? " AND address IN (SELECT value FROM json_each(?))" : "") +
            " ORDER BY n DESC,address",
        )
        .iterate(range, ...(accounts ? [JSON.stringify(accounts)] : [])))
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
    );
    const sql =
      "WITH hits AS (SELECT safe,count(*) n" +
      source +
      where +
      " GROUP BY safe) SELECT safe,n FROM hits JOIN market.directory d ON d.period='All' AND d.address=hits.safe WHERE d.verified=1 ORDER BY n DESC,safe";
    for (const r of db.prepare(sql).iterate(...args)) yield row(String(r.safe), Number(r.n));
  } finally {
    db.close();
  }
}

export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const table = params.table;
  if (!sources.includes(table)) return new Response("Unknown table", { status: 400 });
  if (
    (table === "positions" && !readCensus()) ||
    (table === "balances" && !trendReport()) ||
    (["accounts", "transactions"].includes(table) && !marketHistory())
  )
    return new Response("Snapshot unavailable", { status: 503 });
  const file = "safes-" + table + "-" + new Date().toISOString().slice(0, 10) + ".csv";
  const labels = await requestLabels();
  let watched: Address[] = [];
  if (table === "notifications") {
    const db = await requestAlerts();
    try {
      watched = [...new Set(db.watches().map((w) => w.safe))];
    } finally {
      db.close();
    }
  }
  return new Response(csvStream(records(table, params, labels, watched)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="' + file + '"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
