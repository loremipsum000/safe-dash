import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { portfolio } from "./portfolio.ts";
import type { Address, Capture, DailyPositions } from "./types.ts";

type History = { blockHash: string; points: DailyPositions[]; hourly?: DailyPositions[] };
let bundled: History | undefined;

// Never splice a different cohort or a newer index into the reference series.
export function positionSeries(capture: Capture, hourly = false): DailyPositions[] {
  const samples: DailyPositions[] = [];
  if (capture.mode === "sample") {
    const file = join(process.cwd(), "data", "position-history.json.gz");
    if (!bundled && existsSync(file)) bundled = JSON.parse(gunzipSync(readFileSync(file)).toString()) as History;
    if (bundled?.blockHash === capture.blockHash)
      samples.push(...(hourly ? (bundled.hourly ?? []) : bundled.points));
  } else {
    samples.push(...((hourly ? capture.hourlyHistory : capture.history) ?? []));
  }
  const step = hourly ? 3600 : 86_400;
  if (hourly ? samples.length !== 24 : ![30, 90].includes(samples.length)) return [capture];
  const cohort = new Set(capture.positions.map((p) => p.address));
  if (
    !samples.every(
      (sample, index) =>
        sample.timestamp === capture.timestamp - (samples.length - index) * step &&
        sample.positions.length === cohort.size &&
        new Set(sample.positions.map((p) => p.address)).size === cohort.size &&
        sample.positions.every((p) => cohort.has(p.address)),
    )
  )
    return [capture];
  return [...samples, capture];
}

export function portfolioSeries(capture: Capture, hourly = false) {
  return positionSeries(capture, hourly).map((day) => ({ timestamp: day.timestamp, ...portfolio(day.positions) }));
}

export function safeSeries(capture: Capture, address: Address) {
  return positionSeries(capture).map((day) => {
    const entry = day.positions.find((p) => p.address === address);
    return {
      timestamp: day.timestamp,
      debt: entry ? Number(entry.debt) / 1e53 : null,
      health: entry?.healthFactor ? Number(entry.healthFactor) / 1e18 : null,
    };
  });
}
