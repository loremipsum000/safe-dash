import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { activityWindow, rollingActivity, sortByAmount } from "./activity.ts";
import { minimumAmounts } from "./receipt-schema.ts";
import { ROWS_PER_PAGE } from "./domain.ts";
import { indexedActivityHistory, readIndexedActivityReceipts, readSafeActivity } from "./store.ts";
import {
  activityKinds,
  type ActivityReceiptPage,
  type ActivityReceiptQuery,
  type Capture,
  type MarketEvent,
} from "./types.ts";

type BundledReceipts = Pick<Capture, "block" | "blockHash"> & { events: MarketEvent[] };
let bundled:
  | (Omit<BundledReceipts, "events"> & { byKind: Map<ActivityReceiptQuery["kind"], MarketEvent[]> })
  | undefined;

function bundledReceipts(capture: Capture) {
  if (!bundled) {
    const path = join(process.cwd(), "data", "activity-receipts.json.gz");
    const { block, blockHash, events } = JSON.parse(
      gunzipSync(readFileSync(path)).toString("utf8"),
    ) as BundledReceipts;
    const byKind = new Map<ActivityReceiptQuery["kind"], MarketEvent[]>([["all", events]]);
    for (const kind of activityKinds)
      byKind.set(
        kind,
        events.filter((event) => event.kind === kind),
      );
    bundled = { block, blockHash, byKind };
  }
  if (bundled.block !== capture.block || bundled.blockHash !== capture.blockHash) {
    throw new Error("Bundled receipts do not match the capture block.");
  }
  return bundled.byKind;
}

export function captureReceipts(capture: Capture) {
  const from = activityWindow(capture.timestamp, "90D").from;
  return capture.mode === "indexed"
    ? indexedActivityHistory(capture, from)
    : bundledReceipts(capture).get("all")!;
}

export function readActivitySeries(capture: Capture) {
  const { hourlySlices, dailySlices, timestamp } = capture;
  const end = timestamp + 1;
  if (
    hourlySlices?.at(-1)?.start === end - 3600 &&
    dailySlices.at(-1)?.start === end - 86_400 &&
    [...hourlySlices, ...dailySlices].every(
      (bin) =>
        (!bin.counts.liquidation || bin.liquidatedSafes) &&
        (!Object.keys(bin.pricedCounts ?? {}).length ||
          (bin.largest && Object.values(bin.largest).every((tx) => tx.safes?.length))),
    )
  ) {
    return { hourlySlices, dailySlices };
  }
  // Older captures lack rolling ranges or the per-action leading transaction. Rebuild both from the logs.
  const from = Math.max(
    activityWindow(timestamp, "90D").from,
    Math.min(...capture.windows.map((window) => window.from)),
  );
  if (from >= end) return { hourlySlices: [], dailySlices: [] };
  const events =
    capture.mode === "indexed" ? indexedActivityHistory(capture, from) : bundledReceipts(capture).get("all")!;
  return rollingActivity(events, capture.reserves, from, timestamp);
}

// Receipts are sorted newest first. Return the first row strictly before the boundary.
function firstBefore(events: MarketEvent[], timestamp: number) {
  let start = 0;
  let end = events.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (events[middle].timestamp < timestamp) end = middle;
    else start = middle + 1;
  }
  return start;
}

export function readActivityReceipts(capture: Capture, query: ActivityReceiptQuery): ActivityReceiptPage {
  const from = Math.max(query.from, activityWindow(capture.timestamp, "90D").from);
  const to = Math.min(query.to, capture.timestamp + 1);
  if (from >= to) return { events: [], total: 0, page: 0 };
  if (capture.mode === "indexed") return readIndexedActivityReceipts(capture, { ...query, from, to });

  const events = bundledReceipts(capture).get(query.kind) ?? [];
  const start = firstBefore(events, to);
  const end = firstBefore(events, from);
  if (query.min) {
    const floors = minimumAmounts(capture.reserves, query.min);
    const sorted = query.sort === "asc" || query.sort === "desc";
    const matches: MarketEvent[] = [];
    let total = 0;
    for (let i = start; i < end; i++) {
      const event = events[i];
      const minimum = floors.get(event.reserveId);
      if (minimum === undefined || BigInt(event.amount) < minimum) continue;
      // Keep at most one chronological page, including the last page
      // when a stale URL requests a page beyond the filtered result.
      if (sorted) matches.push(event);
      else if (Math.floor(total / ROWS_PER_PAGE) <= query.page) {
        if (total % ROWS_PER_PAGE === 0) matches.length = 0;
        matches.push(event);
      }
      total++;
    }
    const page = Math.min(query.page, Math.max(0, Math.ceil(total / ROWS_PER_PAGE) - 1));
    if (!sorted) return { page, total, events: matches };
    const ranked = sortByAmount(matches, capture.reserves, query.sort!);
    return { page, total, events: ranked.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE) };
  }
  const total = end - start;
  const page = Math.min(query.page, Math.max(0, Math.ceil(total / ROWS_PER_PAGE) - 1));
  if (query.sort === "asc" || query.sort === "desc") {
    const ranked = sortByAmount(events.slice(start, end), capture.reserves, query.sort);
    const rows = ranked.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE);
    return { events: rows, total, page };
  }
  const offset = start + page * ROWS_PER_PAGE;
  return { events: events.slice(offset, Math.min(end, offset + ROWS_PER_PAGE)), total, page };
}

export function safeReceipts(capture: Capture, address: MarketEvent["safe"]) {
  if (capture.mode === "indexed") return readSafeActivity(address, capture);
  return bundledReceipts(capture)
    .get("all")!
    .filter((event) => event.safe === address);
}
