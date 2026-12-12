"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { UsersIcon } from "@loremipsum000/iconography/icons/UsersIcon";
import { ExportSafes } from "./export-safes";
import { SizeFilter } from "./size-filter";
import { tiers } from "@/lib/exposure";
import type { Census, CensusPage } from "@/lib/census";
import { useCensusPage } from "./census-page";
import { RefreshRing } from "./block-height";
import { PageControls } from "./page-controls";
import { useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUpRight, Bell, Search, X } from "lucide-react";
import {
  COLLATERAL_DECIMALS,
  DEBT_DECIMALS,
  debtToCollateral,
  formatHealthScore,
  formatPercentage,
  formatUsd,
  balanceUsd,
  dateTimeLabel,
  integer,
  lendingAudience,
  timeLabel,
  parseAddress,
  positionHealth,
  positionRisk,
  ROWS_PER_PAGE,
} from "@/lib/domain";
import { activityPeriods, type ActivityPeriod } from "@/lib/activity";
import type { Address, Position, Reserve } from "@/lib/types";
import { AssetIcon, EmptyState, RiskBadge } from "./ui";
import { LabelEditor, SafeLink } from "./safe-label";
import { RiskOverview, type Daily, type Segment } from "./risk-overview";

const filters = [
  { value: "all", label: "All", hint: "Every Safe deployed by the Optimism factory." },
  {
    value: "borrowers",
    label: "Borrowers",
    hint: "Owes a balance on an active loan.",
  },
  { value: "suppliers", label: "Supply only", hint: "Has funds supplied and no outstanding debt." },
  { value: "exited", label: "Exited", hint: "Previously used lending and now has no balance." },
  { value: "unused", label: "Idle", hint: "No lending activity recorded on this market." },
] as const;
type Filter = (typeof filters)[number]["value"] | "open" | "no-debt";
type Sort = "health" | "collateral" | "debt" | "ratio";
const largest: Segment = { type: "largest", label: "Top 10 borrowers" };
const risk: Segment = { type: "risk", label: "Near or below threshold" };

function useExactMatch(address: Address | null, portfolioTime: number) {
  type Match = { verified: boolean; position: Position; timestamp: number };
  const [lookup, setLookup] = useState<{ address: Address; result: Match | null | "error" }>();
  useEffect(() => {
    if (!address) {
      setLookup(undefined);
      return;
    }
    const request = new AbortController();
    async function read() {
      if (!address) return;
      try {
        const r = await fetch("/api/safes/" + address + "?summary=1", {
          cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(24000)]),
        });
        if (!r.ok) throw new Error();
        const result: Match | null = await r.json();
        if (result && result.position.address !== address) throw new Error();
        if (!request.signal.aborted) setLookup({ address, result });
      } catch {
        if (!request.signal.aborted) setLookup({ address, result: "error" });
      }
    }
    void read();
    return () => request.abort();
  }, [address, portfolioTime]);
  return lookup?.address === address ? lookup?.result : undefined;
}

