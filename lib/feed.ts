import { levels, meetsMinimum, type Notice } from "./notifications.ts";
import type { Address } from "./types.ts";

export const categories = ["supply", "withdraw", "borrow", "repay", "liquidation", "drop", "health"] as const;
const pageSize = 12;
export function pageOfNotices(
  { events, from, end, checked }: { events: Notice[]; from: number; end: number; checked: number },
  params: Record<string, string | undefined>,
  watched: Address[],
  labels: Record<string, string>,
  download = false,
) {
  const floor = levels.find((l) => l === Number(params.min)) ?? 0;
  const type = categories.find((k) => k === params.kind) ?? null;
  const only = params.scope === "watchlist";
  const query = typeof params.q === "string" ? params.q : "";
  const search = query.trim().toLowerCase();
  const duration = Math.max(1, end - from);
  const days = Math.ceil(duration / 86400);
  const bins = Math.min(30, days);
  const histograms = categories.map((kind) => ({
    kind,
    total: 0,
    counts: Array.from({ length: bins }, () => 0),
  }));
  const selected: Notice[] = [];
  for (const event of events) {
    if (!meetsMinimum(event, floor) || (only && !watched.includes(event.safe))) continue;
    if (
      search &&
      !event.safe.includes(search) &&
      !labels[event.safe]?.toLowerCase().includes(search) &&
      !("transaction" in event && event.transaction.includes(search))
    )
      continue;
    const h = histograms[categories.indexOf(event.kind)];
    h.total++;
    h.counts[Math.max(0, Math.min(bins - 1, Math.floor(((event.timestamp - from) * bins) / duration)))]++;
    if (!type || event.kind === type) selected.push(event);
  }
  const index = Math.max(
    0,
    Math.min(Math.floor(Number(params.page) || 0), Math.ceil(selected.length / pageSize) - 1),
  );
  return {
    histograms,
    index,
    count: selected.length,
    selected: download ? selected : selected.slice(index * pageSize, (index + 1) * pageSize),
    pageSize,
    type,
    floor,
    only,
    query,
    days,
    bins,
    duration,
    from,
    end,
    checked,
  };
}
