import assert from "node:assert/strict";
import test from "node:test";
import { encodeAbiParameters, encodeEventTopics, parseAbiParameters, type Hex } from "viem";
import { SPOKE, GATEWAY, eventAbi, type WireLog } from "../lib/chain.ts";
import { balanceUsd, collateralDrop, formatTokens, parseAddress, WAD } from "../lib/domain.ts";
import { hasLendingProfile, lendingLogs, recentRanges } from "../lib/live-safe.ts";
import { mergeLending } from "../lib/safe-readings.ts";
import { tooltipActions } from "../lib/activity.ts";
import { activityKinds } from "../lib/types.ts";

const safe = parseAddress("0x" + "aB".repeat(20))!;
const transactionHash = ("0x" + "1".repeat(64)) as Hex;
const head = { block: 160000020, timestamp: 1795000000 };

test("a profile can belong to a factory Safe, a direct lender or a closed account", () => {
  const empty = { address: safe, collateral: "0", debt: "0", healthFactor: null, balances: [] };
  assert.equal(hasLendingProfile(true, empty, false, 0), true);
  assert.equal(hasLendingProfile(false, empty, true, 0), true);
  assert.equal(hasLendingProfile(false, empty, false, 1), true);
  assert.equal(hasLendingProfile(false, empty, false, 0), false);
  assert.equal(
    hasLendingProfile(
      false,
      { ...empty, balances: [{ reserveId: 0, supplied: "1", debt: "0", collateral: false }] },
      false,
      0,
    ),
    true,
  );
});

function entry(eventName: "Withdraw" | "Supply", amount: bigint, index: Hex, user: Hex = safe): WireLog {
  const topics = encodeEventTopics({
    abi: eventAbi,
    eventName,
    args: { reserveId: 0n, caller: GATEWAY, user },
  }) as [Hex, ...Hex[]];
  return {
    transactionHash,
    blockNumber: "0x9896800",
    address: SPOKE,
    topics,
    logIndex: index,
    data: encodeAbiParameters(parseAbiParameters("uint256 shares, uint256 amount"), [15n, amount]),
  };
}

test("full-address lookup scans an exact rolling day in bounded, non-overlapping ranges", () => {
  const ranges = recentRanges(head.block, 0);
  assert.equal(ranges.length, 5);
  assert.equal(ranges[0].to, head.block);
  assert.equal(ranges.at(-1)?.from, head.block - 43200 + 1);
  for (const [i, range] of ranges.entries()) {
    assert.ok(range.to - range.from < 10000);
    if (i > 0) assert.equal(ranges[i - 1].from, range.to + 1);
  }
  assert.deepEqual(recentRanges(head.block, head.block - 2), [{ from: head.block - 1, to: head.block }]);
  assert.deepEqual(recentRanges(head.block, head.block), []);
});

test("a single transaction can withdraw and supply, while non-Spoke and unrelated logs stay excluded", () => {
  const withdrawn = entry("Withdraw", 12_012_345n, "0x1");
  const supplied = entry("Supply", 11_998_966n, "0x3");
  const events = lendingLogs(
    [
      withdrawn,
      { ...supplied, address: GATEWAY },
      { ...withdrawn, removed: true },
      entry("Supply", 1n, "0x5", GATEWAY),
      supplied,
    ],
    safe,
    head,
    160000000,
    head.block,
  );
  assert.deepEqual(
    events.map((e) => [e.safe, e.kind, e.amount, e.timestamp]),
    [
      [safe, "withdraw", "12012345", head.timestamp - 40],
      [safe, "supply", "11998966", head.timestamp - 40],
    ],
  );
  assert.deepEqual(
    mergeLending([events[0]], events, head.timestamp).map((e) => e.logIndex),
    [3, 1],
  );
  assert.deepEqual(mergeLending(events, [], events[0].timestamp + 90 * 86400), []);
  assert.throws(() => lendingLogs([withdrawn], safe, head, head.block - 1, head.block));
  assert.throws(() =>
    lendingLogs([{ ...withdrawn, blockTimestamp: "0x1" }], safe, head, 160000000, head.block),
  );
});

test("small collateral, residual debt and a near-100% liquidation buffer stay distinguishable", () => {
  const token = { id: 0, symbol: "USDC", price: "100000000", decimals: 6, address: safe };
  assert.equal(formatTokens("12012345", token), "12.01 USDC");
  assert.equal(formatTokens("200", token), "<0.01 USDC");
  assert.equal(balanceUsd("20044444", 6), "$20.04");
  assert.equal(balanceUsd("3228", 6), "<$0.01");
  assert.equal(balanceUsd("0", 6), "$0.00");
  assert.equal(collateralDrop(String(WAD * 4000n)), ">99.9%");
});

test("chart details omit empty and zero-volume actions, retaining unpriced actions", () => {
  assert.deepEqual(tooltipActions({ start: 0, counts: {} }, activityKinds), []);
  const bin = {
    start: 0,
    counts: { supply: 1, borrow: 1, repay: 1 },
    pricedCounts: { supply: 1, borrow: 1 },
    usd: { supply: "1", borrow: "0" },
  };
  assert.deepEqual(tooltipActions(bin, activityKinds), ["supply", "repay"]);
  assert.deepEqual(tooltipActions(bin, ["withdraw", "borrow"]), []);
});
