import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import seed from "../data/seed.json" with { type: "json" };
import { readActivityReceipts, safeReceipts } from "../lib/activity-receipts.ts";
import { activityWindow } from "../lib/activity.ts";
import { NEAR, WAD } from "../lib/domain.ts";
import { readLabels, storeLabel } from "../lib/labels.ts";
import { feeTotals, feeUsd, liquidationFees } from "../lib/liquidation.ts";
import { assetBreakdown, bandOf, bands, compact, exposureSlices, portfolio } from "../lib/portfolio.ts";
import { portfolioSeries, safeSeries } from "../lib/position-history.ts";
import { tokenMarket } from "../lib/token-markets.ts";
import type { Capture } from "../lib/types.ts";

const capture = seed as Capture;

test("the exposure ring has five individual leaders and groups only the remainder", () => {
  const { rows, total } = assetBreakdown(capture.positions, capture.reserves, "collateral");
  const slices = exposureSlices(rows, total);
  assert.equal(slices.length, 6);
  assert.deepEqual(slices.slice(0, 5).map((s) => s.label), rows.slice(0, 5).map((r) => r.reserve.symbol));
  assert.equal(slices[5].label, "Other");
  assert.equal(slices[5].value, rows.slice(5).reduce((sum, r) => sum + r.value, 0n));
  assert.equal(slices.reduce((sum, s) => sum + s.value, 0n), total);
  assert.ok(Math.abs(slices[5].offset + slices[5].share - 100) < 1e-10);
  const debt = assetBreakdown(capture.positions, capture.reserves, "debt");
  assert.equal(exposureSlices(debt.rows, debt.total).length, 4);
  assert.deepEqual(exposureSlices([], 0n), []);
});
const address = "0xbb8bb28eebf44bcfae94b3dea078f76cccb14bec";

test("the 200 reserve breakdowns reconcile to account totals within one cent", () => {
  const { positions, reserves } = capture;
  const summary = portfolio(positions);
  assert.equal(positions.length, 200);
  assert.equal(summary.borrowers, 145);
  assert.equal(summary.concentration?.toFixed(1), "69.5");
  for (const side of ["collateral", "debt"] as const) {
    const mix = assetBreakdown(positions, reserves, side);
    assert.equal(mix.missing, 0);
    assert.equal(mix.rows.length, side === "collateral" ? 28 : 4);
    assert.ok(Math.abs(Number(mix.total) / 1e26 - summary[side]) < 0.01);
  }
  assert.equal(compact(0), "$0");
});

test("trend covers 90 consecutive days on the same cohort, with no stale fallback", () => {
  const history = portfolioSeries(capture);
  assert.equal(history.length, 91);
  assert.equal(history[0].borrowers, 112);
  assert.equal(history.at(-31)?.borrowers, 129);
  assert.deepEqual(history.at(-1), { timestamp: capture.timestamp, ...portfolio(capture.positions) });
  assert.ok(history.every((day, i) => day.timestamp === capture.timestamp - (90 - i) * 86_400));
  const hourly = portfolioSeries(capture, true);
  assert.equal(hourly.length, 25);
  assert.deepEqual(hourly[0], history.at(-2));
  assert.deepEqual(hourly.at(-1), history.at(-1));
  assert.ok(hourly.every((day, i) => day.timestamp === capture.timestamp - (24 - i) * 3600));
  assert.equal(safeSeries(capture, address).length, 91);
  assert.equal(portfolioSeries({ ...capture, mode: "indexed" }).length, 1);
  assert.equal(portfolioSeries({ ...capture, positions: capture.positions.slice(1) }).length, 1);
  assert.equal(portfolioSeries({ ...capture, blockHash: "0x00" }).length, 1);
});

