import { fileRevision } from "./snapshot-cache.ts";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { cachePath } from "./discovery.ts";
import { whaleReport } from "./whale-store.ts";
import type { WhaleReport } from "./whales.ts";

export const trendFile = join(cachePath, "trends.json.gz");
// Anchor each selectable change to its exact start. Keep reusable daily
// readings between those dates, even as the end block moves.
export function trendTimes(origin: number, end: number, days: number) {
  const aligned = origin + Math.round((end - origin) / 86400) * 86400;
  return Array.from({ length: days + 1 }, (_, i) => {
    const back = days - i;
    return ([0, 1, 7, 30, days].includes(back) ? end : aligned) - back * 86400;
  });
}
export type Trends = Pick<WhaleReport, "rows" | "days" | "head"> & { source: string; times: number[] };
let cached: { version: string; report: Trends } | undefined;
export function trendReport(): Trends | null {
  const base = whaleReport();
  if (!base) return null;
  if (existsSync(trendFile)) {
    const version = fileRevision(trendFile);
    if (cached?.version !== version)
      cached = { version, report: JSON.parse(gunzipSync(readFileSync(trendFile)).toString()) };
    if (cached.report.source === base.head.hash && cached.report.head.last > base.head.last)
      return cached.report;
  }
  return {
    source: base.head.hash,
    head: base.head,
    days: base.days,
    rows: base.rows,
    times: Array.from({ length: base.days + 1 }, (_, i) => base.head.time - (base.days - i) * 86400),
  };
}
