"use client";

import { snapshotMode } from "@/lib/runtime";
import { useCallback, useState, useEffect, useTransition } from "react";
import { HeaderStatus } from "../components/block-height";
import { CaretDownIcon } from "@loremipsum000/iconography/icons/CaretDownIcon";
import { UsersGroupIcon } from "@loremipsum000/iconography/icons/UsersGroupIcon";
import { openWatch } from "../alerts/settings";
import type { pageOfNotices } from "@/lib/feed";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  CircleGauge,
  TrendingDown,
  BellPlus,
  BellRing,
  Search,
  X,
  ArrowRight,
} from "lucide-react";
import { levels, type Notice } from "@/lib/notifications";
import { dateLabel, dateTimeLabel, EXPLORER, formatTokens, integer, shortAddress } from "@/lib/domain";
import { money, compact } from "@/lib/format";
import type { Reserve, Address } from "@/lib/types";
import { SafeLink } from "../components/safe-label";
import { AssetIcon, EmptyState } from "../components/ui";
import { ActionIcon } from "../components/action-icon";
import { EventSize } from "../components/event-size";
import { ExportSafes } from "../components/export-safes";
import { PageControls } from "../components/page-controls";

type Kind = Notice["kind"];
const titles = {
  supply: "Supplies",
  withdraw: "Withdrawals",
  borrow: "Borrows",
  repay: "Repayments",
  liquidation: "Liquidations",
  drop: "Below $10K",
  health: "Health risk",
};
const actions = {
  supply: "Large supply",
  withdraw: "Large withdrawal",
  borrow: "Large borrow",
  repay: "Large repayment",
  liquidation: "Liquidation",
  drop: "Balance drop",
  health: "Health factor fell",
};

function Icon({ kind }: { kind: Kind }) {
  return kind === "drop" ? (
    <TrendingDown size={15} />
  ) : kind === "health" ? (
    <CircleGauge size={15} />
  ) : (
    <ActionIcon kind={kind} />
  );
}
function NoticeRow({
  row,
  assets,
  watched,
}: {
  row: Notice;
  assets: Map<number, Reserve>;
  watched: boolean;
}) {
  const { kind, safe } = row;
  const tx = "transaction" in row ? row.transaction : null;
  const target = tx ? "/tx/" + tx + "#eventlog" : "/block/" + row.block;
  const title = kind === "drop" ? (row.metric === "debt" ? "Debt" : "Collateral") + " down" : actions[kind];
  return (
    <tr className={"notice-row kind-" + kind}>
      <td className="notice-action">
        <span className="notice-glyph">
          <Icon kind={kind} />
        </span>
        <div>
          <strong>{title}</strong>
          <time dateTime={new Date(row.timestamp * 1000).toISOString()}>
            {dateTimeLabel(row.timestamp)} UTC
          </time>
        </div>
      </td>
      <td className="notice-safe">
        <SafeLink address={safe} />
      </td>
      {row.kind === "drop" ? (
        <>
          <td className="notice-assets">
            <span title={"Peak on " + dateLabel(row.peakTime) + " to " + dateLabel(row.timestamp)}>
              {money(row.peak)} → {money(row.value)}
            </span>
          </td>
          <td className="notice-value sized-value">
            −{money(row.peak - row.value)}
            <EventSize value={row.peak - row.value} />
          </td>
        </>
      ) : row.kind === "health" ? (
        <>
          <td className="notice-assets">{money(row.debt)} in debt</td>
          <td className="notice-value">
            {row.before}
            <ArrowRight size={13} />
            {row.after}
          </td>
        </>
      ) : (
        <>
          <td
            className="notice-assets"
            title={row.assets
              .map((a) => formatTokens(a.amount, assets.get(a.reserveId), assets.get(a.reserveId)?.decimals))
              .join(" + ")}
          >
            <AssetIcon reserve={assets.get(row.assets[0].reserveId)} />
            <span>
              {formatTokens(row.assets[0].amount, assets.get(row.assets[0].reserveId))}
              {row.assets.length > 1 ? " +" + (row.assets.length - 1) : ""}
            </span>
          </td>
          <td className="notice-value sized-value">
            {row.usd === null ? "Unpriced" : money(row.usd)}
            <EventSize value={row.usd} />
          </td>
        </>
      )}
      <td className="notice-explorer">
        <a
          className="receipt-link"
          href={EXPLORER + target}
          target="_blank"
          rel="noreferrer"
          title={tx ?? "Observation block " + row.block}
          aria-label={"Open " + (tx ? "transaction " + tx : "block " + row.block) + " on OP Etherscan"}
        >
          {tx ? shortAddress(tx, 4) : "Block " + integer(row.block)}
          <ArrowUpRight size={12} />
        </a>
      </td>
      <td className="notice-watch">
        <button
          type="button"
          className="icon-button"
          aria-haspopup="dialog"
          aria-label={(watched ? "Edit watch for " : "Watch ") + safe}
          title={watched ? "Edit watch" : "Watch Safe"}
          onClick={() => openWatch(safe)}
        >
          {watched ? <BellRing size={14} /> : <BellPlus size={14} />}
        </button>
      </td>
    </tr>
  );
}

