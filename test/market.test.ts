import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, parseAbiParameters, type Hex } from "viem";
import { decodeSpokeLog, eventAbi, GATEWAY, normalizePosition, signatures, SPOKE } from "../lib/chain.ts";
import {
  COLLATERAL_DECIMALS,
  DEBT_DECIMALS,
  collateralDrop,
  debtRatioLabel,
  formatHealth,
  formatPercentage,
  formatTokens,
  formatUsd,
  positionRisk,
  rankPositions,
  ROWS_PER_PAGE,
  WAD,
  healthScore,
  formatHealthScore,
  positionHealth,
  balanceUsd,
  snapshotLabel,
} from "../lib/domain.ts";
import seed from "../data/seed.json" with { type: "json" };
import { parseCapture } from "../lib/snapshot-data.ts";
import { activityKinds, type Address, type Position } from "../lib/types.ts";

const address: Address = "0xbb8bb28eebf44bcfae94b3dea078f76cccb14bec";
const hash = ("0x" + "0".repeat(64)) as Hex;
const position = (healthFactor: bigint, debt = 1n): Position =>
  normalizePosition(address, { healthFactor, totalDebtValueRay: debt, totalCollateralValue: 1n });

test("snapshot time uses the viewer's time zone at capture, independently of its age", () => {
  const captured = Date.parse("2026-12-11T10:13:09Z") / 1000;
  const now = captured + 29.5 * 3600;
  const zagreb = snapshotLabel(captured, now, "Europe/Zagreb");
  assert.match(zagreb.local, /11 Dec, 11:13 /);
  assert.equal(zagreb.age, "29h ago");
  const utc = snapshotLabel(captured, now, "UTC");
  assert.match(utc.local, /11 Dec, 10:13 UTC/);
  assert.equal(utc.age, zagreb.age);
  const summer = Date.parse("2026-07-30T23:10:00Z") / 1000;
  assert.match(snapshotLabel(summer, summer, "Europe/Zagreb").local, /31 Jul, 01:10 /);
  assert.equal(snapshotLabel(captured, captured + 600, "UTC").age, "10m ago");
  assert.equal(snapshotLabel(captured, captured - 1, "UTC").age, "");
});

test("classifies an exact liquidation threshold before formatting", () => {
  assert.equal(positionRisk(position(WAD - 1n)), "below");
  assert.equal(positionRisk(position(WAD)), "threshold");
  assert.equal(positionRisk(position(WAD + 1n)), "near");
  assert.equal(positionRisk(position(WAD + 10n ** 17n)), "above");
  assert.equal(formatHealth((WAD - 1n).toString()), "<1.00");
  assert.equal(formatHealth(WAD.toString()), "1.00");
  assert.equal(formatHealth((WAD + 1n).toString()), ">1.00");
});

test("scores current and historical health consistently without rounding to a false endpoint", () => {
  assert.equal(healthScore(null), null);
  assert.equal(healthScore(WAD - 1n), 0);
  assert.equal(healthScore(1), 0);
  assert.equal(formatHealthScore(healthScore(WAD + 1n)!), "<0.01");
  assert.equal(healthScore(2n * WAD), 50);
  assert.equal(healthScore(2), 50);
  assert.equal(formatHealthScore(healthScore(4318.99)!), "99.98");
  assert.equal(formatHealthScore(healthScore((431899n * WAD) / 100n)!), "99.98");
  assert.equal(formatHealthScore(healthScore(100000)!), ">99.99");
});

test("renders zero debt independently of the uint256 max health sentinel", () => {
  const entry = position(2n ** 256n - 1n, 0n);
  assert.equal(entry.healthFactor, null);
  assert.equal(positionRisk(entry), "none");
  assert.equal(positionHealth(entry), null);
});

test("position scores distinguish tiny debt from no debt and unknown health", () => {
  const tiny = position(453471473913415142382004279n, 101336533258718590975527148015234608000000000000n);
  assert.equal(balanceUsd(tiny.debt, DEBT_DECIMALS), "<$0.01");
  assert.equal(formatHealthScore(positionHealth(tiny)!), ">99.99");
  assert.equal(positionHealth({ ...tiny, healthFactor: null }), null);
  assert.equal(positionHealth(position(WAD)), 0);
  assert.equal(positionHealth(position(2n * WAD)), 50);
});

test("formats market values and rounds displayed token amounts", () => {
  const reserve = { id: 0, symbol: "USDC", decimals: 6, address, price: null };
  assert.equal(formatUsd(999n, 2), "$9.99");
  assert.equal(formatUsd(9995n, 3), "$10");
  assert.equal(formatUsd(123450n, 2), "$1,235");
  assert.equal(formatUsd(123450n, 2, 2), "$1,234.50");
  assert.equal(formatUsd(-4n * 10n ** 24n, 26, 2), "−$0.04");
  assert.equal(formatTokens("14606425", reserve), "14.61 USDC");
  assert.equal(formatTokens("14606425", reserve, 6), "14.606425 USDC");
  assert.equal(formatTokens("9999", reserve), "<0.01 USDC");
  assert.equal(formatTokens("3257446", reserve), "3.26 USDC");
  assert.equal(formatTokens("10050000", reserve), "10.05 USDC");
  assert.equal(formatTokens("22598722", reserve), "22.6 USDC");
  assert.equal(formatTokens("10500000", reserve, 6), "10.5 USDC");
  assert.equal(formatTokens("10050", reserve), "0.01 USDC");
  assert.equal(formatTokens("1000", reserve), "<0.01 USDC");
  assert.equal(formatPercentage(995n), "10%");
  assert.equal(formatPercentage(575n), "5.8%");
  assert.equal(formatPercentage(9950n), "99.5%");
  assert.equal(formatPercentage(9999n), "99.99%");
  assert.equal(formatPercentage(10000n), "100%");
  assert.equal(formatPercentage(10001n), "100.01%");
  assert.equal(formatPercentage(10050n), "101%");
  const oneDollar = 10n ** BigInt(DEBT_DECIMALS);
  const ratio = (debt: bigint) =>
    debtRatioLabel({
      collateral: String(10n ** BigInt(COLLATERAL_DECIMALS)),
      debt: String(debt),
    });
  assert.equal(ratio(oneDollar - 1n), "<100%");
  assert.equal(ratio(oneDollar), "100%");
  assert.equal(ratio(oneDollar + 1n), ">100%");
  assert.equal(collateralDrop(((6n * WAD) / 5n).toString()), "17%");
});

