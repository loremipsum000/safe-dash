"use client";

import { useChartInspection } from "./use-chart-inspection";
import { activityChart } from "@/lib/activity-chart";
import { snapshotMode } from "@/lib/runtime";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { UsersRound } from "lucide-react";
import { activityPeriods, sumActivity, type ActivityPeriod, type ActivityRange } from "@/lib/activity";
import { activityLabels, COLLATERAL_DECIMALS, dateTimeLabel, formatUsd, integer } from "@/lib/domain";
import {
  activityKinds,
  type ActivityKind,
  type ActivityReceiptPage,
  type ActivitySlice,
  type Capture,
  type ReceiptSort,
} from "@/lib/types";
import { ActivityPlot, NetAmount } from "./activity-plot";
import { ActionIcon } from "./action-icon";
import { ActivityReceipts } from "./activity-receipts";
import { feeTotals, feeUsd } from "@/lib/liquidation";
import { EmptyState } from "./ui";

type Selection = ActivityKind | "all";
const ranges = Object.keys(activityPeriods) as ActivityPeriod[];
export function ActivityBoard({
  capture,
  heading,
  trackedSafeCount,
  initialReceipts,
  initialRange,
  initialKind,
  chartOnly = false,
  since,
  children,
  minimum = 0,
  receipts = true,
  indexed = false,
}: {
  heading?: ReactNode;
  chartOnly?: boolean;
  since?: number;
  children?: ReactNode;
  minimum?: number;
  receipts?: boolean;
  indexed?: boolean;
  initialRange: ActivityRange;
  initialKind: Selection;
  capture: Pick<Capture, "block" | "timestamp" | "dailySlices" | "windows" | "reserves"> & {
    hourlySlices: ActivitySlice[];
  };
  trackedSafeCount: number | null;
  initialReceipts?: ActivityReceiptPage;
}) {
  const [range, setRange] = useState<ActivityRange>(initialRange);
  const router = useRouter();
  const params = useSearchParams();
  const changeFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    next.set(key, value);
    if (next.get("view") !== "balances") next.delete("page");
    if (key === "kind" && next.get("view") !== "balances") {
      next.delete("sort");
      if (value !== "all" && next.get("scope") === "deployed") next.set("scope", "verified");
    }
    router.replace("/activity?" + next, { scroll: false });
  };
  const [chosenKind, setKind] = useState<Selection>(initialKind);
  const kind = chartOnly ? initialKind : chosenKind;
  const [sort, setSort] = useState<ReceiptSort>("newest");
  const inspection = useChartInspection(capture.timestamp, kind);
  const [controlsReady, setControlsReady] = useState(false);
  useEffect(() => {
    setControlsReady(true);
  }, []);
  const model = activityChart(capture, range, kind, since);
  const { cutoff, to, isIntraday, displayKinds, slices, displayedStart, netFor } = model;
  const totals = sumActivity(slices, displayKinds);
  const showNet = !chartOnly && kind === "all";
  const fees = feeTotals(slices);
  // The chart is an inspection surface. Only explicit filters change the receipts.
  const receiptFrom = indexed ? (snapshotMode ? to - 86400 : cutoff) : displayedStart;
  const receiptTo = to;
  function chooseRange(value: ActivityRange) {
    if (!chartOnly) changeFilter("range", value);
    else setRange(value);
    inspection.resetChartSelection();
  }
  function chooseKind(value: Selection) {
    if (!chartOnly) changeFilter("kind", value);
    else setKind(value);
    inspection.resetChartSelection();
  }

  const periodPicker = (
    <div className="segmented" role="group" aria-label="Activity period">
      {(since !== undefined ? [...ranges, "All" as const] : ranges).map((option) => (
        <button
          key={option}
          aria-pressed={range === option}
          disabled={!controlsReady}
          onClick={() => chooseRange(option)}
        >
          {option}
        </button>
      ))}
    </div>
  );
  const volume =
    totals.events && !totals.priced
      ? "—"
      : formatUsd(totals.usd, COLLATERAL_DECIMALS, totals.usd < 100n * 10n ** 26n ? 2 : 0);
  const feeSummary = kind === "liquidation" && fees && (
    <div className="fee-summary">
      <div>
        <span>Est. fees</span>
        <b>{fees ? feeUsd(fees.gross) : "—"}</b>
      </div>
      <div>
        <span>Est. protocol revenue</span>
        <b>{fees ? feeUsd(fees.revenue) : "—"}</b>
      </div>
    </div>
  );
  return (
    <>
      {heading && (
        <div className="page-heading market-heading">
          {heading}
          <p className="activity-count">
            {trackedSafeCount !== null && (
              <span title={indexed ? "Active addresses" : "Tracked Safes"}>
                <UsersRound
                  size={15}
                  role="img"
                  aria-label={indexed ? "Active addresses" : "Tracked Safes"}
                />
                {integer(trackedSafeCount)}
              </span>
            )}
            {integer(totals.events)} {totals.events === 1 ? "event" : "events"}
          </p>
        </div>
      )}
      <section className="panel activity-panel" aria-labelledby="activity-chart-title">
        {chartOnly ? (
          <div className="lending-chart-header">
            <h2
              id="activity-chart-title"
              title="Gross lending activity in USD at the displayed reserve prices"
            >
              Volume <strong>{volume}</strong>
            </h2>
            {feeSummary}
            {periodPicker}
          </div>
        ) : (
          <>
            <div className="panel-heading activity-heading">
              <div className="activity-metrics">
                <h2 id="activity-chart-title" title="Gross volume in USD at snapshot prices">
                  <strong>{volume}</strong>{" "}
                  {kind === "all" ? "Gross volume" : activityLabels[kind] + " volume"}
                </h2>
                {showNet && (
                  <span className="activity-net">
                    <NetAmount value={netFor(slices)} compact /> Net deposits
                  </span>
                )}
                {kind === "liquidation" && (
                  <span
                    className="activity-net"
                    title={
                      fees
                        ? "Collateral retained by the protocol, valued at each liquidation block. Excludes liquidator rewards."
                        : "Historical prices are incomplete for this period."
                    }
                  >
                    <strong className={fees && fees.revenue > 0n ? "net-inflow" : undefined}>
                      {fees ? feeUsd(fees.revenue) : "—"}
                    </strong>
                    Est. protocol fees
                  </span>
                )}
              </div>
              {periodPicker}
            </div>
            <div className="activity-toolbar">
              <div className="activity-filters" role="group" aria-label="Activity chart legend and filters">
                <button
                  className="filter-all"
                  onClick={() => chooseKind("all")}
                  aria-pressed={kind === "all"}
                  disabled={!controlsReady}
                >
                  All
                </button>
                {activityKinds.map((type) => (
                  <button
                    key={type}
                    onClick={() => chooseKind(type)}
                    disabled={!controlsReady}
                    className={"kind-" + type}
                    aria-pressed={kind === type}
                  >
                    <ActionIcon kind={type} />
                    {activityLabels[type]}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {slices.length > 0 ? (
          <ActivityPlot
            model={model}
            inspection={inspection}
            controlsReady={controlsReady}
            chartOnly={chartOnly}
          />
        ) : (
          <div className="chart-empty">No captured activity in this range.</div>
        )}
        {slices.length > 0 && displayedStart - cutoff >= 60 && (
          <div className="chart-window">Indexed history starts {dateTimeLabel(displayedStart)} UTC</div>
        )}
        {totals.priced < totals.events && (
          <div className="chart-window">
            {integer(totals.priced)} of {integer(totals.events)} {totals.events === 1 ? "event" : "events"}{" "}
            priced.
          </div>
        )}
      </section>

      {!chartOnly && (
        <div className="analytics-results">
          {children}
          {receipts && (
            <section
              className="panel analytics-panel activity-receipts"
              data-full-history={!snapshotMode}
              aria-label="Transaction receipts"
            >
              {slices.length === 0 ? (
                <EmptyState title="No indexed history for this view">
                  Choose another action or period.
                </EmptyState>
              ) : (
                <ActivityReceipts
                  key={`${range}:${kind}`}
                  min={minimum}
                  block={capture.block}
                  indexed={indexed}
                  from={receiptFrom}
                  to={receiptTo}
                  kind={kind}
                  reserves={capture.reserves}
                  sort={sort}
                  onSort={setSort}
                  search={indexed ? params.get("q") || "" : ""}
                  expectedCount={
                    snapshotMode || minimum || params.get("q")
                      ? (initialReceipts?.total ?? totals.events)
                      : totals.events
                  }
                  initial={range === initialRange && kind === initialKind ? initialReceipts : undefined}
                  empty={
                    snapshotMode && indexed ? (
                      "No matches in the last 24 hours of this snapshot."
                    ) : minimum ? (
                      "Try a smaller event size or a longer period."
                    ) : isIntraday && kind === "liquidation" ? (
                      <button className="text-button" onClick={() => chooseRange("7D")}>
                        See the past 7 days
                      </button>
                    ) : (
                      "Choose another action or period."
                    )
                  }
                />
              )}
            </section>
          )}
        </div>
      )}
    </>
  );
}