export function Feed({
  settings,
  marketSince,
  end,
  from,
  checked,
  watched,
  tracked,
  reserves,
  observations,
  histograms,
  type,
  floor,
  only,
  query: initial,
  days,
  bins,
  duration,
  count,
  index,
  selected,
  pageSize,
}: ReturnType<typeof pageOfNotices> & {
  settings: React.ReactNode;
  marketSince?: number;
  watched: Address[];
  tracked: number;
  reserves: Reserve[];
  observations: number;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [query, setQuery] = useState(initial);
  const [pending, start] = useTransition();
  const updateFilters = useCallback(
    (changes: Record<string, string>) => {
      const next = new URLSearchParams(params.toString());
      next.delete("page");
      for (const [key, value] of Object.entries(changes))
        if (value) next.set(key, value);
        else next.delete(key);
      start(() => router.replace("/notifications?" + next.toString(), { scroll: false }));
    },
    [params, router],
  );
  useEffect(() => setQuery(initial), [initial]);
  useEffect(() => {
    if (initial === query || (params.get("q") ?? "") === query) return;
    const id = setTimeout(() => updateFilters({ q: query }), 260);
    return () => clearTimeout(id);
  }, [query, initial, params, updateFilters]);
  useEffect(() => {
    if (snapshotMode) return;
    const update = () => {
      if (!document.hidden) router.refresh();
    };
    const timer = setInterval(update, 60000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [router]);
  const assets = new Map(reserves.map((r) => [r.id, r]));
  return (
    <>
      <HeaderStatus>
        <span
          className="notice-coverage-stamp"
          title={
            "Deployed Safes · Feed through " +
            dateTimeLabel(end) +
            " UTC" +
            (checked ? " · Last scan " + dateTimeLabel(checked) + " UTC" : "")
          }
        >
          <UsersGroupIcon size={16} /> {integer(tracked)} Safes · {days} days{" "}
          <span className="notice-time">· Through {dateTimeLabel(end)} UTC</span>
        </span>
      </HeaderStatus>
      <div className="page-heading notice-heading">
        <h1>Notifications</h1>
        <label className="notice-floor">
          <span>Event size</span>
          <select
            aria-label="Event size"
            value={floor}
            onChange={(e) => {
              updateFilters({ min: e.target.value === "0" ? "" : e.target.value });
            }}
          >
            <option value={0}>All events</option>
            {levels.map((l) => (
              <option key={l} value={l}>
                {compact(l)}+
              </option>
            ))}
          </select>
          <CaretDownIcon size={16} />
        </label>
        {settings}
      </div>
      <div className="notice-summary" role="group" aria-label="Filter by event type">
        {histograms.map(({ kind: k, counts, total }) => {
          const max = Math.max(1, ...counts);
          return (
            <button
              key={k}
              className={"panel kind-" + k}
              aria-pressed={type === k}
              onClick={() => {
                updateFilters({ kind: type === k ? "" : k });
              }}
            >
              <span>
                <Icon kind={k} />
                {titles[k]}
              </span>
              <div>
                <strong>{integer(total)}</strong>
                <div className="notice-bars" aria-hidden="true">
                  {counts.map((n, i) => (
                    <i
                      key={i}
                      title={
                        dateLabel(from + (duration * i) / bins) +
                        " – " +
                        dateLabel(from + (duration * (i + 1)) / bins) +
                        " · " +
                        n +
                        " events"
                      }
                      style={{ height: n ? Math.max(3, (28 * n) / max) : 2, opacity: n ? 1 : 0.2 }}
                    />
                  ))}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      <section className="panel notice-panel" aria-busy={pending}>
        <div className="panel-heading">
          <h2>
            {type ? titles[type] : "Latest events"} <span className="count">{integer(count)}</span>
          </h2>
          {type && (
            <button
              className="icon-button"
              aria-label="Clear event type"
              onClick={() => {
                updateFilters({ kind: "" });
              }}
            >
              <X size={14} />
            </button>
          )}
          <div className="segmented" role="group" aria-label="Safe scope">
            {["All Safes", "Watchlist"].map((item, i) => (
              <button
                key={item}
                aria-pressed={only === !!i}
                onClick={() => {
                  updateFilters({ scope: i ? "watchlist" : "" });
                }}
              >
                {item}
              </button>
            ))}
          </div>
          <label className="search-field">
            <Search size={14} />
            <input
              aria-label="Search events"
              placeholder="Safe, label or transaction"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
            {query && (
              <button
                className="icon-button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                }}
              >
                <X size={13} />
              </button>
            )}
          </label>
          <ExportSafes table="notifications" disabled={pending || !count || query !== initial} />
          <PageControls
            label="events"
            page={index}
            size={pageSize}
            count={count}
            change={(n) => updateFilters({ page: String(n) })}
          />
        </div>
        {type === "drop" && (
          <p className="feed-note">
            Debt or collateral fell below $10K after reaching $100K. The filter uses the decrease from the
            observed peak.
          </p>
        )}
        {type === "health" && floor > 0 && (
          <p className="feed-note">Choose All events to see changes in health factor.</p>
        )}
        <table className="notice-table" aria-label="Latest events">
          <thead>
            <tr className="notice-head">
              <th scope="col">Event</th>
              <th scope="col">Safe</th>
              <th scope="col">{type === "drop" ? "Peak → remaining" : "Asset or balance"}</th>
              <th scope="col">Value / change</th>
              <th scope="col">Etherscan</th>
              <th scope="col" aria-label="Watch" />
            </tr>
          </thead>
          <tbody>
            {selected.map((row) => (
              <NoticeRow
                key={[
                  row.kind,
                  row.safe,
                  "transaction" in row ? row.transaction : row.block,
                  row.kind === "drop" ? row.metric : "",
                ].join(":")}
                row={row}
                assets={assets}
                watched={watched.includes(row.safe)}
              />
            ))}
          </tbody>
        </table>
        {!selected.length && (
          <EmptyState title="No matching events">
            {only && !watched.length ? (
              <button className="text-button" onClick={() => openWatch("new")}>
                Watch a Safe
              </button>
            ) : (
              <button
                className="text-button"
                onClick={() => {
                  setQuery("");
                  updateFilters({ scope: "", kind: "", min: "", q: "" });
                }}
              >
                Show all Safes and events
              </button>
            )}
          </EmptyState>
        )}
      </section>
      <p className="notice-coverage">
        Supplies, withdrawals, borrows and repayments from $25K at scan prices. Choose All events to see
        liquidations of any size. A selected minimum also applies to liquidations.{" "}
        {marketSince ? (
          <>
            Full-market balance and health checks started {dateTimeLabel(marketSince)} UTC. Earlier daily
            readings cover {integer(observations)} Safes.
          </>
        ) : (
          <>Daily readings cover {integer(observations)} Safes.</>
        )}
      </p>
    </>
  );
}
