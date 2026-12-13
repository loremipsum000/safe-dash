"use client";
import { Fragment, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight } from "lucide-react";
import { FilterSwitch } from "../components/filter-switch";
import { AnalyticsToolbar, AnalyticsSelect, useTableFilters } from "../components/analytics-toolbar";
import { dateLabel, dateTimeLabel, integer } from "@/lib/domain";
import { flowKinds, type forPeriod } from "@/lib/whales";
import { money, compact } from "@/lib/portfolio";

import { TableAddress } from "../components/safe-label";
import { Spark } from "../components/trends";
import { EmptyState } from "../components/ui";

type Account = ReturnType<typeof forPeriod> & { times: number[] };
const columns = {
  collateral: "Collateral",
  change: "Change",
  debt: "Debt",
  supply: "Supplied",
  withdraw: "Withdrawn",
  borrow: "Borrowed",
  repay: "Repaid",
} as const;
const signed = (v: number) => (v === 0 ? "—" : (v > 0 ? "+" : "−") + compact(Math.abs(v)));
const drawdownNote =
  "Collateral reached $100K or more and ended below $10K. Change is measured from the peak.";
function BalanceChart({ row, end }: { row: Account; end: number }) {
  const [focus, setFocus] = useState<number | null>(null);
  const n = row.points.length - 1;
  const at = (i: number) => dateLabel(row.times[i] ?? end - (n - i) * 86400);
  const idx = Math.min(focus ?? n, n);
  const point = row.points[idx];
  const max = Math.max(row.peak, ...row.points.map((d) => d[1]), 1);
  const y = (v: number) => 114 - (v / max) * 110;
  const line = (k: number) =>
    row.points.map((p, i) => (i ? "L" : "M") + (1000 * i) / n + "," + y(p[k]!)).join(" ");
  return (
    <div className="balance-chart">
      <div>
        <strong>{at(idx)}</strong>
        <span>
          Collateral <b>{money(point[0])}</b>
        </span>
        <span>
          Debt <b>{money(point[1])}</b>
        </span>
        <small>
          Peak collateral {money(row.peak)} · {at(row.points.findIndex((p) => p[0] === row.peak))}
        </small>
      </div>
      <div
        className="balance-plot"
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setFocus(Math.max(0, Math.min(n, Math.round(((e.clientX - box.left) / box.width) * n))));
        }}
        onPointerLeave={() => setFocus(null)}
      >
        <svg viewBox="0 0 1000 118" preserveAspectRatio="none" fill="none" aria-hidden>
          {[4, 59, 114].map((y) => (
            <path key={y} d={"M0," + y + "H1000"} stroke="#383a42" strokeDasharray="3 4" />
          ))}
          <path d={line(0) + "L1000,114H0Z"} fill="var(--mint)" opacity=".06" />
          <path d={line(0)} stroke="var(--mint)" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
          <path d={line(1)} stroke="var(--violet)" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />
          <path d={"M" + (1000 * idx) / n + ",0V118"} stroke="#898992" strokeDasharray="3 3" />
        </svg>
        <input
          type="range"
          min={0}
          max={n}
          value={idx}
          onChange={(e) => setFocus(+e.target.value)}
          onBlur={() => setFocus(null)}
          aria-label="Daily balances"
          aria-valuetext={at(idx) + " collateral " + money(point[0]) + " debt " + money(point[1])}
        />
      </div>
      <div className="whale-dates">
        <span>{at(0)}</span>
        {n > 2 && <span>{at(Math.floor(n / 2))}</span>}
        <span>{at(n)}</span>
      </div>
    </div>
  );
}

