import type { trendReport } from "@/lib/live-trends";
import { requestLabels } from "@/app/preferences";

import { matchingTrends } from "@/lib/whales";
import { EmptyState } from "../components/ui";
import { WhaleTable } from "./balance-table";
import { ROWS_PER_PAGE as pageSize } from "@/lib/domain";
export async function BalanceTrends({
  params,
  report,
  days,
  periods,
}: {
  params: Record<string, string | undefined>;
  report: ReturnType<typeof trendReport>;
  days: number;
  periods: number[];
}) {
  if (!report)
    return (
      <EmptyState title="No completed scan">Run pnpm scan to collect Optimism lending activity.</EmptyState>
    );
  const { filtered, sort, asc, scope } = matchingTrends(report, days, params, await requestLabels());
  const page = Math.min(
    Math.max(0, Math.floor(Number(params.page) || 0)),
    Math.max(0, Math.ceil(filtered.length / pageSize) - 1),
  );
  const rows = filtered.slice(page * pageSize, (page + 1) * pageSize);
  return (
    <WhaleTable
      {...{
        rows,
        scope,
        sort,
        asc,
        page,
        pageSize,
        count: filtered.length,
        end: report.head.time,
        cohort: report.rows.length,
        scanDays: report.days,
        days,
        periods,
      }}
    />
  );
}
