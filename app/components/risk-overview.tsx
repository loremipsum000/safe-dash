"use client";

import type { Census } from "@/lib/census";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronUp, CornerDownRight } from "lucide-react";
import { formatUsd, integer, dateTimeLabel } from "@/lib/domain";
import {
  assetBreakdown,
  exposureSlices,
  TOP_ASSETS,
  bandOf,
  bands,
  compact,
  money,
  pct,
  type Exposure,
  type portfolio,
} from "@/lib/portfolio";
import type { Position, Reserve } from "@/lib/types";
import { AssetIcon } from "./ui";
import type { ActivityPeriod } from "@/lib/activity";
import { Spark } from "./trends";

export type Daily = ReturnType<typeof portfolio> & { timestamp: number };
export type Segment =
  | { type: "asset"; side: Exposure; id: number; label: string }
  | { type: "band"; id: number; label: string }
  | { type: "risk" | "largest"; label: string };
const metrics = [
  { key: "debt", label: "Outstanding debt", color: "#ab9aff", format: money },
  { key: "collateral", label: "Collateral", color: "#64cfb4", format: money },
  { key: "ratio", label: "Debt / collateral", color: "#75b1f8", format: pct },
  { key: "concentration", label: "Top 10 debt share", color: "#ecb976", format: pct },
] as const;
const palette = ["#a793ff", "#6daefa", "#5fc9b0", "#e6b672", "#e08fae", "#62616e"];

// Separate Circle's two blues by lightness and keep Tether teal and WETH silver.
const debtColors: Record<string, string> = {
  USDC: "#3586df",
  USDT: "#32b9a2",
  EURC: "#8cbcff",
  WETH: "#d9dce6",
  "USD₮0": "#4fcdc3",
};

