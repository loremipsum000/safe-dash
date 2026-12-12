import { COLLATERAL_DECIMALS, DEBT_DECIMALS, usdValue } from "./domain.ts";
import type { Position, Reserve } from "./types.ts";

// Published Optimism product LTVs (27 Aug 2026), distinct from liquidation factors.
// https://etherfi.gitbook.io/etherfi/products/borrow/lending-market-parameters
// Match known Spoke reserve IDs and symbols. Use the underlying rate for listed wrappers.
const productLtv = new Map<number, [string, number]>([
  [0, ["USDC", 81]],
  [1, ["WETH", 55]],
  [2, ["USDT", 81]],
  [3, ["EURC", 81]],
  [4, ["frxUSD", 81]],
  [5, ["weETH", 55]],
  [6, ["eBTC", 52]],
  [7, ["eUSD", 0]],
  [8, ["ETHFI", 20]],
  [9, ["sETHFI", 20]],
  [10, ["OP", 20]],
  [11, ["WHYPE", 45]],
  [12, ["beHYPE", 40]],
  [13, ["liquidETH", 50]],
  [14, ["liquidBTC", 50]],
  [15, ["liquidUSD", 80]],
  [16, ["liquidRESERVE", 80]],
  [17, ["weEUR", 80]],
  [18, ["liquidRWA", 75]],
  [19, ["iwSPYx", 67]],
  [20, ["iPAXG", 68]],
  [21, ["iwQQQx", 66]],
  [22, ["iwTBLLx", 70]],
  [23, ["USD₮0", 81]],
  [26, ["wSPYx", 67]],
  [27, ["wQQQx", 66]],
  [28, ["wTBLLx", 70]],
]);

export function borrowingPower(position: Position, reserves: Reserve[]) {
  if (!position.balances) return null;
  let weighted = 0n;
  const breakdown: string[] = [];
  for (const balance of position.balances) {
    if (!balance.collateral || !BigInt(balance.supplied)) continue;
    const asset = reserves.find((r) => r.id === balance.reserveId);
    const rate = productLtv.get(balance.reserveId);
    if (!rate || !asset || rate[0] !== asset.symbol) return null;
    if (!rate[1]) continue;
    const value = usdValue(balance.supplied, asset);
    if (value === null) return null;
    weighted += value * BigInt(rate[1]);
    breakdown.push(asset.symbol + " " + rate[1] + "%");
  }
  const limit = (weighted * 10n ** BigInt(DEBT_DECIMALS - COLLATERAL_DECIMALS)) / 100n;
  const debt = BigInt(position.debt);
  const left = limit > debt ? limit - debt : 0n;
  const over = debt > limit ? debt - limit : 0n;
  const used = limit ? Number((debt * 1000n + limit / 2n) / limit) / 10 : null;
  return { limit, left, over, used, breakdown };
}

export const tiers = [0, 1000, 10000, 30000, 100000, 300000, 1000000] as const;
const dollar = 10n ** BigInt(COLLATERAL_DECIMALS);
function short(n: number) {
  return n >= 1000000 ? "$1M" : "$" + n / 1000 + "K";
}
// Events pass exact 26-decimal USD. Notification amounts are already in dollars.
export function sizeBand(value: bigint | number | null) {
  if (value === null || value < 0 || (typeof value === "number" && !Number.isFinite(value))) return null;
  const tier = tiers.findLastIndex((min) =>
    typeof value === "bigint" ? value >= BigInt(min) * dollar : value >= min,
  );
  const min = tiers[tier],
    next = tiers[tier + 1];
  return {
    tier,
    label: min ? short(min) + "+" : "<" + short(next),
    range: !min
      ? "Under " + short(next)
      : next
        ? short(min) + " to under " + short(next)
        : short(min) + " or more",
  };
}