export function PositionsTable({
  census,
  first,
  block,
  history,
  hourly,
  reserves,
  initial,
}: {
  block: number;
  census: Census;
  first: CensusPage;
  history: Daily[];
  hourly: Daily[];
  reserves: Reserve[];
  initial: "risk" | "largest" | "all";
}) {
  const [range, setRange] = useState<ActivityPeriod>("24h");
  const series = range === "24h" ? hourly : history.slice(-activityPeriods[range].count - 1);
  const times = series.length < 2 ? [census.point] : series;
  const startTime = times[0].timestamp,
    endTime = times.at(-1)!.timestamp;
  const sameDate = Math.floor(startTime / 86400) === Math.floor(endTime / 86400);
  const available = (option: ActivityPeriod) => {
    const days = activityPeriods[option].count;
    return (
      option === "24h" ||
      (history.length > days &&
        history.at(-1)!.timestamp - history.at(-1 - days)!.timestamp < (days + 1) * 86400)
    );
  };
  const [segment, setSegment] = useState<Segment | null>(
    initial === "largest" ? largest : initial === "risk" ? risk : null,
  );
  const params = useSearchParams();
  const min = tiers.find((n) => n === Number(params.get("min"))) ?? 0;
  const legacy = params.get("filter");
  const filter: Filter =
    legacy === "open" || legacy === "no-debt"
      ? legacy
      : (filters.find((f) => f.value === legacy)?.value ?? "all");
  function criteria(status: Filter, amount: number) {
    const url = new URL(window.location.href);
    if (status === "all") url.searchParams.delete("filter");
    else url.searchParams.set("filter", status);
    if (amount) url.searchParams.set("min", String(amount));
    else url.searchParams.delete("min");
    window.history.replaceState(null, "", url);
    setPage(0);
  }
  const saved = params.get("sort");
  const sort: Sort =
    saved === "collateral" || saved === "health" || saved === "ratio" || saved === "debt"
      ? saved
      : initial === "largest"
        ? "debt"
        : "health";
  const asc = params.has("dir") ? params.get("dir") === "asc" : sort === "health";
  const [query, setQuery] = useState("");
  const [requestedPage, setPage] = useState(0);
  const needle = query.trim().toLowerCase();
  const address = parseAddress(query);
  const match = useExactMatch(address, history.at(-1)!.timestamp);
  const exact = match && match !== "error" ? match : null;
  const view =
    segment?.type === "asset"
      ? (segment.side === "debt" ? "d" : "c") + segment.id
      : segment?.type === "band"
        ? "band-" + segment.id
        : (segment?.type ?? "");
  const key = new URLSearchParams({
    filter,
    min: String(min),
    sort,
    dir: asc ? "asc" : "desc",
    view,
    q: needle,
    page: String(requestedPage),
  }).toString();
  const remote = useCensusPage(
    first,
    key,
    !min && !view && !needle && !requestedPage && sort === "health" && asc && filter === "all",
  );
  const count = remote.result?.count ?? 0;
  const page = remote.result?.page ?? 0;
  const visible = exact ? [exact.position] : (remote.result?.rows ?? []);
  function apply(next: Segment | null) {
    setSegment(next);
    setPage(0);
    setQuery("");
    criteria("all", 0);

    const url = new URL(window.location.href);
    url.searchParams.delete("view");
    window.history.replaceState(null, "", url);
  }
  function sortHeading(label: string, value: Sort) {
    return (
      <th
        className="numeric"
        scope="col"
        aria-sort={sort === value ? (asc ? "ascending" : "descending") : "none"}
      >
        <button
          className="table-sort"
          onClick={() => {
            const url = new URL(window.location.href);
            url.searchParams.set("sort", value);
            url.searchParams.set("dir", (sort === value ? !asc : value === "health") ? "asc" : "desc");
            window.history.replaceState(null, "", url);
            setPage(0);
          }}
        >
          {sort === value && (
            <ArrowDown className={asc ? "sort-ascending" : ""} size={13} aria-hidden="true" />
          )}
          {label}
        </button>
      </th>
    );
  }
  return (
    <>
      <RefreshRing block={block} timestamp={history.at(-1)!.timestamp} full />
      <div className="page-heading positions-heading">
        <h1>Positions</h1>
        {times.length > 1 && (
          <span className="market-period" title={times.length + " finalized readings"}>
            {dateTimeLabel(startTime)} – {sameDate ? timeLabel(endTime) : dateTimeLabel(endTime)} UTC
          </span>
        )}
        <span className="census-scope">
          <Link
            href="/activity?view=accounts&scope=deployed&range=All#accounts"
            prefetch={false}
            title="Open the factory directory"
          >
            <UsersIcon size={16} aria-hidden="true" />
            {integer(census.total)} Safes <ArrowUpRight size={12} />
          </Link>
          <span>·</span>
          {integer(census.open)} with balances
        </span>
        {available("7D") && (
          <div className="segmented" role="group" aria-label="Portfolio comparison period">
            {(Object.keys(activityPeriods) as ActivityPeriod[]).map((option) => (
              <button
                key={option}
                aria-pressed={range === option}
                disabled={!available(option)}
                onClick={() => setRange(option)}
              >
                {option}
              </button>
            ))}
          </div>
        )}
      </div>
      <RiskOverview
        census={census}
        positions={[]}
        range={range}
        history={times}
        segment={segment}
        reserves={reserves}
        apply={apply}
      />
      <section
        className="panel positions-panel"
        aria-busy={remote.pending && !exact}
        aria-labelledby="positions-title"
      >
        <div className="panel-heading position-tools">
          <h2 id="positions-title">
            {address ? "Account lookup" : "Safe positions"}{" "}
            <span className="count" aria-live="polite">
              {remote.pending && !exact ? "…" : integer(exact ? 1 : count)}
            </span>
          </h2>
          {(filter === "open" || filter === "no-debt") && (
            <button className="applied" onClick={() => criteria("all", min)}>
              {filter === "open" ? "With balances" : "No debt"}
              <X size={12} />
            </button>
          )}
          {segment && (
            <button
              className="applied"
              onClick={() => apply(null)}
              aria-label={"Clear " + segment.label}
              title={"Clear " + segment.label}
            >
              {segment.type === "asset" && <AssetIcon reserve={reserves.find((r) => r.id === segment.id)} />}
              <span>{segment.label}</span>
              <X size={12} />
            </button>
          )}
          <div className="segmented position-status" role="group" aria-label="Filter positions">
            {filters.map((item) => (
              <button
                aria-label={item.label}
                aria-description={item.hint}
                data-hint={item.hint}
                key={item.value}
                aria-pressed={filter === item.value}
                onClick={() => {
                  const empty = item.value === "exited" || item.value === "unused";
                  if (
                    segment &&
                    (empty ||
                      (item.value === "suppliers" &&
                        !(segment.type === "asset" && segment.side === "collateral")))
                  )
                    apply(null);
                  if (address) setQuery("");
                  criteria(item.value, empty ? 0 : min);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          <SizeFilter
            label="Minimum position size in USD, collateral or debt"
            value={min}
            change={(n) => {
              if (address) setQuery("");
              criteria(n && (filter === "exited" || filter === "unused") ? "all" : filter, n);
            }}
          />
          <form
            className="search-field"
            action={address ? "/safes/" + address : undefined}
            onSubmit={(event) => {
              if (!address) event.preventDefault();
            }}
          >
            <Search size={15} aria-hidden="true" />
            <input
              aria-label="Search Safe address or label"
              value={query}
              placeholder="Address or label"
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => {
                if (parseAddress(event.target.value)) {
                  criteria("all", 0);
                  setSegment(null);
                }
                setQuery(event.target.value);
                setPage(0);
              }}
            />
            {address ? (
              <button className="icon-button" aria-label="Open Safe">
                <ArrowUpRight size={15} />
              </button>
            ) : (
              query && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    setPage(0);
                  }}
                >
                  <X size={14} />
                </button>
              )
            )}
          </form>
          <ExportSafes
            table="positions"
            filters={key}
            disabled={remote.pending || !!remote.failed || !count || (!!address && !exact?.verified)}
          />
        </div>
        {address && (
          <div className="exact-match" role="status">
            <span>
              {exact
                ? (exact.verified ? "On-chain · " : "External account · ") +
                  dateTimeLabel(exact.timestamp) +
                  " UTC"
                : match === "error"
                  ? "Live lookup unavailable"
                  : match === null
                    ? "No lending position found"
                    : "Checking Optimism…"}
            </span>
            <Link href={"/safes/" + address}>
              Open {address.slice(0, 6)}…{address.slice(-4)} <ArrowUpRight size={13} />
            </Link>
          </div>
        )}
        <div className="table-scroll" inert={remote.pending && !exact}>
          <table className="data-table positions-table">
            <thead>
              <tr>
                <th scope="col">{exact?.verified === false ? "Account" : "Safe"}</th>
                {sortHeading("Collateral", "collateral")}
                {sortHeading("Debt", "debt")}
                {sortHeading("Debt / collateral", "ratio")}
                {sortHeading("Position health", "health")}
                <th scope="col">Status</th>
                <th scope="col" className="numeric">
                  Alerts
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((position) => {
                const status = positionRisk(position);
                const score = positionHealth(position);
                const ratio = debtToCollateral(position.debt, position.collateral);
                return (
                  <tr key={position.address}>
                    <td>
                      {exact?.verified === false ? (
                        <SafeLink compact address={position.address} external />
                      ) : (
                        <div className="position-address">
                          <LabelEditor bookmark address={position.address} />
                          <SafeLink compact address={position.address} />
                        </div>
                      )}
                    </td>
                    <td className="numeric">
                      {(exact ? balanceUsd : formatUsd)(position.collateral, COLLATERAL_DECIMALS)}
                    </td>
                    <td className="numeric">{balanceUsd(position.debt, DEBT_DECIMALS)}</td>
                    <td className="numeric">
                      <span className="ratio-cell">
                        {ratio !== null && (
                          <span className="mini-track" aria-hidden="true">
                            <i style={{ width: Math.min(Number(ratio) / 100, 100) + "%" }} />
                          </span>
                        )}
                        {formatPercentage(ratio)}
                      </span>
                    </td>
                    <td className={"numeric health-ink " + status}>
                      {score === null ? (
                        "—"
                      ) : (
                        <>
                          {formatHealthScore(score)} <small>/ 100</small>
                        </>
                      )}
                    </td>
                    <td>
                      {status === "closed" || status === "none" ? (
                        <span className="muted">
                          {status === "closed" &&
                          exact &&
                          (remote.pending || !count || remote.result?.rows[0]?.address !== position.address)
                            ? "No balance"
                            : lendingAudience(position, !!remote.result?.exited?.includes(position.address))}
                        </span>
                      ) : (
                        <RiskBadge risk={status} />
                      )}
                    </td>
                    <td className="numeric">
                      {exact?.verified === false ? (
                        "—"
                      ) : (
                        <Link
                          className="icon-button watch-link"
                          href={"/notifications?safe=" + position.address}
                          prefetch={false}
                          aria-label={"Configure alerts for Safe " + position.address}
                          title="Configure alerts"
                        >
                          <Bell size={15} />
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {remote.failed && !exact && (
          <EmptyState title="Couldn’t load positions">Change filters or refresh the page.</EmptyState>
        )}
        {remote.pending && !exact && !visible.length && (
          <div className="positions-loading" role="status">
            Loading positions…
          </div>
        )}
        {!remote.pending && !remote.failed && !visible.length && !address && (
          <EmptyState title="No positions match">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                apply(null);
              }}
            >
              Clear filters
            </button>
          </EmptyState>
        )}
        {!!visible.length && !address && (
          <div className="table-footer" inert={remote.pending}>
            <span>
              {integer(page * ROWS_PER_PAGE + 1)}–{integer(page * ROWS_PER_PAGE + visible.length)} of{" "}
              {integer(count)} Safes
            </span>
            <PageControls
              label="positions"
              jump
              page={page}
              count={count}
              size={ROWS_PER_PAGE}
              change={setPage}
            />
          </div>
        )}
      </section>
    </>
  );
}
