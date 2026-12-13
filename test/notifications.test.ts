import assert from "node:assert/strict";
import { temporaryDirectory } from "./helpers.ts";
import { join } from "node:path";
import test from "node:test";
import seed from "../data/seed.json" with { type: "json" };
import { notificationFeed, openMonitor } from "../lib/monitor.ts";
import { detectPositions, detectTransactions, meetsMinimum } from "../lib/notifications.ts";
import { safeReceipts, readActivitySeries } from "../lib/activity-receipts.ts";
import { rollingActivity, sortByAmount } from "../lib/activity.ts";
import { safeSeries } from "../lib/position-history.ts";
import type { Capture, DailyPositions, MarketEvent, Reserve } from "../lib/types.ts";

const c = seed as Capture;
const day = 86400;
const asset: Reserve = { ...c.reserves[0], price: "100000000", decimals: 6 };
const receipt: MarketEvent = {
  ...c.recentReceipts[0],
  kind: "withdraw",
  reserveId: asset.id,
  amount: "15000000000",
};

test("screen per Safe, transaction and action, keeping even small or unpriced liquidations", () => {
  const movements = detectTransactions(
    [
      receipt,
      { ...receipt, logIndex: 12, amount: "10000000000" },
      { ...receipt, safe: "0x11" },
      { ...receipt, kind: "borrow" },
      { ...receipt, kind: "repay" },
      { ...receipt, transaction: "0x112" },
      { ...receipt, amount: "24999999999", transaction: "0x113" },
      { ...receipt, kind: "liquidation", amount: "1", reserveId: 1234 },
    ],
    [asset],
  );
  assert.equal(movements.length, 2);
  assert.equal(movements[0].usd, 25000);
  assert.equal(movements[0].matchedLevel, 25000);
  assert.equal(movements[0].assets[0].amount, "25000000000");
  assert.equal(movements[1].usd, null);
  assert.equal(
    detectTransactions([{ ...receipt, amount: "50000000000" }], [{ ...asset, price: null }]).length,
    0,
  );
});

