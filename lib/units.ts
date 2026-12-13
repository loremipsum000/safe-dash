import type { Reserve } from "./types.ts";

export const WAD = 10n ** 18n;
export const COLLATERAL_DECIMALS = 26;
export const DEBT_DECIMALS = 53;

// Use the primary token quantity (debt repaid for liquidations) before display truncation.
export function receiptAmounts(reserves: Reserve[]) {
  const precision = Math.max(0, ...reserves.map((reserve) => reserve.decimals));
  const multipliers = new Map(
    reserves.map((reserve) => [reserve.id, 10n ** BigInt(precision - reserve.decimals)]),
  );
  return (reserveId: number, amount: string) => {
    const multiplier = multipliers.get(reserveId);
    if (multiplier === undefined) return null;
    // Fixed-width strings let SQLite and JS compare exact uint256 amounts identically.
    return (BigInt(amount) * multiplier).toString().padStart(78 + precision, "0");
  };
}

export function fixed(
  value: string | bigint,
  decimals: number,
  precision: number,
  {
    grouping = false,
    trailing = true,
    roundLarge = false,
  }: {
    grouping?: boolean;
    trailing?: boolean;
    roundLarge?: boolean;
  } = {},
): string {
  const raw = BigInt(value);
  const negative = raw < 0n;
  const absolute = negative ? -raw : raw;
  const scale = 10n ** BigInt(decimals);
  const fractionalScale = 10n ** BigInt(precision);
  const fractionalUnits = (absolute * fractionalScale + scale / 2n) / scale;
  const roundToWhole = roundLarge && fractionalUnits >= 10n * fractionalScale;
  const decimalsShown = roundToWhole ? 0 : precision;
  const displayScale = roundToWhole ? 1n : fractionalScale;
  const units = roundToWhole ? (absolute + scale / 2n) / scale : fractionalUnits;
  const whole = units / displayScale;
  const fraction = (units % displayScale).toString().padStart(decimalsShown, "0");
  const left = grouping ? whole.toLocaleString("en-US") : whole.toString();
  const right = trailing ? fraction : fraction.replace(/0+$/, "");
  const prefix = negative ? "−" : "";
  return prefix + left + (decimalsShown > 0 && right ? "." + right : "");
}

export function usdValue(amount: string, reserve: Reserve): bigint | null {
  if (reserve.price === null || BigInt(reserve.price) <= 0n) return null;
  return (BigInt(amount) * BigInt(reserve.price) * WAD) / 10n ** BigInt(reserve.decimals);
}
