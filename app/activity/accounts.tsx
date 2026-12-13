"use client";

import { AnalyticsToolbar, AnalyticsSelect, useTableFilters } from "../components/analytics-toolbar";
import { ArrowDown, ArrowUp } from "lucide-react";
import { dateTimeLabel, integer } from "@/lib/domain";
import { money } from "@/lib/portfolio";
import type { directoryPage } from "@/lib/market-history";
import { TableAddress } from "../components/safe-label";
import { EmptyState } from "../components/ui";

const columns = {
  supply: "Supplied",
  withdraw: "Withdrawn",
  borrow: "Borrowed",
  repay: "Repaid",
  liquidation: "Liquidated",
  volume: "Volume",
  events: "Events",
  last: "Last active",
};
export function Accounts({
  rows,
  count,
  sort,
  asc,
  page,
  size,
  factory,
  deployed,
  activeSafes,
}: ReturnType<typeof directoryPage> & { activeSafes?: number }) {
  const { params, pending, change } = useTableFilters();
  const query = params.get("q") || "";
  return (
    <section className="panel analytics-panel whales market-directory" aria-busy={pending}>
      <AnalyticsToolbar
        title={deployed ? "Deployed Safes" : "Active addresses"}
        label="accounts"
        page={page}
        count={count}
        size={size}
        onPage={(n) => change({ page: String(n) })}
      >
        <AnalyticsSelect
          label="Account filter"
          value={params.get("scope") === "deployed" && !deployed ? "verified" : params.get("scope") || ""}
          change={(scope) => {
            change(scope === "deployed" ? { scope, kind: "all", sort: "", dir: "" } : { scope });
          }}
        >
          <option value="">All addresses</option>
          <option value="verified">Verified Safes</option>
          {factory && <option value="deployed">All deployed Safes</option>}
          <option value="large">$100K+ by action</option>
        </AnalyticsSelect>
      </AnalyticsToolbar>
      <div className="table-scroll">
        <table className="data-table">
          <colgroup>
            <col className="address-column" />
            <col span={6} />
            <col className="events-column" />
            <col className="last-active-column" />
          </colgroup>
          <thead>
            <tr>
              <th>Address</th>
              {Object.entries(columns).map(([key, title]) => (
                <th
                  key={key}
                  className="numeric"
                  aria-sort={sort === key ? (asc ? "ascending" : "descending") : "none"}
                >
                  <button
                    className="table-sort"
                    onClick={() => change({ sort: key, dir: sort === key && !asc ? "asc" : "desc" })}
                  >
                    {sort === key && (asc ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
                    {title}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.address}>
                <td>
                  <TableAddress address={row.address} external={!row.verified} />
                </td>
                {!row.events ? (
                  <td colSpan={6} className="muted">
                    No lending activity in this period
                  </td>
                ) : (
                  (["supply", "withdraw", "borrow", "repay", "liquidation", "volume"] as const).map((key) => (
                    <td className={"numeric" + (key === "volume" ? " gross" : "")} key={key}>
                      {row[key] ? money(row[key]) : <span className="muted">—</span>}
                    </td>
                  ))
                )}
                <td className="numeric">{integer(row.events)}</td>
                <td
                  className="numeric muted"
                  title={
                    row.events
                      ? "First active in period · " + dateTimeLabel(row.first) + " UTC"
                      : "No activity in this period"
                  }
                >
                  {row.events ? dateTimeLabel(row.last) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!count && (
        <EmptyState title="No matching accounts">
          <button
            className="text-button"
            onClick={() => {
              change({ scope: "", q: "" });
            }}
          >
            Clear filters
          </button>
        </EmptyState>
      )}
      <p className="whale-caption">
        {deployed && factory && (
          <>
            {activeSafes !== undefined && !query ? (
              <>
                {integer(activeSafes)} active · {integer(factory.total - activeSafes)} with no lending
                activity
              </>
            ) : (
              "Includes Safes with no activity"
            )}
            {" · "}Factory block {integer(factory.block)}
            {sort === "ordinal" ? " · Newest first" : ""}
            {" · "}
          </>
        )}
        {params.get("scope") === "large"
          ? "At least $100K supplied, withdrawn, borrowed or repaid in the period · "
          : ""}
        All actions per address · USD at closing prices · Times in UTC
      </p>
    </section>
  );
}
