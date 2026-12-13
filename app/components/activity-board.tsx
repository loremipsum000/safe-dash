"use client";

import { snapshotMode } from "@/lib/runtime";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, UsersRound, X } from "lucide-react";
import {
  activityPeriods,
  activityWindow,
  netDeposits,
  sumActivity,
  tooltipActions,
  type ActivityPeriod,
  type ActivityRange,
} from "@/lib/activity";
import {
  activityLabels,
  EXPLORER,
  COLLATERAL_DECIMALS,
  dateLabel,
  dateTimeLabel,
  formatUsd,
  integer,
  timeLabel,
} from "@/lib/domain";
import {
  activityKinds,
  type ActivityKind,
  type ActivityReceiptPage,
  type ActivitySlice,
  type Capture,
  type ReceiptSort,
} from "@/lib/types";
import { SafeLink } from "./safe-label";
import { ActionIcon } from "./action-icon";
import { ActivityReceipts } from "./activity-receipts";
import { FeeBreakdown } from "./fees";
import { feeTotals, feeUsd } from "@/lib/liquidation";
import { EmptyState } from "./ui";

type Selection = ActivityKind | "all";
const ranges = Object.keys(activityPeriods) as ActivityPeriod[];
const USD_SCALE = 10 ** COLLATERAL_DECIMALS;
const volumeTick = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function NetAmount({ value, compact = false }: { value: bigint | null; compact?: boolean }) {
  if (value === null) return <strong title="Incomplete deposit or withdrawal data">—</strong>;
  const absolute = value < 0n ? -value : value;
  const sign = value > 0n ? "+" : value < 0n ? "−" : "";
  const full =
    absolute === 0n ? "$0" : absolute < 10n ** 24n ? "<$0.01" : formatUsd(absolute, COLLATERAL_DECIMALS, 2);
  const display =
    absolute < 1000n * 10n ** BigInt(COLLATERAL_DECIMALS)
      ? full
      : compact
        ? volumeTick.format(Number(absolute) / USD_SCALE)
        : formatUsd(absolute, COLLATERAL_DECIMALS);
  return (
    <strong
      className={value > 0n ? "net-inflow" : value < 0n ? "net-outflow" : undefined}
      title={"Supplied minus withdrawn at snapshot prices · " + sign + full}
    >
      {sign}
      {display}
    </strong>
  );
}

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
  const [pinned, setPinned] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const chart = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tip = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (!chart.current?.contains(e.target as Node)) resetChartSelection();
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") resetChartSelection();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      clearTimeout(closeTimer.current);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  const [controlsReady, setControlsReady] = useState(false);
  const tooltipId = useId();
  useEffect(() => {
    setControlsReady(true);
  }, []);
  useEffect(() => {
    resetChartSelection();
  }, [capture.timestamp, kind]);
  const tooltipBar = pinned ?? hovered;
  const { timestamp, windows } = capture;
  const isIntraday = range === "24h";
  const { from: cutoff, to, interval } = activityWindow(timestamp, range, since);
  const displayKinds: readonly ActivityKind[] = kind === "all" ? activityKinds : [kind];
  const series = isIntraday ? capture.hourlySlices : capture.dailySlices;
  const requestedSlices = series.filter((slice) => slice.start + interval > cutoff && slice.start < to);

  function overlaps(slice: ActivitySlice, window: Capture["windows"][number]): boolean {
    return (
      window.to >= Math.max(cutoff, slice.start) &&
      window.from < Math.min(timestamp + 1, slice.start + interval)
    );
  }
  function covered(slice: ActivitySlice, target: ActivityKind): boolean {
    return windows.some((window) => window.kinds.includes(target) && overlaps(slice, window));
  }
  const hasCoverage = (slice: ActivitySlice) => displayKinds.some((type) => covered(slice, type));
  const coverageStart = requestedSlices.findIndex(hasCoverage);
  const coverageEnd = requestedSlices.findLastIndex(hasCoverage);
  const slices = coverageStart === -1 ? [] : requestedSlices.slice(coverageStart, coverageEnd + 1);
  const tooltipIndex = slices.findIndex((slice) => slice.start === tooltipBar);
  const tooltipSlice = slices[tooltipIndex];
  const displayedStart = slices[0]
    ? Math.max(
        cutoff,
        slices[0].start,
        Math.min(
          ...windows
            .filter(
              (window) =>
                displayKinds.some((kind) => window.kinds.includes(kind)) && overlaps(slices[0], window),
            )
            .map((window) => window.from),
        ),
      )
    : cutoff;
  const getValue = (slice: ActivitySlice, type: ActivityKind) => Number(slice.usd?.[type] ?? 0) / USD_SCALE;
  const getTotal = (slice: ActivitySlice) =>
    displayKinds.reduce((total, type) => total + getValue(slice, type), 0);
  const totals = sumActivity(slices, displayKinds);
  const showNet = !chartOnly && kind === "all";
  const netFor = (period: ActivitySlice[]) =>
    period.every((slice) => covered(slice, "supply") && covered(slice, "withdraw"))
      ? netDeposits(period)
      : null;
  const fees = feeTotals(slices);
  const showValue = (slice: ActivitySlice, types: readonly ActivityKind[]) => {
    const observed = sumActivity([slice], types);
    if (observed.events > 0 && !observed.priced) return "—";
    return observed.usd > 0n && observed.usd < 10n ** 24n
      ? "<$0.01"
      : formatUsd(observed.usd, COLLATERAL_DECIMALS);
  };
  const maximum = Math.max(0, ...slices.map(getTotal));
  const roughStep = Math.max(0.01, maximum / 4);
  const unit = 10 ** Math.floor(Math.log10(roughStep));
  const scale = maximum > 0 ? Math.ceil(roughStep / unit) * unit * 4 : 1;
  const tickLabel = (start: number) => (isIntraday ? timeLabel : dateLabel)(start + interval - 1);
  const bucketLabel = (start: number) => {
    const first = Math.max(since ?? 0, Math.max(start, displayedStart) - 1);
    const last = start + interval - 1;
    const endLabel = dateLabel(first) === dateLabel(last) ? timeLabel(last) : dateTimeLabel(last);
    return dateTimeLabel(first) + " – " + endLabel + " UTC";
  };
  const tickCount = Math.min(7, slices.length);
  const tickIndices = Array.from({ length: tickCount }, (_, index) =>
    Math.round((index * (slices.length - 1)) / Math.max(1, tickCount - 1)),
  );
  // The chart is an inspection surface. Only explicit filters change the receipts.
  const receiptFrom = snapshotMode && indexed ? to - 86400 : displayedStart;
  const receiptTo = to;
  // Let the pointer cross thin bars on its way down to an explorer link.
  // Horizontal scrubbing stays immediate. Pausing on any other bar selects it.
  function inspect(start: number, x: number, y: number) {
    if (pinned !== null) return;
    clearTimeout(closeTimer.current);
    const origin = anchor.current;
    const show = () => {
      anchor.current = { x, y };
      if (start !== hovered) setHovered(start);
    };
    if (hovered !== null && start !== hovered && origin && y > origin.y && tip.current) {
      const bounds = tip.current.getBoundingClientRect();
      const depth = Math.max(1, bounds.top - origin.y);
      const target = origin.x + ((x - origin.x) * depth) / (y - origin.y);
      if (target >= bounds.left - 12 && target <= bounds.right + 12) {
        closeTimer.current = setTimeout(show, 170);
        return;
      }
    }
    show();
  }
  function resetChartSelection() {
    anchor.current = null;
    clearTimeout(closeTimer.current);
    setPinned(null);
    setHovered(null);
  }
  function chooseRange(value: ActivityRange) {
    if (!chartOnly) changeFilter("range", value);
    else setRange(value);
    resetChartSelection();
  }
  function chooseKind(value: Selection) {
    if (!chartOnly) changeFilter("kind", value);
    else setKind(value);
    resetChartSelection();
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
      : totals.usd > 0n && totals.usd < 10n ** 24n
        ? "<$0.01"
        : formatUsd(totals.usd, COLLATERAL_DECIMALS, totals.usd < 100n * 10n ** 26n ? 2 : 0);
  const tipKinds = tooltipSlice ? tooltipActions(tooltipSlice, displayKinds) : [];
  const tipNet =
    showNet && (tipKinds.includes("supply") || tipKinds.includes("withdraw")) ? netFor([tooltipSlice]) : null;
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
          <div className="chart" role="group" aria-label="Spoke activity in US dollars">
            <div className="chart-body">
              <div
                className="chart-columns"
                ref={chart}
                onPointerEnter={() => clearTimeout(closeTimer.current)}
                onPointerLeave={() => {
                  clearTimeout(closeTimer.current);
                  closeTimer.current = setTimeout(() => setHovered(null), 280);
                }}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) resetChartSelection();
                }}
              >
                <div className="grid-lines" aria-hidden="true">
                  {[scale, scale * 0.75, scale * 0.5, scale * 0.25, 0].map((tick, i) => (
                    <div className="chart-rule" key={i}>
                      <span>{volumeTick.format(tick)}</span>
                    </div>
                  ))}
                </div>
                {slices.map((slice, index) => {
                  const hasData = hasCoverage(slice);
                  const n = getTotal(slice);
                  const tick = tickIndices.indexOf(index);
                  // Keep CSS values within the browser's style serialization precision.
                  const height = Math.round(Math.max(n > 0 ? 1 : 0, (n / scale) * 100) * 1_000) / 1_000;
                  const label =
                    bucketLabel(slice.start) +
                    ", " +
                    (hasData ? showValue(slice, displayKinds) + " volume" : "outside indexed history");
                  return (
                    <Fragment key={slice.start}>
                      <div
                        className="chart-column"
                        onPointerMove={(event) => {
                          if (hasData && event.pointerType !== "touch")
                            inspect(slice.start, event.clientX, event.clientY);
                        }}
                      >
                        <button
                          className={
                            "chart-bar " +
                            (tooltipBar === slice.start ? "is-picked " : "") +
                            (!hasData ? "no-coverage" : "")
                          }
                          disabled={!hasData || !controlsReady}
                          aria-label={label}
                          aria-expanded={tooltipBar === slice.start}
                          aria-controls={tooltipBar === slice.start ? tooltipId : undefined}
                          onFocus={(event) => {
                            if (event.currentTarget.matches(":focus-visible")) {
                              clearTimeout(closeTimer.current);
                              anchor.current = null;
                              setPinned(null);
                              setHovered(slice.start);
                            }
                          }}
                          onClick={() => {
                            if (pinned === slice.start) resetChartSelection();
                            else {
                              clearTimeout(closeTimer.current);
                              setHovered(null);
                              setPinned(slice.start);
                            }
                          }}
                        >
                          {hasData &&
                            n === 0 &&
                            displayKinds.every(
                              (type) => (slice.counts[type] ?? 0) === (slice.pricedCounts?.[type] ?? 0),
                            ) && <span className={"bar-zero kind-" + kind} aria-hidden="true" />}
                          {hasData && n > 0 && (
                            <span className="bar-stack" style={{ height: height + "%" }}>
                              {displayKinds
                                .filter((type) => getValue(slice, type) > 0)
                                .map((type) => (
                                  <i
                                    key={type}
                                    className={"bar-segment kind-" + type}
                                    style={{
                                      flexGrow: Math.max(
                                        1,
                                        Math.round((getValue(slice, type) / n) * 100_000),
                                      ),
                                    }}
                                  />
                                ))}
                            </span>
                          )}
                        </button>
                        {tick !== -1 && (
                          <span className="chart-tick" data-minor={tick % 2 !== 0 && tick !== tickCount - 1}>
                            {tickLabel(slice.start)}
                          </span>
                        )}
                      </div>
                      {tooltipSlice && tooltipSlice.start === slice.start && (
                        <div
                          className="chart-tooltip"
                          ref={tip}
                          id={tooltipId}
                          role="group"
                          aria-label={"Transactions for " + bucketLabel(slice.start)}
                          onPointerEnter={() => clearTimeout(closeTimer.current)}
                          style={{
                            left: `clamp(0px, calc(${((tooltipIndex + 0.5) / slices.length) * 100}% - var(--tooltip-width) / 2), calc(100% - var(--tooltip-width)))`,
                          }}
                        >
                          <div className="tip-heading">
                            <strong>{bucketLabel(tooltipSlice.start)}</strong>
                            {pinned !== null && (
                              <button aria-label="Close transaction details" onClick={resetChartSelection}>
                                <X size={13} />
                              </button>
                            )}
                          </div>
                          {!tipKinds.length ? (
                            <span className="empty-interval">No volume in this interval</span>
                          ) : (
                            <div className={"tooltip-row tip-key" + (chartOnly ? "" : " with-safe")}>
                              <span>Action</span>
                              <span>Volume</span>
                              <span>Largest tx</span>
                              {!chartOnly && <span>Account</span>}
                            </div>
                          )}
                          {tipKinds.map((type) => {
                            const top = tooltipSlice.largest?.[type];
                            const amount =
                              top &&
                              (BigInt(top.usd) < 10n ** 24n
                                ? "<$0.01"
                                : formatUsd(top.usd, COLLATERAL_DECIMALS));
                            const title =
                              top &&
                              "Largest " +
                                activityLabels[type].toLowerCase() +
                                " · " +
                                amount +
                                " · " +
                                top.transaction;
                            return (
                              <div
                                className={"tooltip-row kind-" + type + (chartOnly ? "" : " with-safe")}
                                key={type}
                              >
                                <span>
                                  <ActionIcon kind={type} />
                                  {activityLabels[type]}
                                </span>
                                <b>{covered(tooltipSlice, type) ? showValue(tooltipSlice, [type]) : "—"}</b>
                                {top ? (
                                  <a
                                    href={EXPLORER + "/tx/" + top.transaction + "#eventlog"}
                                    target="_blank"
                                    rel="noreferrer"
                                    title={title}
                                    aria-label={title + " on OP Etherscan"}
                                  >
                                    {amount}
                                    <ArrowUpRight size={12} />
                                  </a>
                                ) : (
                                  <span>—</span>
                                )}
                                {!chartOnly && (
                                  <div className="tip-owners">
                                    {top?.safes?.length
                                      ? top.safes.map((address) => (
                                          <SafeLink key={address} address={address} />
                                        ))
                                      : "—"}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {tipKinds.length > 1 && (
                            <div className={"tooltip-row tooltip-total" + (chartOnly ? "" : " with-safe")}>
                              <span>{showNet ? "Gross volume" : "Total"}</span>
                              <b>{hasCoverage(tooltipSlice) ? showValue(tooltipSlice, displayKinds) : "—"}</b>
                            </div>
                          )}
                          {tipNet !== null && tipNet !== 0n && (
                            <div
                              className={
                                "tooltip-row with-safe" + (tipKinds.length > 1 ? "" : " tooltip-total")
                              }
                            >
                              <span>Net deposits</span>
                              <NetAmount value={tipNet} />
                            </div>
                          )}
                          {tipKinds.includes("liquidation") && !!tooltipSlice.counts.liquidation && (
                            <>
                              <div className="liquidated-safes">
                                <b>
                                  Liquidated {tooltipSlice.liquidatedSafes?.length === 1 ? "Safe" : "Safes"}
                                </b>
                                <div>
                                  {tooltipSlice.liquidatedSafes?.map((address) => (
                                    <SafeLink key={address} address={address} />
                                  ))}
                                </div>
                              </div>
                              <FeeBreakdown fees={feeTotals([tooltipSlice])} />
                            </>
                          )}
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            </div>
          </div>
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
            <section className="panel analytics-panel activity-receipts" data-full-history={!snapshotMode} aria-label="Transaction receipts">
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
