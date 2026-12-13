"use client";

import { memo, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { ActivityReceiptPage, ActivityReceiptQuery, ReceiptSort, Reserve } from "@/lib/types";
import { AnalyticsToolbar } from "./analytics-toolbar";
import { EventFilter } from "./size-filter";
import { ROWS_PER_PAGE } from "@/lib/domain";
import { EventTable } from "./event-table";
import { EmptyState } from "./ui";

type ActivityReceiptsProps = Omit<ActivityReceiptQuery, "page" | "sort"> & {
  block: number;
  reserves: Reserve[];
  initial?: ActivityReceiptPage;
  empty: ReactNode;
  sort: ReceiptSort;
  onSort: (sort: ReceiptSort) => void;
  expectedCount: number;
  indexed?: boolean;
  search: string;
};

export const ActivityReceipts = memo(function ActivityReceipts({
  block,
  min = 0,
  from,
  to,
  kind,
  reserves,
  initial,
  empty,
  sort,
  onSort,
  expectedCount,
  indexed,
  search,
}: ActivityReceiptsProps) {
  const router = useRouter();
  // Keep the toolbar mounted across size changes so focus and its selection
  // indicator survive. A different filter always starts on the first page.
  const [cursor, setCursor] = useState({ search, min, page: 0 });
  if (cursor.search !== search || cursor.min !== min) setCursor({ search, min, page: 0 });
  const page = cursor.page;
  const setPage = (page: number) => setCursor({ search, min, page });
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    query: string;
    attempt: number;
    receipts: ActivityReceiptPage | "stale" | null;
  }>();
  const query = new URLSearchParams({
    q: search,
    min: String(min),
    from: String(from),
    to: String(to),
    kind,
    page: String(page),
    block: String(block),
    sort,
    source: indexed ? "market" : "sample",
  }).toString();
  const firstPage = page === 0 && sort === "newest" ? initial : undefined;

  useEffect(() => {
    if (firstPage || !expectedCount) return;
    const request = new AbortController();
    fetch("/api/activity/receipts?" + query, { signal: request.signal })
      .then(async (result) => {
        if (result.status === 409) return "stale" as const;
        if (!result.ok) throw new Error("Could not load receipts");
        return result.json() as Promise<ActivityReceiptPage>;
      })
      .then((receipts) => {
        if (!request.signal.aborted) setResponse({ query, attempt, receipts });
      })
      .catch(() => {
        if (!request.signal.aborted) setResponse({ query, attempt, receipts: null });
      });
    return () => request.abort();
  }, [query, firstPage, expectedCount, attempt]);

  const current =
    firstPage ?? (response?.query === query && response.attempt === attempt ? response.receipts : undefined);
  if (current === "stale")
    return (
      <EmptyState title="A new snapshot is available">
        <button className="text-button" onClick={() => router.refresh()}>
          Refresh activity
        </button>
      </EmptyState>
    );
  if (current === null)
    return (
      <EmptyState title="Couldn’t load transactions">
        <button className="text-button" onClick={() => setAttempt((current) => current + 1)}>
          Try again
        </button>
      </EmptyState>
    );

  const pagination = {
    kind,
    page: current?.page ?? page,
    total: current?.total ?? expectedCount,
    loading: expectedCount > 0 && current === undefined,
    sort,
    onSort: (value: ReceiptSort) => {
      setPage(0);
      onSort(value);
    },
  };
  return (
    <>
      <AnalyticsToolbar
        title="Lending events"
        label="events"
        count={pagination.total}
        size={ROWS_PER_PAGE}
        page={pagination.page}
        onPage={setPage}
        searchable={indexed}
        loading={pagination.loading}
      >
        {indexed && <EventFilter value={min} />}
      </AnalyticsToolbar>
      <EventTable
        events={current?.events ?? []}
        reserves={reserves}
        empty={search ? "Try a different address or label." : empty}
        pagination={pagination}
      />
    </>
  );
});
