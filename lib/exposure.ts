import { COLLATERAL_DECIMALS, DEBT_DECIMALS, usdValue } from "./domain.ts";
import type { Address, Position, Reserve } from "./types.ts";

// Optimism Product LTVs, in whole percent. Zero is a confirmed exclusion.
// https://etherfi.gitbook.io/etherfi/products/borrow/lending-market-parameters
// The gateway's ltv() returns the liquidation collateral factor, not the app limit.
// See docs/data-contract.md for the asset links and wrapper mappings verified on 13 Dec 2026.
type ProductLtv = [symbol: string, percent: number, address: Address];
const productLtv = new Map<number, ProductLtv>([
  [0, ["USDC", 81, "0x0b2c639c533813f4aa9d7837caf62653d097ff85"]],
  [1, ["WETH", 55, "0x4200000000000000000000000000000000000006"]],
  [2, ["USDT", 81, "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58"]],
  [3, ["EURC", 81, "0xdcb612005417dc906ff72c87df732e5a90d49e11"]],
  [4, ["frxUSD", 81, "0x80eede496655fb9047dd39d9f418d5483ed600df"]],
  [5, ["weETH", 55, "0x5a7facb970d094b6c7ff1df0ea68d99e6e73cbff"]],
  [6, ["eBTC", 52, "0x657e8c867d8b37dcc18fa4caead9c45eb088c642"]],
  [7, ["eUSD", 0, "0x939778d83b46b456224a33fb59630b11dec56663"]],
  [8, ["ETHFI", 20, "0xe0080d2f853ecddbd81a643dc10da075df26fd3f"]],
  [9, ["sETHFI", 20, "0x86b5780b606940eb59a062aa85a07959518c0161"]],
  [10, ["OP", 20, "0x4200000000000000000000000000000000000042"]],
  [11, ["WHYPE", 45, "0xd83e3d560ba6f05094d9d8b3eb8aaea571d1864e"]],
  [12, ["beHYPE", 40, "0xa519afbc91986c0e7501d7e34968fee51cd901ac"]],
  [13, ["liquidETH", 50, "0xf0bb20865277abd641a307ece5ee04e79073416c"]],
  [14, ["liquidBTC", 50, "0x5f46d540b6ed704c3c8789105f30e075aa900726"]],
  [15, ["liquidUSD", 80, "0x08c6f91e2b681faf5e17227f2a44c307b3c1364c"]],
  [16, ["liquidRESERVE", 80, "0xca5921df65e2e1b0b98ae91c0187ba80d4124898"]],
  [17, ["weEUR", 80, "0xcc476b1a49bcdf5192561e87b6fb8ea78aa28c13"]],
  [18, ["liquidRWA", 75, "0x17bc8ffd82b8a36e737ca1141c025089589b915e"]],
  [19, ["iwSPYx", 67, "0xc1e636aae7d6b46229fc2c362d562610519e8d7c"]],
  [20, ["iPAXG", 68, "0x41a7f2bb9789199654c206f09392674c1af6676c"]],
  [21, ["iwQQQx", 66, "0x3c99d3a81b27583b2e26dbd387c10411f2763516"]],
  [22, ["iwTBLLx", 70, "0x5f8b2d2b97ad4d63188f44965778f6004d5bc387"]],
  [23, ["USD₮0", 81, "0x01bff41798a0bcf287b996046ca68b395dbc1071"]],
  // ether.fi Markets > Staked Gold (distinct from PAXG) and Swiss Franc.
  [24, ["iPAXGy", 63, "0x5168e0cdeb3f308f47fdf0d9a2e250a2135c3cf5"]],
  [25, ["ZCHF", 75, "0xd4dd9e2f021bb459d5a5f6c24c12fe09c5d45553"]],
  [26, ["wSPYx", 67, "0xe7e553cd128f0011777323a0b44a7b96ea1cb540"]],
  [27, ["wQQQx", 66, "0x4c1ae29c159838fc1b224636e28e086eb69101f7"]],
  [28, ["wTBLLx", 70, "0x461b25b99606fe169d6f0dd6816650ef6536403e"]],
  // The Bold USD vault links to this contract. Its published name is liquidBold.
  [29, ["liquidDeFi", 64, "0x4299b11815f25db50fc56cd8a1c24cccdd2aeece"]],
]);

export function productRate(asset: Pick<Reserve, "id" | "symbol" | "address">) {
  const entry = productLtv.get(asset.id);
  if (!entry) return undefined;
  const [symbol, percent, address] = entry;
  return asset.symbol === symbol && asset.address.toLowerCase() === address ? percent : undefined;
}

export function borrowingPower(position: Position, reserves: Reserve[]) {
  if (!position.balances) return null;
  let weighted = 0n;
  const breakdown: string[] = [];
  const missingRates: string[] = [];
  const missingPrices: string[] = [];
  for (const balance of position.balances) {
    if (!balance.collateral || !BigInt(balance.supplied)) continue;
    const asset = reserves.find((r) => r.id === balance.reserveId);
    const rate = asset && productRate(asset);
    if (!asset || rate == null) {
      missingRates.push(asset?.symbol ?? "Reserve #" + balance.reserveId);
      continue;
    }
    if (!rate) continue;
    const value = usdValue(balance.supplied, asset);
    if (value === null) {
      missingPrices.push(asset.symbol);
      continue;
    }
    weighted += value * BigInt(rate);
    breakdown.push(asset.symbol + " " + rate + "%");
  }
  if (missingRates.length || missingPrices.length) return { limit: null, missingRates, missingPrices };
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
