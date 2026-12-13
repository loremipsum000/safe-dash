import { activityWindow, netDeposits, type ActivityRange } from "./activity.ts";
import { COLLATERAL_DECIMALS, dateLabel, dateTimeLabel, timeLabel } from "./domain.ts";
import { activityKinds, type ActivityKind, type ActivitySlice, type Capture } from "./types.ts";

type ChartSeries = Pick<Capture, "timestamp" | "dailySlices" | "windows"> & { hourlySlices: ActivitySlice[] };

// Clip to the first and last covered buckets. A gap between them must still
// occupy space on the axis so it cannot be mistaken for an adjacent reading.
export function activityChart(
  capture: ChartSeries,
  range: ActivityRange,
  kind: ActivityKind | "all",
  since?: number,
) {
  const { timestamp, windows } = capture;
  const isIntraday = range === "24h";
  const { from: cutoff, to, interval } = activityWindow(timestamp, range, since);
  const displayKinds: readonly ActivityKind[] = kind === "all" ? activityKinds : [kind];
  const series = isIntraday ? capture.hourlySlices : capture.dailySlices;
  const requestedSlices = series.filter((slice) => slice.start + interval > cutoff && slice.start < to);

  function overlaps(slice: ActivitySlice, window: Capture["windows"][number]): boolean {
    return (
      window.to >= Math.max(cutoff, slice.start) &&
      window.from < Math.min(timestamp + 1, slice.start + interval)
    );
  }
  function covered(slice: ActivitySlice, target: ActivityKind): boolean {
    return windows.some((window) => window.kinds.includes(target) && overlaps(slice, window));
  }
  const netFor = (period: ActivitySlice[]) =>
    period.every((slice) => covered(slice, "supply") && covered(slice, "withdraw"))
      ? netDeposits(period)
      : null;
  const hasCoverage = (slice: ActivitySlice) => displayKinds.some((type) => covered(slice, type));
  const coverageStart = requestedSlices.findIndex(hasCoverage);
  const coverageEnd = requestedSlices.findLastIndex(hasCoverage);
  const slices = coverageStart === -1 ? [] : requestedSlices.slice(coverageStart, coverageEnd + 1);
  const displayedStart = slices[0]
    ? Math.max(
        cutoff,
        slices[0].start,
        Math.min(
          ...windows
            .filter(
              (window) =>
                displayKinds.some((kind) => window.kinds.includes(kind)) && overlaps(slices[0], window),
            )
            .map((window) => window.from),
        ),
      )
    : cutoff;
  // Convert once. Rounding the raw integer before division can turn $12 into
  // 12.000000000000002 and make the axis jump an entire grid interval.
  const getValue = (slice: ActivitySlice, type: ActivityKind) =>
    Number((slice.usd?.[type] ?? "0") + "e-" + COLLATERAL_DECIMALS);
  const getTotal = (slice: ActivitySlice) =>
    displayKinds.reduce((total, type) => total + getValue(slice, type), 0);
  const maximum = Math.max(0, ...slices.map(getTotal));
  const roughStep = Math.max(0.01, maximum / 4);
  const unit = 10 ** Math.floor(Math.log10(roughStep));
  const scale = maximum > 0 ? Math.ceil(roughStep / unit) * unit * 4 : 1;
  const tickLabel = (start: number) => (isIntraday ? timeLabel : dateLabel)(start + interval - 1);
  const bucketLabel = (start: number) => {
    const first = Math.max(since ?? 0, start, displayedStart);
    const last = start + interval - 1;
    const endLabel = dateLabel(first) === dateLabel(last) ? timeLabel(last) : dateTimeLabel(last);
    return dateTimeLabel(first) + " – " + endLabel + " UTC";
  };
  const tickCount = Math.min(7, slices.length);
  const tickIndices = Array.from({ length: tickCount }, (_, index) =>
    Math.round((index * (slices.length - 1)) / Math.max(1, tickCount - 1)),
  );
  return {
    kind,
    netFor,
    cutoff,
    to,
    isIntraday,
    displayKinds,
    slices,
    hasCoverage,
    covered,
    displayedStart,
    getValue,
    getTotal,
    scale,
    tickLabel,
    bucketLabel,
    tickIndices,
  };
}
