import { Fragment } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { sumActivity, tooltipActions } from "@/lib/activity";
import type { activityChart } from "@/lib/activity-chart";
import { activityLabels, COLLATERAL_DECIMALS, EXPLORER, formatUsd } from "@/lib/domain";
import { feeTotals } from "@/lib/liquidation";
import type { ActivityKind, ActivitySlice } from "@/lib/types";
import { ActionIcon } from "./action-icon";
import { SafeLink } from "./safe-label";
import { FeeBreakdown } from "./fees";
import type { useChartInspection } from "./use-chart-inspection";

const USD_SCALE = 10 ** COLLATERAL_DECIMALS;
const volumeTick = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function NetAmount({ value, compact = false }: { value: bigint | null; compact?: boolean }) {
  if (value === null) return <strong title="Incomplete deposit or withdrawal data">—</strong>;
  const absolute = value < 0n ? -value : value;
  const sign = value > 0n ? "+" : value < 0n ? "−" : "";
  const full = absolute === 0n ? "$0" : formatUsd(absolute, COLLATERAL_DECIMALS, 2);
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

export function ActivityPlot({
  model,
  inspection,
  controlsReady,
  chartOnly,
}: {
  model: ReturnType<typeof activityChart>;
  inspection: ReturnType<typeof useChartInspection>;
  controlsReady: boolean;
  chartOnly: boolean;
}) {
  const {
    kind,
    displayKinds,
    slices,
    hasCoverage,
    covered,
    getValue,
    getTotal,
    scale,
    tickLabel,
    bucketLabel,
    tickIndices,
    netFor,
  } = model;
  const showNet = !chartOnly && kind === "all";
  const {
    chart,
    tip,
    tooltipId,
    tooltipBar,
    pinned,
    resetChartSelection,
    hold,
    leave,
    focusBar,
    togglePin,
    inspect,
  } = inspection;
  const showValue = (slice: ActivitySlice, types: readonly ActivityKind[]) => {
    const observed = sumActivity([slice], types);
    if (observed.events > 0 && !observed.priced) return "—";
    return formatUsd(observed.usd, COLLATERAL_DECIMALS);
  };
  const tooltipIndex = slices.findIndex((slice) => slice.start === tooltipBar);
  const tooltipSlice = slices[tooltipIndex];
  const tipKinds = tooltipSlice ? tooltipActions(tooltipSlice, displayKinds) : [];
  const tipNet =
    showNet && (tipKinds.includes("supply") || tipKinds.includes("withdraw")) ? netFor([tooltipSlice]) : null;
  return (
    <div className="chart" role="group" aria-label="Spoke activity in US dollars">
      <div className="chart-body">
        <div
          className="chart-columns"
          ref={chart}
          onPointerEnter={hold}
          onPointerLeave={leave}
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
                        focusBar(slice.start);
                      }
                    }}
                    onClick={() => togglePin(slice.start)}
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
                                flexGrow: Math.max(1, Math.round((getValue(slice, type) / n) * 100_000)),
                              }}
                            />
                          ))}
                      </span>
                    )}
                  </button>
                  {tick !== -1 && (
                    <span
                      className="chart-tick"
                      data-minor={tick % 2 !== 0 && tick !== tickIndices.length - 1}
                    >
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
                    onPointerEnter={hold}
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
                      const amount = top && formatUsd(top.usd, COLLATERAL_DECIMALS);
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
                                ? top.safes.map((address) => <SafeLink key={address} address={address} />)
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
                        className={"tooltip-row with-safe" + (tipKinds.length > 1 ? "" : " tooltip-total")}
                      >
                        <span>Net deposits</span>
                        <NetAmount value={tipNet} />
                      </div>
                    )}
                    {tipKinds.includes("liquidation") && !!tooltipSlice.counts.liquidation && (
                      <>
                        <div className="liquidated-safes">
                          <b>Liquidated {tooltipSlice.liquidatedSafes?.length === 1 ? "Safe" : "Safes"}</b>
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
  );
}
