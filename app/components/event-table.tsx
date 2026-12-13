"use client";

import { snapshotMode } from "@/lib/runtime";
import { SafeLink } from "./safe-label";
import { EventSize } from "./event-size";
import { ReceiptFee } from "./receipt-fee";
import { liquidationFees } from "@/lib/liquidation";
import { ArrowDown, ArrowUpDown, ArrowUpRight } from "lucide-react";
import {
  activityLabels,
  dateTimeLabel,
  EXPLORER,
  formatTokens,
  usdValue,
  ROWS_PER_PAGE,
  shortAddress,
} from "@/lib/domain";
import type { ActivityReceiptQuery, MarketEvent, ReceiptSort, Reserve } from "@/lib/types";
import { ActionIcon } from "./action-icon";
import { AssetIcon, EmptyState } from "./ui";

type ReceiptPagination = {
  page: number;
  total: number;
  loading: boolean;
  kind: ActivityReceiptQuery["kind"];
  sort: ReceiptSort;
  onSort: (sort: ReceiptSort) => void;
};

function ReceiptSkeleton({ count, kind }: { count: number; kind: ReceiptPagination["kind"] }) {
  return Array.from({ length: count }, (_, index) => (
    <tr key={index} aria-hidden="true" className="receipt-skeleton">
      <td>
        <span className="action-label">{kind === "all" ? "Supply" : activityLabels[kind]}</span>
      </td>
      <td>
        <span className="skeleton-safe" />
      </td>
      <td>
        <span className="skeleton-time" />
      </td>
      <td>
        <div className="receipt-amounts">
          <div className="asset-amount">
            <span className="asset-icon" />
            <span className="skeleton-value" />
          </div>
          {kind === "liquidation" && (
            <div className="asset-amount amount-caption">
              <span className="asset-icon" />
              <span className="skeleton-value" />
            </div>
          )}
        </div>
      </td>
      <td className="numeric">
        <span className="skeleton-tx" />
      </td>
    </tr>
  ));
}

export function EventTable({
  events,
  reserves,
  showSafe = true,
  empty,
  pagination,
  pageSize,
}: {
  events: MarketEvent[];
  reserves: Reserve[];
  showSafe?: boolean;
  empty?: React.ReactNode;
  pageSize?: number;
  pagination: ReceiptPagination;
}) {
  const page = pagination.page;
  const total = pagination.total;
  const size = pageSize ?? ROWS_PER_PAGE;
  const index = new Map(reserves.map((reserve) => [reserve.id, reserve]));
  const rows = events;
  const rowCount = Math.min(size, total - page * size);
  const sort = pagination.sort ?? "newest";
  const nextSort = sort === "newest" ? "desc" : sort === "desc" ? "asc" : "newest";
  const sortHint =
    nextSort === "newest"
      ? "Restore newest first"
      : "Sort by token amount, " + (nextSort === "desc" ? "largest first" : "smallest first");

  return (
    <>
      <div className="table-scroll" aria-busy={pagination.loading}>
        <table aria-label="Lending events" className="data-table event-table">
          <colgroup>
            <col className="event-action-column" />
            {showSafe && <col className="event-safe-column" />}
            <col className="event-time-column" />
            <col />
            <col className="event-transaction-column" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">
                {snapshotMode && showSafe ? (
                  <span title="The transaction table and export cover the last 24 hours of the market snapshot.">
                    Action · 24h
                  </span>
                ) : (
                  "Action"
                )}
              </th>
              {showSafe && <th scope="col">Account</th>}
              <th scope="col">Time (UTC)</th>
              <th
                scope="col"
                aria-sort={sort === "desc" ? "descending" : sort === "asc" ? "ascending" : "none"}
              >
                <button className="table-sort" title={sortHint} onClick={() => pagination.onSort(nextSort)}>
                  Token amount{" "}
                  {sort === "newest" ? (
                    <ArrowUpDown size={13} aria-hidden="true" />
                  ) : (
                    <ArrowDown
                      className={sort === "asc" ? "sort-ascending" : ""}
                      size={13}
                      aria-hidden="true"
                    />
                  )}
                </button>
              </th>
              <th scope="col" className="numeric">
                Transaction
              </th>
            </tr>
          </thead>
          <tbody>
            {pagination.loading ? (
              <ReceiptSkeleton count={rowCount} kind={pagination.kind} />
            ) : (
              rows.map((event) => (
                <tr key={event.transaction + ":" + event.logIndex}>
                  <td>
                    <span className={"action-label kind-" + event.kind}>
                      <ActionIcon kind={event.kind} />
                      {activityLabels[event.kind]}
                    </span>
                    {event.kind === "liquidation" && <ReceiptFee fees={liquidationFees(event, index)} />}
                  </td>
                  {showSafe && (
                    <td>
                      <SafeLink compact address={event.safe} />
                    </td>
                  )}
                  <td className="event-time">{dateTimeLabel(event.timestamp)}</td>
                  <td>
                    <span className="receipt-amounts">
                      <span
                        className="asset-amount"
                        title={formatTokens(
                          event.amount,
                          index.get(event.reserveId),
                          index.get(event.reserveId)?.decimals,
                        )}
                      >
                        <AssetIcon reserve={index.get(event.reserveId)} />
                        {formatTokens(event.amount, index.get(event.reserveId))}
                        {event.collateral && " repaid"}
                        {showSafe && index.has(event.reserveId) && (
                          <EventSize value={usdValue(event.amount, index.get(event.reserveId)!)} />
                        )}
                      </span>
                      {event.collateral && (
                        <small
                          className="asset-amount amount-caption"
                          title={formatTokens(
                            event.collateral.amount,
                            index.get(event.collateral.reserveId),
                            index.get(event.collateral.reserveId)?.decimals,
                          )}
                        >
                          <AssetIcon reserve={index.get(event.collateral.reserveId)} />
                          {formatTokens(event.collateral.amount, index.get(event.collateral.reserveId))}{" "}
                          removed
                        </small>
                      )}
                    </span>
                  </td>
                  <td className="numeric">
                    <a
                      className="receipt-link"
                      href={EXPLORER + "/tx/" + event.transaction + "#eventlog"}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={"Open transaction " + event.transaction + " on OP Etherscan"}
                    >
                      {shortAddress(event.transaction, 4)} <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {total === 0 && <EmptyState title="No matching transactions">{empty}</EmptyState>}
    </>
  );
}