test("uses the position owner and actual underlying amount when decoding repay", () => {
  const topics = encodeEventTopics({
    abi: eventAbi,
    eventName: "Repay",
    args: { reserveId: 3n, caller: GATEWAY, user: address },
  }) as [Hex, ...Hex[]];
  assert.equal(topics[0], signatures.repay);
  const entry = decodeSpokeLog(
    {
      address: SPOKE,
      transactionHash: hash,
      blockNumber: "0x993f952",
      logIndex: "0x53",
      topics,
      data: encodeAbiParameters(
        parseAbiParameters(
          "uint256 shares, uint256 amount, (int256 sharesDelta, int256 offsetRayDelta, uint256 restoredPremiumRay) premium",
        ),
        [18_000_000n, 17_738_643n, { sharesDelta: -1n, offsetRayDelta: 0n, restoredPremiumRay: 0n }],
      ),
    },
    1796983901,
  );
  assert.equal(entry.safe, address);
  assert.equal(entry.caller, GATEWAY);
  assert.equal(entry.logIndex, 83);
  assert.equal(entry.amount, "17738643");
});

test("decodes both independent liquidation legs", () => {
  const topics = encodeEventTopics({
    abi: eventAbi,
    eventName: "LiquidationCall",
    args: { collateralReserveId: 2n, debtReserveId: 3n, user: address },
  }) as [Hex, ...Hex[]];
  assert.equal(topics[0], signatures.liquidation);
  const entry = decodeSpokeLog(
    {
      address: SPOKE,
      transactionHash: hash,
      blockNumber: "0x991f000",
      logIndex: "0x3c",
      topics,
      data: encodeAbiParameters(
        parseAbiParameters(
          "address liquidator, bool receiveShares, uint256 paid, uint256 drawn, (int256 sharesDelta, int256 offsetRayDelta, uint256 restoredPremiumRay) premium, uint256 removed, uint256 shareAmount, uint256 liquidatorShares",
        ),
        [
          GATEWAY,
          false,
          22_094_722n,
          22_000_000n,
          { sharesDelta: 0n, offsetRayDelta: 0n, restoredPremiumRay: 0n },
          25_087_441n,
          25_087_441n,
          24_900_000n,
        ],
      ),
    },
    1796718611,
  );
  assert.equal(entry.reserveId, 3);
  assert.equal(entry.amount, "22094722");
  assert.deepEqual(entry.collateral, { reserveId: 2, amount: "25087441" });
});

test("reconciles the bundled position sample and coverage", () => {
  const capture = parseCapture(JSON.stringify(seed));
  assert.equal(capture.mode, "sample");
  const nearest = rankPositions(capture.positions)[0];
  assert.equal(nearest.address, address);
  assert.equal(formatHealth(nearest.healthFactor), "1.038");
  assert.equal(formatUsd(nearest.debt, DEBT_DECIMALS), "$25");
  assert.equal(formatUsd(nearest.collateral, COLLATERAL_DECIMALS), "$44");
  const cohort = new Set(capture.positions.map((entry) => entry.address));
  assert.equal(capture.positions.length, 200);
  assert.equal(cohort.size, 200);
  assert.equal(capture.positions.filter((entry) => BigInt(entry.debt) > 0n).length, 145);
  assert.equal(capture.shortSlices.length, 12);
  assert.equal(
    capture.shortSlices.reduce((sum, slice) => sum + (slice.counts.withdraw ?? 0), 0),
    69,
  );
  assert.equal(capture.dailySlices.length, 90);
  const firstDay = capture.dailySlices[0].start;
  for (const [index, day] of capture.dailySlices.entries()) {
    assert.equal(day.start, firstDay + index * 86_400);
    assert.ok(activityKinds.every((kind) => Number.isSafeInteger(day.counts[kind] ?? 0)));
  }
  assert.equal(
    capture.dailySlices.flatMap((day) => Object.values(day.counts)).reduce((sum, count) => sum + count, 0),
    68_779,
  );
  assert.equal(
    capture.dailySlices
      .slice(-30)
      .flatMap((day) => Object.values(day.counts))
      .reduce((sum, count) => sum + count, 0),
    27_561,
  );
  assert.deepEqual(capture.windows[0].kinds, [...activityKinds]);
  assert.equal(capture.windows[0].fromBlock, 156_804_606);
  assert.equal(capture.windows[0].from, firstDay - 1);
  assert.equal(capture.windows[0].to - capture.windows[0].from, 90 * 86_400);
  assert.equal(capture.windows[0].to, capture.timestamp);
  assert.ok(capture.recentReceipts.every((row) => cohort.has(row.safe)));
  assert.ok(
    capture.recentReceipts.filter((row) => row.timestamp >= capture.timestamp - 3_600).length >=
      ROWS_PER_PAGE,
  );
  assert.equal(
    new Set(capture.recentReceipts.map((row) => row.transaction + ":" + row.logIndex)).size,
    capture.recentReceipts.length,
  );
});
