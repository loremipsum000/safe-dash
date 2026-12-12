import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import sample from "../data/seed.json" with { type: "json" };
import { activityWindow, groupActivity, netDeposits, rollingActivity, sumActivity } from "../lib/activity.ts";
import type { ActivitySlice, Capture, MarketEvent } from "../lib/types.ts";

test("net deposits subtract withdrawals exactly and exclude other lending actions", () => {
  const inflow: ActivitySlice = {
    start: 0,
    counts: { supply: 1, borrow: 1, liquidation: 1 },
    pricedCounts: { supply: 1, liquidation: 1 },
    usd: { supply: "99999999999999999999999999", liquidation: "500" },
  };
  const outflow: ActivitySlice = {
    start: 3600,
    counts: { withdraw: 1, repay: 1 },
    pricedCounts: { withdraw: 1, repay: 1 },
    usd: { withdraw: "100000000000000000000000000", repay: "800" },
  };
  assert.equal(netDeposits([inflow]), 99999999999999999999999999n);
  assert.equal(netDeposits([inflow, outflow]), -1n);
  assert.equal(netDeposits([{ start: 0, counts: {} }]), 0n);
  assert.equal(netDeposits([]), null);
  assert.equal(netDeposits([inflow, { ...outflow, counts: { withdraw: 2 } }]), null);
  assert.equal(netDeposits([{ ...inflow, pricedCounts: {} }, outflow]), null);
});

test("groups long activity histories without changing exact unit or pricing totals", () => {
  const day = 86_400;
  const start = 1_796_860_800;
  const slices: ActivitySlice[] = Array.from({ length: 75 }, (_, index) => ({
    start: start + index * day,
    counts: { borrow: 2, repay: 1 },
    pricedCounts: { borrow: 1, repay: 1 },
    usd: { borrow: "999999999999999999999999999999", repay: "26" },
  }));
  const bars = groupActivity(slices, start, start + 74 * day, 3 * day);

  assert.equal(bars.length, 25);
  assert.equal(bars[1].start, start + 3 * day);
  assert.deepEqual(sumActivity(bars), sumActivity(slices));
  assert.equal(bars[0].counts.borrow, 6);
  assert.equal(bars[0].pricedCounts.borrow, 3);
});

test("the bundled 24h series has exactly 24 whole hours ending at the pinned block", () => {
  const hour = 3600;
  const { hourlySlices, timestamp } = sample;
  const firstHour = timestamp + 1 - 24 * hour;
  assert.equal(hourlySlices.length, 24);
  assert.equal(hourlySlices[0].start, firstHour);
  assert.equal(hourlySlices.at(-1)?.start, timestamp + 1 - hour);
  const total = sumActivity(hourlySlices as ActivitySlice[]);
  assert.equal(total.events, 1261);
  assert.equal(total.priced, total.events);
});

test("rolling intervals count boundary events once and preserve covered zero-volume hours", () => {
  const { timestamp, recentReceipts, reserves } = sample as Capture;
  const { from, to } = activityWindow(timestamp, "24h");
  const events = [from - 1, from, from + 3599, from + 3600, to - 1, to].map((time) => ({
    ...recentReceipts[0],
    timestamp: time,
    kind: "supply" as const,
  }));
  const { hourlySlices } = rollingActivity(events, reserves, from - 1, timestamp);
  assert.equal(hourlySlices[0].counts.supply, 2);
  assert.equal(hourlySlices[1].counts.supply, 1);
  assert.equal(hourlySlices[2].counts.supply, undefined);
  assert.equal(hourlySlices.at(-1)?.counts.supply, 1);
  assert.equal(sumActivity(hourlySlices).events, 4);
});

test("every chart interval matches its underlying receipts including the leading transactions", () => {
  const capture = sample as Capture;
  const { events } = JSON.parse(
    gunzipSync(readFileSync(new URL("../data/activity-receipts.json.gz", import.meta.url))).toString(),
  ) as { events: MarketEvent[] };
  const { hourlySlices, dailySlices } = rollingActivity(
    events,
    capture.reserves,
    capture.windows[0].from,
    capture.timestamp,
  );
  assert.deepEqual(hourlySlices, capture.hourlySlices);
  assert.deepEqual(dailySlices, capture.dailySlices);
  assert.equal(
    dailySlices[53].largest?.withdraw?.transaction,
    "0x7d2bd956c9abb47343046bd903c3e99007cc2f760afe2105f5ad81b72c8012da",
  );
});

test("largest transactions combine logs without crossing an hour or an action", () => {
  const { timestamp, recentReceipts, reserves } = sample as Capture;
  const example = recentReceipts[0];
  const events: MarketEvent[] = [
    { ...example, kind: "withdraw", transaction: "0x01", amount: "1000" },
    { ...example, kind: "withdraw", transaction: "0x02", amount: "1600" },
    { ...example, kind: "withdraw", transaction: "0x01", amount: "700", logIndex: example.logIndex + 1 },
    { ...example, kind: "borrow", transaction: "0x02", amount: "1200", logIndex: example.logIndex + 2 },
    { ...example, kind: "withdraw", transaction: "0x03", amount: "5000", timestamp: timestamp - 3600 },
  ];
  const { hourlySlices, dailySlices } = rollingActivity(events, reserves, timestamp - 3600, timestamp);
  assert.equal(hourlySlices.at(-1)?.largest?.withdraw?.transaction, "0x01");
  assert.equal(hourlySlices.at(-1)?.largest?.borrow?.transaction, "0x02");
  assert.equal(dailySlices.at(-1)?.largest?.withdraw?.transaction, "0x03");
});
