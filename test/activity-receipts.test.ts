import assert from "node:assert/strict";
import test from "node:test";
import bundledCapture from "../data/seed.json" with { type: "json" };
import { activityWindow, sumActivity } from "../lib/activity.ts";
import { readActivityReceipts } from "../lib/activity-receipts.ts";
import { ROWS_PER_PAGE, WAD } from "../lib/domain.ts";
import { activityKinds, type ActivityReceiptQuery, type Capture, type MarketEvent } from "../lib/types.ts";

const capture = bundledCapture as Capture;

test("the 90D chart and paginated receipts have the same coverage", () => {
  const query: ActivityReceiptQuery = { from: capture.windows[0].from, to: capture.timestamp + 1, kind: "all", page: 0 };
  const first = readActivityReceipts(capture, query);
  assert.equal(first.total, sumActivity(capture.dailySlices).events);
  assert.equal(first.events.length, ROWS_PER_PAGE);
  assert.equal(first.events[0].timestamp, capture.timestamp);

  const second = readActivityReceipts(capture, { ...query, page: 1 });
  assert.equal(second.page, 1);
  const preceding = first.events.at(-1)!;
  const following = second.events[0];
  assert.ok(preceding.block > following.block || preceding.block === following.block && preceding.logIndex > following.logIndex);

  const last = readActivityReceipts(capture, { ...query, page: first.total });
  assert.equal(last.page, Math.ceil(first.total / ROWS_PER_PAGE) - 1);
  assert.equal(last.events.length, first.total - ROWS_PER_PAGE * last.page);
  assert.ok(last.events.at(-1)!.timestamp < query.from + 86_400);
});

test("historical bars return receipts by action and by exact interval boundaries", () => {
  const from = capture.timestamp + 1 - 11 * 86_400;
  const query: ActivityReceiptQuery = { from, to: from + 86_400, kind: "borrow", page: 0 };
  const selected = readActivityReceipts(capture, query);
  const date = capture.dailySlices.find(slice => slice.start === from)!;
  assert.ok(selected.total > 0);
  assert.equal(selected.total, date.counts.borrow);
  assert.ok(selected.events.every(event => event.kind === "borrow" && event.timestamp >= query.from && event.timestamp < query.to));

  const boundary = selected.events[0].timestamp;
  const atBoundary = readActivityReceipts(capture, { ...query, from: boundary, to: boundary + 1 });
  const earlier = readActivityReceipts(capture, { ...query, to: boundary });
  assert.ok(atBoundary.total > 0);
  assert.ok(atBoundary.events.every(event => event.timestamp === boundary));
  assert.equal(atBoundary.total + earlier.total, selected.total);
});

test("each timeframe and action agrees with the receipt index for every bar", () => {
  for (const [period, count, duration, events] of [
    ["24h", 24, 3600, 1261], ["7D", 7, 86_400, 7206],
    ["30D", 30, 86_400, 27561], ["90D", 90, 86_400, 68779],
  ] as const) {
    const { from, to, interval } = activityWindow(capture.timestamp, period);
    const series = period === "24h" ? capture.hourlySlices! : capture.dailySlices;
    const bars = series.filter(bar => bar.start >= from);
    assert.equal(bars.length, count);
    assert.equal(interval, duration);
    assert.equal(to - from, count * duration);
    assert.equal(to, capture.timestamp + 1);
    assert.equal(readActivityReceipts(capture, { from, to, kind: "all", page: 0 }).total, events);
    assert.equal(sumActivity(bars).events, events);
    for (const [index, bar] of bars.entries()) {
      assert.equal(bar.start, from + index * duration);
      for (const kind of activityKinds) {
        const page = readActivityReceipts(capture, { from: bar.start, to: bar.start + interval, kind, page: 0 });
        assert.equal(page.total, bar.counts[kind] ?? 0);
      }
    }
  }
});

test("amount sorting compares full token quantities across assets before pagination", () => {
  const reserves = new Map(capture.reserves.map(reserve => [reserve.id, reserve]));
  const units = (event: MarketEvent) => BigInt(event.amount) * WAD / 10n ** BigInt(reserves.get(event.reserveId)!.decimals);
  const query = { ...activityWindow(capture.timestamp, "7D"), kind: "all" as const };
  const sorted = (sort: "asc" | "desc") => [0, 1].flatMap(page => readActivityReceipts(capture, { ...query, sort, page }).events);
  const asc = sorted("asc");
  const desc = sorted("desc");
  for (const rows of [asc, desc]) {
    assert.equal(new Set(rows.map(event => event.transaction + ":" + event.logIndex)).size, ROWS_PER_PAGE * 2);
    assert.ok(rows.every((event, i) => i === 0 || (rows === asc
      ? units(rows[i - 1]) <= units(event) : units(rows[i - 1]) >= units(event))));
  }
  const liquidations = readActivityReceipts(capture, { ...query, kind: "liquidation", page: 0, sort: "desc" });
  assert.equal(liquidations.events[0].reserveId, 3);
  assert.ok(liquidations.events.every((event, i, rows) => i === 0 || units(rows[i - 1]) >= units(event)));
});