function RiskPlot({
  positions,
  census,
  segment,
  apply,
}: {
  positions: Position[];
  census?: Census;
  segment: Segment | null;
  apply: (v: Segment | null) => void;
}) {
  const distribution = useMemo(
    () =>
      bands.map((band, index) => {
        if (census) return { ...band, ...census.distribution[index] };
        const entries = positions.filter((p) => bandOf(p) === index);
        return {
          ...band,
          count: entries.length,
          debt: entries.reduce((s, p) => s + Number(p.debt) / 1e53, 0),
        };
      }),
    [positions, census],
  );
  const max = Math.max(1, ...distribution.map((b) => b.debt));
  const near = distribution[0].debt + distribution[1].debt;
  return (
    <section className="panel distribution">
      <div className="panel-heading">
        <h2>Debt by position health</h2>
      </div>
      <button
        className="risk-caption"
        onClick={() => apply({ type: "risk", label: "Near or below threshold" })}
      >
        <i /> {money(near)} near or below threshold <span>·</span>{" "}
        {distribution[0].count + distribution[1].count}{" "}
        {distribution[0].count + distribution[1].count === 1 ? "Safe" : "Safes"} <CornerDownRight size={13} />
      </button>
      <div className="distribution-bars">
        {distribution.map((b, index) => {
          const picked = segment?.type === "band" && segment.id === index;
          const label = index === 0 ? b.label : "Health " + b.label;
          return (
            <button
              key={b.label}
              aria-pressed={picked}
              onClick={() => apply(picked ? null : { type: "band", id: index, label })}
              aria-label={
                label + ", " + money(b.debt) + ", " + integer(b.count) + (b.count === 1 ? " Safe" : " Safes")
              }
            >
              <span className="bar-figure">{compact(b.debt)}</span>
              <span
                className="risk-column"
                style={{
                  height: Math.max(b.debt === 0 ? 1 : 3, (b.debt / max) * 59) + "%",
                  backgroundColor: b.color,
                }}
              />
              <span className="bar-legend">{b.tick}</span>
              <span className="bar-hint">
                {label} · {money(b.debt)} · {integer(b.count)} {b.count === 1 ? "Safe" : "Safes"}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Mix({
  positions,
  census,
  reserves,
  segment,
  apply,
}: {
  positions: Position[];
  census?: Census;
  reserves: Reserve[];
  segment: Segment | null;
  apply: (v: Segment | null) => void;
}) {
  const [side, setSide] = useState<Exposure>("collateral");
  const [full, setFull] = useState(false);
  const [hover, setHover] = useState<number | "other" | null>(null);
  const { rows, total, missing } = useMemo(
    () => census?.exposure[side] ?? assetBreakdown(positions, reserves, side),
    [positions, reserves, side, census],
  );
  const slices = exposureSlices(rows, total);
  const other = slices[TOP_ASSETS];
  const selected =
    segment?.type === "asset" && segment.side === side
      ? rows.findIndex(({ reserve }) => reserve.id === segment.id)
      : -1;
  const active = hover ?? selected;
  const activeSlice = active === "other" ? TOP_ASSETS : Math.min(active, TOP_ASSETS);
  // Highlight the individual asset's share within Other, even after the list is collapsed.
  const detail =
    other && typeof active === "number" && active >= TOP_ASSETS && rows[active]
      ? {
          label: rows[active].reserve.symbol,
          share: (Number(rows[active].value) / Number(total)) * 100,
          offset:
            (Number(rows.slice(0, active).reduce((sum, row) => sum + row.value, 0n)) / Number(total)) * 100,
        }
      : null;
  const focus = detail ?? slices[activeSlice];
  const colors = slices.map(({ label }, i) =>
    side === "debt" ? (debtColors[label] ?? palette[i]) : palette[i],
  );
  function choose(index: number | "other") {
    setHover(null);
    if (index === "other") {
      setFull(!full);
      return;
    }
    const { reserve } = rows[index];
    apply(
      selected === index ? null : { type: "asset", side, id: reserve.id, label: reserve.symbol + " " + side },
    );
  }
  return (
    <section className="panel mix">
      <div className="panel-heading">
        <h2>Asset exposure</h2>
        <div className="segmented">
          {(["collateral", "debt"] as const).map((item) => (
            <button
              key={item}
              aria-pressed={side === item}
              onClick={() => {
                setSide(item);
                setFull(false);
                setHover(null);
                if (segment?.type === "asset") apply(null);
              }}
            >
              {item === "debt" ? "Debt" : "Collateral"}
            </button>
          ))}
        </div>
      </div>
      {total > 0n ? (
        <div className="mix-body">
          <div className="donut">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              {slices.map(({ share, offset }, i) => {
                const index = i === TOP_ASSETS ? "other" : i;
                const gap = slices.length === 1 ? 0 : Math.min(0.55, share * 0.4);
                return (
                  <g
                    key={index}
                    data-active={!detail && activeSlice === i}
                    data-dimmed={!!detail || (!!focus && activeSlice !== i)}
                    onPointerEnter={(event) => {
                      if (event.pointerType !== "touch") setHover(index);
                    }}
                    onPointerLeave={() => setHover(null)}
                    onClick={() => choose(index)}
                    fill="none"
                  >
                    {/* A fixed hit area covers the gaps and doesn't shrink as the highlight moves. */}
                    <circle
                      cx="60"
                      cy="60"
                      r="52"
                      pathLength={100}
                      stroke="transparent"
                      strokeWidth={20}
                      strokeDasharray={share + " 100"}
                      strokeDashoffset={-offset}
                    />
                    <circle
                      cx="60"
                      cy="60"
                      r="52"
                      pathLength={100}
                      pointerEvents="none"
                      stroke={colors[i]}
                      strokeDasharray={share - gap + " 100"}
                      strokeDashoffset={-offset - gap / 2}
                    />
                  </g>
                );
              })}
              {detail && (
                <circle
                  cx="60"
                  cy="60"
                  r="52"
                  pathLength={100}
                  fill="none"
                  stroke="#bab9cb"
                  strokeWidth={15}
                  pointerEvents="none"
                  strokeDasharray={detail.share + " 100"}
                  strokeDashoffset={-detail.offset}
                />
              )}
            </svg>
            <div>
              <strong style={{ color: focus && activeSlice < TOP_ASSETS ? colors[activeSlice] : undefined }}>
                {focus ? pct(focus.share) : rows.length}
              </strong>
              <span>{focus ? focus.label : "Assets"}</span>
            </div>
          </div>
          <div className="mix-list" data-full={full}>
            {rows.slice(0, full ? rows.length : TOP_ASSETS).map(({ reserve, value, accounts }, i) => {
              return (
                <button
                  key={reserve.id}
                  data-active={active === i}
                  onPointerEnter={(event) => {
                    if (event.pointerType !== "touch") setHover(i);
                  }}
                  onPointerLeave={() => setHover(null)}
                  onFocus={(event) => {
                    if (event.currentTarget.matches(":focus-visible")) setHover(i);
                  }}
                  onBlur={() => setHover(null)}
                  aria-pressed={selected === i}
                  title={
                    formatUsd(value, 26) +
                    " across " +
                    integer(accounts) +
                    (accounts === 1 ? " Safe" : " Safes")
                  }
                  onClick={() => choose(i)}
                >
                  <i style={{ background: colors[Math.min(i, TOP_ASSETS)] }} />
                  <AssetIcon reserve={reserve} />
                  <span>{reserve.symbol}</span>
                  <span>{compact(Number(value) / 1e26)}</span>
                  <b>{pct((Number(value) / Number(total)) * 100)}</b>
                </button>
              );
            })}
            {other && (
              <button
                className="other-assets"
                aria-expanded={full}
                data-active={!full && activeSlice === TOP_ASSETS}
                onPointerEnter={(event) => {
                  if (!full && event.pointerType !== "touch") setHover("other");
                }}
                onPointerLeave={() => setHover(null)}
                onFocus={() => {
                  if (!full) setHover("other");
                }}
                onBlur={() => setHover(null)}
                onClick={() => choose("other")}
              >
                <i style={{ background: colors[TOP_ASSETS] }} />
                {full ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                <span>{full ? "Show top " + TOP_ASSETS : "Other (" + (rows.length - TOP_ASSETS) + ")"}</span>
                {!full && (
                  <>
                    <span>{compact(Number(other.value) / 1e26)}</span>
                    <b>{pct(other.share)}</b>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      ) : (
        <p className="empty-state">No priced balances</p>
      )}
      {!!missing && <small className="coverage">Partial coverage · {missing} missing reads</small>}
    </section>
  );
}

function signed(value: number, suffix: string) {
  const magnitude = Math.abs(value);
  const formatted =
    magnitude && magnitude < 0.005
      ? magnitude.toLocaleString("en-US", { maximumSignificantDigits: 1, maximumFractionDigits: 5 })
      : magnitude.toLocaleString("en-US", { maximumFractionDigits: magnitude < 1 ? 2 : 1 });
  return (value > 0 ? "+" : value < 0 ? "−" : "") + formatted + suffix;
}

export function RiskOverview({
  positions,
  census,
  history,
  range,
  reserves,
  segment,
  apply,
}: {
  positions: Position[];
  census?: Census;
  history: Daily[];
  range: ActivityPeriod;
  reserves: Reserve[];
  segment: Segment | null;
  apply: (v: Segment | null) => void;
}) {
  const latest = history.at(-1)!;
  return (
    <>
      <div className="metrics" role="group" aria-label="Portfolio metrics">
        {metrics.map((metric) => {
          const value = latest[metric.key];
          const start = history[0][metric.key];
          const ratio = metric.key === "ratio" || metric.key === "concentration";
          const change =
            history.length > 1 && start !== null && value !== null && (ratio || start !== 0)
              ? ratio
                ? value - start
                : ((value - start) * 100) / start
              : null;
          const delta = change === null ? "" : ratio ? signed(change * 100, " bp") : signed(change, "%");
          const comparison =
            change === null
              ? ""
              : metric.format(start!) +
                " → " +
                metric.format(value!) +
                (census ? " since " + dateTimeLabel(history[0].timestamp) + " UTC" : " over " + range) +
                (ratio
                  ? " · " + signed(change, " percentage points")
                  : " · " + (value! < start! ? "−" : "+") + money(Math.abs(value! - start!)));
          return (
            <article className="panel kpi" key={metric.key}>
              <div className="kpi-title">
                <h2>
                  {census ? (
                    <span className="kpi-help" tabIndex={0} aria-describedby={"context-" + metric.key}>
                      {metric.label}
                    </span>
                  ) : (
                    metric.label
                  )}
                  {census && (
                    <span role="tooltip" className="census-context" id={"context-" + metric.key}>
                      {
                        {
                          debt: integer(latest.borrowers) + " Safes with debt",
                          collateral: integer(census.enabled) + " Safes using collateral",
                          ratio:
                            integer(census.distribution[0].count + census.distribution[1].count) +
                            " Safes near or below threshold",
                          concentration:
                            money((latest.debt * (latest.concentration ?? 0)) / 100) + " in the top 10",
                        }[metric.key]
                      }
                    </span>
                  )}
                </h2>
                {delta && (
                  <span className="kpi-delta" title={comparison} aria-label={comparison}>
                    {delta}
                  </span>
                )}
              </div>
              <strong>{value === null ? "—" : metric.format(value)}</strong>
              {history.length > 1 && (
                <div className="spark-frame" style={{ color: metric.color }}>
                  <Spark
                    values={history.map((day) => day[metric.key])}
                    times={history.map((day) => day.timestamp)}
                    format={ratio ? (v) => pct(v, 4) : metric.format}
                  />
                </div>
              )}
            </article>
          );
        })}
      </div>
      <div className="analysis-grid">
        <RiskPlot census={census} positions={positions} segment={segment} apply={apply} />
        <Mix census={census} positions={positions} reserves={reserves} segment={segment} apply={apply} />
      </div>
    </>
  );
}
