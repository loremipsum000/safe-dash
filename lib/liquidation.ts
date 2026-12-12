import { COLLATERAL_DECIMALS, formatUsd, usdValue } from "./domain.ts";
import type { ActivitySlice, MarketEvent, Reserve } from "./types.ts";

// Fees use the oracle at the liquidation block. Chart volume uses the current snapshot.
export function liquidationFees(event: MarketEvent, assets: Map<number, Reserve>) {
  const { collateral, liquidation } = event;
  if (event.kind !== "liquidation" || !collateral || !liquidation?.debtPrice || !liquidation.collateralPrice)
    return null;
  const debt = assets.get(event.reserveId);
  const asset = assets.get(collateral.reserveId);
  if (!debt || !asset) return null;
  const shares = BigInt(liquidation.seizedShares);
  const paid = BigInt(liquidation.paidShares);
  if (shares <= 0n || paid < 0n || paid > shares) return null;
  const repaid = usdValue(event.amount, { ...debt, price: liquidation.debtPrice });
  const seized = usdValue(collateral.amount, { ...asset, price: liquidation.collateralPrice });
  if (repaid === null || seized === null || seized < 0n || repaid < 0n) return null;
  // On dust liquidations the seized value can be less than the debt paid.
  // Keep the signed spread. Protocol fees still follow the actual share split.
  const gross = seized - repaid;
  const revenue = (seized * (shares - paid)) / shares;
  return { gross, revenue, reward: gross - revenue };
}

export function feeTotals(slices: ActivitySlice[]) {
  let count = 0,
    events = 0,
    gross = 0n,
    revenue = 0n;
  for (const slice of slices) {
    events += slice.counts.liquidation ?? 0;
    count += slice.fees?.count ?? 0;
    gross += BigInt(slice.fees?.gross ?? 0);
    revenue += BigInt(slice.fees?.revenue ?? 0);
  }
  return count === events ? { gross, revenue, reward: gross - revenue } : null;
}

export function feeUsd(value: bigint) {
  if (value !== 0n && (value < 0n ? -value : value) < 10n ** 24n) return value < 0n ? "−<$0.01" : "<$0.01";
  return formatUsd(value, COLLATERAL_DECIMALS, 2);
}
