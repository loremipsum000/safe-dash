import type { Census } from "./census.ts";
import type { MarketHistory } from "./market-history.ts";
import type { Capture, Reserve, ActivitySlice } from "./types.ts";
import type { Anchor } from "./discovery.ts";

// The release and live publishers use the same JSON envelopes. Check the
// fields used for selection and arithmetic before caching an entire report.
function count(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}
function validAnchor(head: Anchor | undefined) {
  return (
    head &&
    count(head.first) &&
    count(head.last) &&
    head.first <= head.last &&
    count(head.time) &&
    typeof head.hash === "string" &&
    head.hash.startsWith("0x") &&
    typeof head.firstHash === "string" &&
    head.firstHash.startsWith("0x")
  );
}
function validReserves(entries: Reserve[]) {
  return (
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.every(
      (r) =>
        r &&
        count(r.id) &&
        count(r.decimals) &&
        r.decimals <= 255 &&
        typeof r.symbol === "string" &&
        r.symbol.length > 0 &&
        typeof r.address === "string" &&
        /^0x[0-9a-f]{40}$/i.test(r.address) &&
        (r.price === null || (typeof r.price === "string" && /^\d+$/.test(r.price))),
    ) &&
    new Set(entries.map((r) => r.id)).size === entries.length
  );
}
function validSlices(slices: ActivitySlice[]) {
  return (
    Array.isArray(slices) &&
    slices.every(
      (s) =>
        s &&
        count(s.start) &&
        s.counts &&
        typeof s.counts === "object" &&
        Object.values(s.counts).every(count),
    )
  );
}

export function parseMarket(body: unknown): MarketHistory {
  const report = JSON.parse(String(body)) as MarketHistory & { counts?: Record<string, number> };
  // Older published reports used "counts" for distinct addresses, not events.
  if (report?.counts && !report.addressCounts) report.addressCounts = report.counts;
  if (
    !validAnchor(report?.head) ||
    !validReserves(report.reserves) ||
    !count(report.total) ||
    !count(report.addresses) ||
    !count(report.verified) ||
    report.verified > report.addresses ||
    report.addressCounts?.All !== report.addresses ||
    !Object.values(report.addressCounts).every(count) ||
    !validSlices(report.dailySlices) ||
    !validSlices(report.hourlySlices)
  )
    throw Error("Invalid market snapshot");
  return report;
}

export function parseCensus(body: unknown): Census {
  const report = JSON.parse(String(body), (key, value) =>
    (key === "total" || key === "value") && typeof value === "string" ? BigInt(value) : value,
  ) as Census;
  if (
    !validAnchor(report?.head) ||
    !validReserves(report.reserves) ||
    !count(report.total) ||
    !count(report.participants) ||
    !count(report.open) ||
    report.open > report.total ||
    report.participants > report.total ||
    report.point?.timestamp !== report.head.time ||
    !count(report.point.borrowers) ||
    report.point.borrowers > report.open ||
    !Number.isFinite(report.point.collateral) ||
    !Number.isFinite(report.point.debt) ||
    !Array.isArray(report.distribution) ||
    ![report.exposure?.collateral, report.exposure?.debt].every(
      (side) =>
        typeof side?.total === "bigint" &&
        Array.isArray(side.rows) &&
        side.rows.every((row) => typeof row?.value === "bigint" && count(row.reserve?.id)),
    )
  )
    throw Error("Invalid positions snapshot");
  return report;
}

export function parseCapture(body: unknown): Capture {
  const capture = JSON.parse(String(body)) as Capture;
  if (
    !capture ||
    (capture.mode !== "sample" && capture.mode !== "indexed") ||
    !count(capture.block) ||
    !count(capture.timestamp) ||
    typeof capture.blockHash !== "string" ||
    !validReserves(capture.reserves) ||
    !Array.isArray(capture.positions) ||
    !Array.isArray(capture.missingPositions) ||
    !Array.isArray(capture.recentReceipts) ||
    !validSlices(capture.dailySlices) ||
    !validSlices(capture.shortSlices) ||
    (capture.hourlySlices !== undefined && !validSlices(capture.hourlySlices)) ||
    !Array.isArray(capture.windows) ||
    !capture.windows.every(
      (w) =>
        w && count(w.fromBlock) && count(w.toBlock) && w.fromBlock <= w.toBlock && Array.isArray(w.kinds),
    )
  )
    throw Error("Invalid account capture");
  return capture;
}
