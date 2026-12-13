import test from "node:test";
import assert from "node:assert/strict";
import { activityChart } from "../lib/activity-chart.ts";
import type { ActivitySlice, Coverage } from "../lib/types.ts";

const start = Date.UTC(2026, 11, 12, 0, 0) / 1000;
const hour = 3600;
const usd = 10n ** 26n;
const hourlySlices: ActivitySlice[] = Array.from({ length: 24 }, (_, i) => ({
  start: start + i * hour,
  counts: {},
}));
const sample = { timestamp: start + 86400 - 1, dailySlices: [], hourlySlices };
function windowAt(index: number, kinds: Coverage["kinds"]): Coverage {
  const from = start + index * hour;
  return { from, to: from + hour - 1, fromBlock: 1 + index * 1800, toBlock: 1800 + index * 1800, kinds };
}

test("unobserved hours between two readings are gaps and omit the net amount", () => {
  const windows = [windowAt(2, ["supply", "withdraw"]), windowAt(4, ["supply", "withdraw"])];
  const chart = activityChart({ ...sample, windows }, "24h", "all");
  assert.deepEqual(
    chart.slices.map((s) => s.start),
    [start + 2 * hour, start + 3 * hour, start + 4 * hour],
  );
  assert.deepEqual(chart.slices.map(chart.hasCoverage), [true, false, true]);
  assert.equal(chart.netFor(chart.slices), null);
  assert.equal(chart.netFor([chart.slices[0]]), 0n);
  assert.equal(chart.displayedStart, start + 2 * hour);
  assert.match(chart.bucketLabel(chart.displayedStart), /02:00 – 02:59 UTC$/);
  assert.equal(activityChart({ ...sample, windows }, "24h", "borrow").slices.length, 0);
});

test("partial first hours start at the observed minute and require both sides for net deposits", () => {
  const first: ActivitySlice = {
    start,
    counts: { supply: 1, withdraw: 1 },
    pricedCounts: { supply: 1, withdraw: 1 },
    usd: { supply: String(12n * usd), withdraw: String(5n * usd) },
  };
  const input = { ...sample, hourlySlices: [first] };
  const supply = { ...windowAt(0, ["supply"]), from: start + 5 * 60 };
  const chart = activityChart({ ...input, windows: [supply] }, "24h", "supply");
  assert.match(chart.bucketLabel(start), /00:05 – 00:59 UTC$/);
  assert.equal(chart.netFor(chart.slices), null);
  assert.equal(chart.getTotal(first), 12);
  assert.equal(chart.scale, 12);
  const both = activityChart({ ...input, windows: [supply, windowAt(0, ["withdraw"])] }, "24h", "all");
  assert.equal(both.getTotal(first), 17);
  assert.equal(both.netFor(both.slices), 7n * usd);
  assert.equal(both.netFor([{ ...first, pricedCounts: { withdraw: 1 } }]), null);
});
