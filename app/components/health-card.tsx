"use client";

import { useId, useState } from "react";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import {
  activityLabels,
  EXPLORER,
  formatTokens,
  dateLabel,
  formatHealthScore,
  healthScore,
  positionHealth,
  positionRisk,
} from "@/lib/domain";
import { compact, money } from "@/lib/portfolio";
import type { MarketEvent, Position, Reserve } from "@/lib/types";
import { RiskBadge } from "./ui";

export type Reading = { timestamp: number; health: number | null; debt: number | null };

export function HealthCard({
  position,
  history,
  lastEvent,
  reserves,
}: {
  position: Position;
  history: Reading[];
  lastEvent?: MarketEvent;
  reserves: Reserve[];
}) {
  const [range, setRange] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replaceAll(":", "");
  const free = BigInt(position.debt) === 0n;
  const tone = positionRisk(position);
  const end = history.at(-1)?.timestamp ?? 0;
  const rangeAvailable = range && history.length > 1 && history.at(-2)!.timestamp >= end - range * 86400;
  const readings = rangeAvailable ? history.filter((d) => d.timestamp >= end - range * 86400) : history;
  const duration = end - (readings[0]?.timestamp ?? end);
  const score = positionHealth(position);
  const lastDebt = history.findLast((d) => d.debt !== null && d.debt > 0);
  const peak = Math.max(0, ...readings.map((d) => d.debt ?? 0));
  const points = readings.map((d) => (free ? d.debt : d.timestamp === end ? score : healthScore(d.health)));
  const span = points.length - 1;
  const max = free ? peak || 1 : 100;
  const x = (i: number) =>
    duration && readings[i] ? ((readings[i].timestamp - readings[0].timestamp) * 600) / duration : 0;
  const y = (n: number) => 4 + 52 * (1 - n / max);
  const segments: { x: number; y: number }[][] = [];
  points.forEach((v, i) => {
    if (v === null) return;
    if (!i || points[i - 1] === null || readings[i].timestamp - readings[i - 1].timestamp > 86400)
      segments.push([]);
    segments.at(-1)!.push({ x: x(i), y: y(v) });
  });
  const selected = hover === null ? null : readings[hover];
  const value = hover === null ? null : (points[hover] ?? null);
  const description = selected
    ? dateLabel(selected.timestamp) +
      " · " +
      (value === null
        ? selected.debt === 0
          ? "No debt"
          : "Unavailable"
        : free
          ? money(value) + " debt"
          : formatHealthScore(value) + " / 100")
    : "";
  const observed = history.filter((r) => r.debt !== null).length;
  const chart =
    readings.length > 1 &&
    history.slice(0, -1).some((d) => d.debt !== null) &&
    (free ? !!lastDebt : history.slice(0, -1).some((d) => d.health !== null));
  const periods = [7, 30, 0].filter(
    (d) =>
      d === 0 ||
      (history.length > 1 &&
        end - history[0].timestamp > d * 86400 &&
        history.at(-2)!.timestamp >= end - d * 86400),
  );
  return (
    <section className={"panel health-card " + tone + (free ? " without-debt" : "")}>
      <div className="health-title">
        <h2>{free ? "Outstanding debt" : "Position health"}</h2>
        {chart && periods.length > 1 && (
          <div className="segmented" role="group" aria-label="History period">
            {periods.map((d) => (
              <button
                key={d}
                title={d ? d + " days" : "All available readings"}
                aria-pressed={(rangeAvailable ? range : 0) === d}
                onClick={() => {
                  setRange(d);
                  setHover(null);
                }}
              >
                {d ? d + "D" : "All"}
              </button>
            ))}
          </div>
        )}
        {!chart && free && <RiskBadge risk={tone} />}
      </div>
      {free && !lastDebt ? (
        <div className="debt-empty">
          <span>
            <ShieldCheck size={19} />
          </span>
          <div>
            <strong>{money(0)}</strong>
            <p>
              {observed > 1
                ? "No debt across " + observed + " available readings."
                : "No historical observations available."}
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="health-summary">
            <strong>
              {free ? (
                money(0)
              ) : score === null ? (
                "—"
              ) : (
                <>
                  {formatHealthScore(score)} <small>/ 100</small>
                </>
              )}
            </strong>
            <RiskBadge risk={tone} />
            {free && (
              <span className="last-reading">
                Last debt <b>{lastDebt && dateLabel(lastDebt.timestamp)}</b>
              </span>
            )}
          </div>
          {free && (
            <div className="health-caption">
              {selected ? (
                description
              ) : (
                <>
                  Peak debt <b>{money(peak)}</b>
                </>
              )}
            </div>
          )}
          {chart && (
            <div className="health-history">
              <div className="history-axis">
                <span>{free ? compact(max) : max}</span>
                <span>{free ? compact(max / 2) : max / 2}</span>
                <span>{free ? "$0" : "0"}</span>
              </div>
              <div
                className="history-plot"
                role="slider"
                aria-label={free ? "Historical debt" : "Position health history"}
                tabIndex={0}
                aria-valuemin={0}
                aria-valuemax={span}
                aria-valuenow={hover ?? span}
                aria-valuetext={
                  description ||
                  dateLabel(readings[span].timestamp) +
                    " · " +
                    (free ? "No debt" : score === null ? "Unavailable" : formatHealthScore(score) + " / 100")
                }
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) setHover(span);
                }}
                onKeyDown={(e) => {
                  if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(e.key)) return;
                  e.preventDefault();
                  setHover(
                    e.key === "Escape"
                      ? null
                      : e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? span
                          : Math.min(span, Math.max(0, (hover ?? span) + (e.key === "ArrowLeft" ? -1 : 1))),
                  );
                }}
                onPointerMove={(e) => {
                  const box = e.currentTarget.getBoundingClientRect();
                  const point = ((e.clientX - box.left) / box.width) * 600;
                  setHover(
                    readings.reduce(
                      (best, _, i) => (Math.abs(x(i) - point) < Math.abs(x(best) - point) ? i : best),
                      0,
                    ),
                  );
                }}
                onPointerLeave={() => setHover(null)}
                onBlur={() => setHover(null)}
              >
                <svg viewBox="0 0 600 60" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <linearGradient id={uid} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0" stopColor="currentColor" stopOpacity=".25" />
                      <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
                    </linearGradient>
                  </defs>
                  <path d="M0 4H600M0 30H600M0 56H600" fill="none" stroke="#42434a" strokeDasharray="4 4" />
                  {!free && <path d="M0 56H600" stroke="#de7082" strokeOpacity=".7" strokeDasharray="5 3" />}
                  {segments.map((seg, i) => {
                    const path = seg
                      .map((point, j) => (j ? "L" : "M") + point.x.toFixed(2) + " " + point.y.toFixed(2))
                      .join("");
                    return (
                      <g key={i}>
                        <path d={path + " V56 H" + seg[0].x + "Z"} fill={"url(#" + uid + ")"} />
                        <path
                          d={path + (seg.length === 1 ? "h1" : "")}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          vectorEffect="non-scaling-stroke"
                        />
                      </g>
                    );
                  })}
                </svg>
                {hover === null && points[span] != null && (
                  <span className="end-reading" style={{ top: (y(points[span]!) / 60) * 100 + "%" }} />
                )}
                {selected && hover !== null && (
                  <i style={{ left: x(hover) / 6 + "%" }}>
                    {value !== null && <b style={{ top: (y(value) / 60) * 100 + "%" }} />}
                  </i>
                )}
              </div>
              {selected && !free ? (
                <div className="history-reading">{description}</div>
              ) : (
                <div className="history-dates">
                  <span>{dateLabel(readings[0].timestamp)}</span>
                  <span>{dateLabel(end - duration / 2)}</span>
                  <span>{dateLabel(end)}</span>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {free && lastEvent && (
        <a
          className="last-debt-event"
          target="_blank"
          rel="noreferrer"
          title={"Last debt event · " + lastEvent.transaction}
          href={EXPLORER + "/tx/" + lastEvent.transaction + "?tab=logs"}
        >
          <span>
            {activityLabels[lastEvent.kind]} · {dateLabel(lastEvent.timestamp)}
          </span>
          <b>
            {formatTokens(
              lastEvent.amount,
              reserves.find((r) => r.id === lastEvent.reserveId),
            )}
            <ArrowUpRight size={13} />
          </b>
        </a>
      )}
    </section>
  );
}
