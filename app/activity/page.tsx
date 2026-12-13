import { directoryPage } from "@/lib/account-directory";
import { snapshotMode } from "@/lib/runtime";
import type { Metadata } from "next";
import { tiers } from "@/lib/exposure";
import { ExportSafes } from "../components/export-safes";
import { activityWindow, type ActivityRange } from "@/lib/activity";
import { readActivityReceipts, readActivitySeries } from "@/lib/activity-receipts";
import { readCapture } from "@/lib/store";
import { requestLabels } from "@/app/preferences";
import { activityKinds, type ActivityReceiptPage } from "@/lib/types";
import { integer, dateLabel, dateTimeLabel } from "@/lib/domain";
import {
  marketHistory,
  openActivityLedger,
  origin,
  receiptAccounts,
  ledgerPage,
  marketCount,
} from "@/lib/market-history";
import { ActivityBoard } from "../components/activity-board";
import { Accounts } from "./accounts";
import { AnalyticsTabs } from "../components/analytics-tabs";
import { BalanceTrends } from "./balance-trends";
import { trendReport } from "@/lib/live-trends";
import { AnalyticsRefresh } from "./refresh";
import "./accounts.css";

export const metadata: Metadata = { title: "Analytics" };
export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const report = marketHistory();
  const minimum = tiers.find((n) => n === Number(params.min)) ?? 0;
  const kind = activityKinds.find((k) => k === params.kind) ?? "all";
  const range: ActivityRange =
    (["24h", "7D", "30D", "90D"] as const).find((p) => p === params.range) ?? (report ? "All" : "90D");
  const view =
    params.view === "balances"
      ? "balances"
      : params.view === "transactions" || !report
        ? "transactions"
        : "accounts";
  const since = report ? origin(report.head) : undefined;
  const sample = readCapture();
  const capture = report
    ? {
        block: report.head.last,
        timestamp: report.head.time,
        reserves: report.reserves,
        hourlySlices: report.hourlySlices,
        dailySlices: report.dailySlices,
        windows: [
          {
            fromBlock: report.head.first,
            toBlock: report.head.last,
            from: since!,
            to: report.head.time,
            kinds: [...activityKinds],
          },
        ],
      }
    : { ...sample, ...readActivitySeries(sample) };
  const { from, to } = activityWindow(capture.timestamp, range, since);
  let initial: ActivityReceiptPage | undefined;
  let receipts = view === "transactions";
  if (receipts) {
    const query = { from, to, kind, min: minimum, page: 0 } as const;
    if (report) {
      const db = openActivityLedger(report.head);
      if (db) {
        try {
          const selection = {
            ...query,
            from: snapshotMode ? to - 86400 : from,
            accounts: receiptAccounts(params.q, await requestLabels()),
          };
          initial = ledgerPage(
            db,
            report.head,
            selection,
            snapshotMode ? undefined : marketCount(report, selection),
            report.reserves,
          );
        } finally {
          db.close();
        }
      } else receipts = false;
    } else initial = readActivityReceipts(sample, query);
  }
  const count = report
    ? report.addressCounts[range + (kind === "all" ? "" : kind)]
    : sample.mode === "sample"
      ? sample.positions.length
      : null;
  const directory = view === "accounts" ? directoryPage(range, kind, params, await requestLabels()) : null;
  const trends = view === "balances" ? trendReport() : null;
  const periods = trends
    ? [...new Set([1, 7, 30, trends.days])].filter((d) => d <= trends.days).sort((a, b) => a - b)
    : [];
  const days = periods.find((p) => p === Number(params.days)) ?? trends?.days ?? 1;
  return (
    <>
      <ActivityBoard
        key={[range, kind].join("-")}
        heading={
          <>
            <h1>Analytics</h1>
            {report && !snapshotMode && (
              <AnalyticsRefresh
                market={capture.block}
                factory={directory?.deployed ? directory.factory?.block : undefined}
                trends={trends?.head.last}
              />
            )}
            <span className="market-period" title={"Optimism block " + integer(capture.block)}>
              {dateLabel(from)} – {dateTimeLabel(capture.timestamp)} UTC
            </span>
          </>
        }
        since={since}
        indexed={!!report}
        initialRange={range}
        initialKind={kind}
        trackedSafeCount={count}
        capture={{
          block: capture.block,
          timestamp: capture.timestamp,
          reserves: capture.reserves,
          windows: capture.windows,
          hourlySlices: capture.hourlySlices,
          dailySlices: capture.dailySlices,
        }}
        receipts={receipts}
        minimum={minimum}
        initialReceipts={initial}
      >
        <AnalyticsTabs current={view} range={range} kind={kind} hasAccounts={!!report}>
          {report && (directory || receipts || trends) && (
            <ExportSafes table={view} disabled={directory?.count === 0 || initial?.total === 0} />
          )}
        </AnalyticsTabs>
        {view === "balances" && (
          <BalanceTrends params={params} report={trends} days={days} periods={periods} />
        )}
        {directory && (
          <Accounts
            {...directory}
            activeSafes={
              range === "All" && directory.factory?.block === capture.block ? report?.verified : undefined
            }
          />
        )}
        {view === "transactions" && !receipts && (
          <p className="feed-note">
            Run <code>pnpm history</code> to load the full transaction index.
          </p>
        )}
      </ActivityBoard>
    </>
  );
}