function sample(i: number, debt: number, collateral: number, hf: number | null = null): DailyPositions {
  return {
    timestamp: c.timestamp + day * i,
    block: c.block + i * 43200,
    blockHash: c.blockHash,
    positions: [
      {
        ...c.positions[0],
        debt: String(BigInt(debt) * 10n ** 53n),
        collateral: String(BigInt(collateral) * 10n ** 26n),
        healthFactor: hf === null ? null : String(BigInt(hf) * 10n ** 16n),
      },
    ],
  };
}
test("a drop requires a prior high, respects the strict lower limit and re-arms separately", () => {
  const changes = detectPositions([
    sample(0, 100000, 200000),
    sample(1, 10000, 5000),
    sample(2, 9999, 100),
    sample(3, 10, 10),
    sample(4, 200000, 90000),
    sample(5, 0, 50),
  ]);
  assert.deepEqual(
    changes.map((r) => r.kind === "drop" && [r.metric, r.peak, r.value]),
    [
      ["collateral", 200000, 5000],
      ["debt", 100000, 9999],
      ["debt", 200000, 0],
    ],
  );
});
test("threshold crossings exclude gaps, repeated warnings and periods with no debt", () => {
  const changes = detectPositions([
    sample(0, 100, 200, 110),
    sample(1, 100, 200, 109),
    sample(2, 100, 200, 102),
    sample(3, 100, 200, 99),
    sample(4, 0, 200),
    sample(5, 100, 200, 109),
    sample(7, 100, 200, 99),
  ]);
  assert.deepEqual(
    changes.map((r) => r.timestamp),
    [c.timestamp + day, c.timestamp + day * 3],
  );
});
test("the packaged 90 days reconcile across seven categories including supplies", () => {
  const { events, end, observations } = notificationFeed(c, ":memory:");
  const rows = events.filter(
    (row) => !("usd" in row) || row.kind === "liquidation" || row.matchedLevel >= 50000,
  );
  assert.equal(end, c.timestamp);
  assert.equal(observations, 91);
  assert.equal(rows.length, 214);
  assert.ok(rows.every((r, i) => !i || r.timestamp <= rows[i - 1].timestamp));
  assert.deepEqual(
    ["supply", "withdraw", "borrow", "repay", "liquidation", "drop", "health"].map(
      (kind) => rows.filter((r) => r.kind === kind).length,
    ),
    [90, 79, 17, 14, 6, 4, 4],
  );
  assert.ok(
    rows.some((r) => r.kind === "drop" && Math.round(r.peak) === 789291 && Math.round(r.value) === 66),
  );
});
test("monitor checkpoints resume safely and match a specific capture and cohort", (t) => {
  const dir = temporaryDirectory(t);
  const file = join(dir, "signals.sqlite");
  const db = openMonitor(c, file);
  const before = db.read();
  assert.equal(before.hash, c.blockHash);
  const next = { ...before, block: before.block + 1, timestamp: before.timestamp + 2, hash: "0x124" };
  const [event] = detectTransactions(
    [{ ...receipt, block: next.block, timestamp: next.timestamp, amount: "99999999999" }],
    [asset],
  );
  db.save(before, next, [event, event], []);
  assert.throws(() => db.save(before, next, [], []));
  db.close();
  const saved = openMonitor(c, file);
  assert.deepEqual(saved.read(), next);
  assert.deepEqual(saved.extra().events, [event]);
  saved.close();
  const changed = openMonitor({ ...c, positions: c.positions.slice(1) }, file);
  assert.equal(changed.read().block, c.block);
  assert.deepEqual(changed.extra().events, []);
  changed.close();
});
test("liquidation profiles are unique per interval including captures without cached addresses", () => {
  const legacy = { ...c, dailySlices: c.dailySlices.map((s) => ({ ...s, liquidatedSafes: undefined })) };
  const { dailySlices } = readActivitySeries(legacy);
  const bins = dailySlices.filter((d) => d.counts.liquidation);
  assert.deepEqual(
    bins.map((b) => b.liquidatedSafes?.length),
    [1, 3],
  );
  assert.ok(bins[1].liquidatedSafes?.includes("0xf5b64197c78503125040755580cd45d737e082a4"));
});
test("Safe charts count the full selection and sort before pagination", () => {
  const safe = "0xe669a019e08d93635c830b7c07a4bdc3474a6372";
  const rows = safeReceipts(c, safe).filter((e) => e.kind === "borrow");
  const { dailySlices } = rollingActivity(rows, c.reserves, c.windows[0].from, c.timestamp);
  assert.equal(
    dailySlices.reduce((total, x) => total + (x.counts.borrow ?? 0), 0),
    137,
  );
  const sorted = sortByAmount(rows, c.reserves, "desc");
  assert.equal(sorted[0].amount, "350000000000");
  assert.equal(sortByAmount(rows, c.reserves, "asc")[0].amount, sorted.at(-1)?.amount);
  assert.equal(sortByAmount(rows, c.reserves, "newest")[0], rows[0]);
  const h = safeSeries(c, "0xf5b64197c78503125040755580cd45d737e082a4");
  assert.equal(h.at(-1)?.health, null);
  assert.equal(h.at(-1)?.debt, 0);
  assert.equal(Math.round(Math.max(...h.map((x) => x.debt ?? 0))), 265);
});

test("minimum filters actual USD changes including peak to remaining debt", () => {
  const { events } = notificationFeed(c, ":memory:");
  const rows = events.filter((e) => meetsMinimum(e, 250000));
  assert.equal(rows.filter((e) => e.kind === "drop").length, 3);
  assert.ok(
    rows.every((e) =>
      e.kind === "drop" ? e.peak - e.value >= 250000 : e.kind !== "health" && (e.usd ?? 0) >= 250000,
    ),
  );
  assert.ok(events.every((e) => meetsMinimum(e, 0)));
});

test("a selected USD minimum applies to liquidations, while All events includes every size", () => {
  const [small,large] = detectTransactions([
    {...receipt,kind:"liquidation",amount:"5000000000"},
    {...receipt,kind:"liquidation",amount:"25000000000",transaction:"0x11"},
  ],[asset]);
  assert.ok(meetsMinimum(small,0));
  assert.ok(!meetsMinimum(small,25000));
  assert.ok(meetsMinimum(large,25000));
});
