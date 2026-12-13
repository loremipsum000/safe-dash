import type { ActivityKind, Address } from "./types.ts";

export const EXPLORER = "https://optimistic.etherscan.io";
export const ROWS_PER_PAGE = 30;

export const activityLabels: Record<ActivityKind, string> = {
  supply: "Supply",
  borrow: "Borrow",
  repay: "Repay",
  withdraw: "Withdrawal",
  liquidation: "Liquidation",
};

export function parseAddress(input: string): Address | null {
  const address = input.trim();
  return /^0x[0-9a-f]{40}$/i.test(address) ? (address.toLowerCase() as Address) : null;
}

export function shortAddress(address: string, length = 6): string {
  return address.slice(0, 2 + length) + "…" + address.slice(-4);
}

// Stable imports for the CLI and the dashboard. The implementation is shared.
export { dateTimeLabel, timeLabel, dateLabel, snapshotLabel } from "./dates.ts";
export { WAD, COLLATERAL_DECIMALS, DEBT_DECIMALS, usdValue, receiptAmounts } from "./units.ts";
export {
  NEAR,
  positionLabels,
  lendingAudience,
  positionRisk,
  rankPositions,
  formatHealth,
  healthScore,
  formatHealthScore,
  positionHealth,
  collateralDrop,
  type Risk,
} from "./health.ts";
export {
  formatUsd,
  formatTokens,
  balanceUsd,
  debtToCollateral,
  formatPercentage,
  debtRatioLabel,
  integer,
} from "./format.ts";