export function WhaleTable({
  rows,
  sort,
  asc,
  scope,
  page,
  pageSize,
  count,
  end,
  cohort,
  scanDays,
  days,
  periods,
}: {
  rows: Account[];
  sort: string;
  asc: boolean;
  scope: string;
  page: number;
  pageSize: number;
  count: number;
  end: number;
  cohort: number;
  scanDays: number;
  days: number;
  periods: number[];
}) {
  const { pending, change: update } = useTableFilters();
  const [open, setOpen] = useState("");
  const order = (key: string) => update({ sort: key, dir: sort === key && !asc ? "asc" : "desc" });
  const highlight = scope === "Below $10K";
  return (
    <section className="panel analytics-panel whales" aria-busy={pending}>
      <AnalyticsToolbar
        title="Collateral trends"
        label="large Safes"
        page={page}
        count={count}
        size={pageSize}
        onPage={(n) => update({ page: String(n) })}
      >
        <AnalyticsSelect
          label="Collateral change"
          value={scope}
          change={(s) =>
            update({
              scope: s,
              sort: s === "Below $10K" ? "drawdown" : s === "All" ? "collateral" : "change",
              dir: s === "Decliners" ? "asc" : "desc",
            })
          }
        >
          <option value="All">All changes</option>
          <option>Gainers</option>
          <option>Decliners</option>
          <option title={drawdownNote}>Below $10K</option>
        </AnalyticsSelect>
        <FilterSwitch
          label="Analysis period"
          value={days}
          options={periods.map((d) => ({ value: d, label: d === 1 ? "24h" : d + "D" }))}
          change={(d) => update({ days: String(d) })}
        />
      </AnalyticsToolbar>
      <div className="table-scroll">
        <table className="data-table">
          <colgroup>
            <col className="address-column" />
            <col className="trend-column" />
            <col span={Object.keys(columns).length} />
          </colgroup>
          <thead>
            <tr>
              <th>Safe</th>
              <th>Trend</th>
              {Object.entries(columns).map(([k, label]) => {
                const key = highlight && k === "change" ? "drawdown" : k;
                return (
                  <th
                    key={k}
                    className="numeric"
                    aria-sort={sort === key ? (asc ? "ascending" : "descending") : "none"}
                  >
                    <button className="table-sort" onClick={() => order(key)}>
                      {sort === key && (asc ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
                      {key === "drawdown" ? "From peak" : label}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const delta = highlight ? -row.drawdown : row.change;
              const expanded = open === row.address;
              return (
                <Fragment key={row.address}>
                  <tr className={expanded ? "detail-active" : ""}>
                    <td>
                      <TableAddress address={row.address} />
                    </td>
                    <td>
                      <button
                        className="inline-trend"
                        aria-expanded={expanded}
                        aria-label={"Daily balances for " + row.address}
                        title="View daily collateral and debt"
                        onClick={() => setOpen(expanded ? "" : row.address)}
                      >
                        <Spark values={row.points.map((p) => p[0])} />
                        <ChevronRight size={13} />
                      </button>
                    </td>
                    <td className="numeric" title={"Peak " + money(row.peak)}>
                      {money(row.collateral)}
                    </td>
                    <td
                      className={"numeric " + (delta > 0 ? "gain" : delta < 0 ? "loss" : "muted")}
                      title={money(delta)}
                    >
                      {signed(delta)}
                    </td>
                    <td className="numeric">{row.debt ? money(row.debt) : "—"}</td>
                    {flowKinds.map((k) => (
                      <td className="numeric" key={k} title={money(row[k])}>
                        {row[k] ? compact(row[k]) : "—"}
                      </td>
                    ))}
                  </tr>
                  {expanded && (
                    <tr className="whale-detail">
                      <td colSpan={9}>
                        <BalanceChart row={row} end={end} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <EmptyState title="No matching Safes">
          <button
            className="text-button"
            onClick={() => {
              update({ q: "", scope: "" });
            }}
          >
            Clear filters
          </button>
        </EmptyState>
      )}
      <p className="whale-caption">
        {integer(cohort)} Safes selected at $100K+ in collateral, debt or {scanDays}-day activity ·{" "}
        {dateTimeLabel(end)} UTC
        {highlight && <> · {drawdownNote}</>}
      </p>
    </section>
  );
}
