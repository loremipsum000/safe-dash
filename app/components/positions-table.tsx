"use client";

import { PositionOverview } from "./position-overview";
import { useExactMatch } from "./use-exact-match";
import { useState } from "react";
import Link from "next/link";
import { ExportSafes } from "./export-safes";
import { SizeFilter } from "./size-filter";
import { tiers } from "@/lib/exposure";
import type { Census, CensusPage } from "@/lib/census";
import { useCensusPage } from "./census-page";
import { PageControls } from "./page-controls";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, Search, X } from "lucide-react";
import { dateTimeLabel, integer, parseAddress, ROWS_PER_PAGE } from "@/lib/domain";
import type { Reserve } from "@/lib/types";
import { AssetIcon, EmptyState } from "./ui";
import { PositionGrid, type PositionSort } from "./position-grid";
import type { Daily, Segment } from "./risk-overview";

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
const largest: Segment = { type: "largest", label: "Top 10 borrowers" };
const risk: Segment = { type: "risk", label: "Near or below threshold" };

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
  const [segment, setSegment] = useState<Segment | null>(
    initial === "largest" ? largest : initial === "risk" ? risk : null,
  );
  const router = useRouter();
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
  const sort: PositionSort =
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
  }).toString();
  const remote = useCensusPage(
    first,
    key,
    !min && !view && !needle && sort === "health" && asc && filter === "all",
    first.block,
    requestedPage,
  );
  const count = remote.count ?? 0;
  const page = remote.result?.page ?? requestedPage;
  const loading = remote.pending && !exact;
  const visible = exact ? [exact.position] : (remote.result?.rows ?? []);
  function apply(next: Segment | null) {
    setSegment(next);
    setPage(0);
    if (address) setQuery("");

    const url = new URL(window.location.href);
    url.searchParams.delete("view");
    window.history.replaceState(null, "", url);
  }
  function changeSort(value: PositionSort) {
    const url = new URL(window.location.href);
    url.searchParams.set("sort", value);
    url.searchParams.set("dir", (sort === value ? !asc : value === "health") ? "asc" : "desc");
    window.history.replaceState(null, "", url);
    setPage(0);
  }
  return (
    <>
      <PositionOverview
        census={census}
        block={block}
        history={history}
        hourly={hourly}
        segment={segment}
        apply={apply}
      />
      <section className="panel positions-panel" aria-busy={loading} aria-labelledby="positions-title">
        <div className="panel-heading position-tools">
          <h2 id="positions-title">
            {address ? "Account lookup" : "Safe positions"}{" "}
            <span className="count" aria-live="polite">
              {loading && remote.count === undefined ? "…" : integer(exact ? 1 : count)}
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
              event.preventDefault();
              if (address) router.push("/safes/" + address);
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
        <PositionGrid
          sort={sort}
          asc={asc}
          onSort={changeSort}
          external={exact?.verified === false}
          placeholders={loading && !address}
          visible={visible}
          exited={remote.result?.exited}
          audienceKnown={
            !exact ||
            (!remote.pending && count > 0 && remote.result?.rows[0]?.address === exact.position.address)
          }
        />
        {remote.failed && !exact && (
          <EmptyState title="Couldn’t load positions">Change filters or refresh the page.</EmptyState>
        )}
        {!remote.pending && !remote.failed && !visible.length && !address && (
          <EmptyState title="No positions match">
            <button
              type="button"
              className="text-button"
              onClick={() => {
                apply(null);
                setQuery("");
                criteria("all", 0);
              }}
            >
              Clear filters
            </button>
          </EmptyState>
        )}
        {(loading || !!visible.length) && !address && (
          <div className="table-footer">
            <span role="status">
              {loading
                ? "Loading positions…"
                : integer(page * ROWS_PER_PAGE + 1) +
                  "–" +
                  integer(page * ROWS_PER_PAGE + visible.length) +
                  " of " +
                  integer(count) +
                  " Safes"}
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