test("health bands use exact, unrounded thresholds", () => {
  assert.equal(bands[0].label, "Below threshold");
  assert.equal(bands[1].label, "0–9.09");
  assert.equal(bands[2].label, "9.09–20");
  assert.equal(bands.at(-1)?.label, "66.67–100");
  const entry = { ...capture.positions[0], debt: "1" };
  for (const [hf, group] of [
    [WAD - 1n, 0],
    [WAD, 1],
    [NEAR, 2],
  ] as const) {
    assert.equal(bandOf({ ...entry, healthFactor: String(hf) }), group);
  }
  assert.equal(bandOf({ ...entry, debt: "0" }), -1);
});

test("the Safe history includes every lending action and both liquidation logs", () => {
  const rows = safeReceipts(capture, address);
  assert.equal(rows.length, 253);
  assert.ok(rows.every((row) => row.safe === address));
  assert.equal(rows.filter((row) => row.kind === "liquidation").length, 2);
});

test("liquidation fees reconcile at event prices and missing data stays unavailable", () => {
  const { events } = readActivityReceipts(capture, {
    ...activityWindow(capture.timestamp, "90D"),
    kind: "liquidation",
    page: 0,
  });
  const reserves = new Map(capture.reserves.map((r) => [r.id, { ...r, price: null }]));
  assert.equal(events.length, 6);
  let gross = 0n,
    revenue = 0n;
  for (const event of events) {
    const fees = liquidationFees(event, reserves);
    assert.ok(fees);
    assert.equal(fees.gross, fees.revenue + fees.reward);
    gross += fees.gross;
    revenue += fees.revenue;
  }
  assert.deepEqual(feeTotals(capture.dailySlices), { gross, revenue, reward: gross - revenue });
  assert.equal(feeUsd(gross), "$14.40");
  assert.equal(feeUsd(revenue), "$1.44");
  assert.equal(feeUsd(gross - revenue), "$12.96");
  assert.equal(liquidationFees({ ...events[0], liquidation: undefined }, reserves), null);
  assert.equal(
    liquidationFees(
      { ...events[0], liquidation: { ...events[0].liquidation!, debtPrice: undefined } },
      reserves,
    ),
    null,
  );
  assert.equal(feeTotals([{ start: 0, counts: { liquidation: 1 } }]), null);
  // Dust-sized collateral can be worth less than the smallest debt repayment.
  const dust = liquidationFees({
    ...events[0],
    reserveId: 2,
    amount: "2",
    collateral: { reserveId: 8, amount: "358099257882" },
    liquidation: {
      seizedShares: "358099257882", paidShares: "353767818194",
      debtPrice: "99903132", collateralPrice: "44253263",
    },
  }, reserves);
  assert.ok(dust && dust.revenue > 0n && dust.reward < 0n);
  assert.equal(dust.gross, dust.reward + dust.revenue);
});

test("labels persist across reads, can be edited and removed, and reject control characters", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "borrow-labels-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "labels.sqlite");
  assert.deepEqual(readLabels(file), {});
  storeLabel(address, " Treasury ", file);
  assert.equal(readLabels(file)[address], "Treasury");
  storeLabel(address, "Review", file);
  assert.throws(() => storeLabel(address, "a".repeat(33), file));
  assert.throws(() => storeLabel(address, "spoof\u202e", file));
  assert.equal(readLabels(file)[address], "Review");
  storeLabel(address, "", file);
  assert.deepEqual(readLabels(file), {});
});

test("reserve links identify wrappers and avoid unrelated listings with matching symbols", () => {
  const links = capture.reserves.map(tokenMarket);
  assert.equal(links.filter((l) => new URL(l.href).hostname === "www.coingecko.com").length, 24);
  assert.equal(links.filter((l) => new URL(l.href).hostname === "www.geckoterminal.com").length, 3);
  assert.equal(links[0].href, "https://www.coingecko.com/en/coins/usd-coin");
  assert.match(links[20].title, /Underlying PAXG/);
  for (const id of [7, 18, 29]) {
    const token = capture.reserves[id];
    assert.equal(links[id].href, "https://explorer.optimism.io/token/" + token.address.toLowerCase());
    assert.match(tokenMarket({ ...token, symbol: "USDC" }).title, /Optimism Explorer/);
  }
});
