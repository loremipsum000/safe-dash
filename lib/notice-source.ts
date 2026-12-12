import { readCensus, censusChanges } from "./census.ts";
import { notificationFeed } from "./monitor.ts";
import { whaleReport } from "./whale-store.ts";
import { readCapture } from "./store.ts";
export function noticeSource(capture = readCapture(), report = whaleReport(), census = readCensus()) {
  const source = notificationFeed(capture, undefined, report);
  if (census?.since) {
    const changes = censusChanges().filter((e) => e.timestamp > source.from && e.timestamp <= source.end);
    // Keep earlier daily peaks until the full scan has seen the same exit.
    const exits = new Set(changes.flatMap((e) => (e.kind === "drop" ? [e.safe + e.metric] : [])));
    source.events = source.events.filter((row) => {
      if (row.timestamp <= census.since || row.timestamp > census.head.time) return true;
      if (row.kind === "health") return false;
      if (row.kind === "drop") return row.peakTime < census.since && !exits.has(row.safe + row.metric);
      return true;
    });
    source.events.push(...changes);
    source.events.sort((a, b) => b.timestamp - a.timestamp || a.safe.localeCompare(b.safe));
  }
  return source;
}
