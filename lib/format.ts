import type { Position, Reserve } from "./types.ts";
import { fixed, COLLATERAL_DECIMALS, DEBT_DECIMALS } from "./units.ts";

// Floats are already in dollars. Keep raw on-chain amounts as integers until display.
function subCent(value: number | bigint, decimals: number) {
  if (!value) return null;
  const tiny =
    typeof value === "number"
      ? Math.abs(value) < 0.01
      : (value < 0n ? -value : value) * 100n < 10n ** BigInt(decimals);
  return tiny ? (value < 0 ? "−" : "") + "<$0.01" : null;
}

export function formatUsd(raw: string | bigint, decimals: number, precision?: number): string {
  const value = BigInt(raw);
  const small = subCent(value, decimals);
  if (small) return small;
  const magnitude = value < 0n ? -value : value;
  const amount = fixed(magnitude, decimals, precision ?? 2, {
    grouping: true,
    roundLarge: precision === undefined,
  });
  return (value < 0n ? "−$" : "$") + amount;
}

export function formatTokens(
  amount: string,
  reserve: Pick<Reserve, "symbol" | "decimals"> | undefined,
  maximumPrecision?: number,
): string {
  if (!reserve) return amount + " raw units";
  const raw = BigInt(amount);
  const magnitude = raw < 0n ? -raw : raw;
  const scale = 10n ** BigInt(reserve.decimals);
  const precision = Math.min(maximumPrecision ?? 2, reserve.decimals);
  if (maximumPrecision === undefined && magnitude > 0n && magnitude * 100n < scale)
    return (raw < 0n ? "−" : "") + "<0.01 " + reserve.symbol;
  const text = fixed(raw, reserve.decimals, precision, { grouping: true, trailing: false });
  const minimum = precision === 0 ? "<1" : "<0." + "0".repeat(precision - 1) + "1";
  return (raw > 0n && text === "0" ? minimum : text) + " " + reserve.symbol;
}

// Keep cent-level balances and fractional repayments visible when inspecting one Safe.
export function balanceUsd(amount: string | bigint, decimals: number) {
  const scale = 10n ** BigInt(decimals);
  const raw = BigInt(amount);
  return formatUsd(raw, decimals, (raw < 0n ? -raw : raw) < 100n * scale ? 2 : undefined);
}

export function debtToCollateral(debt: string | bigint, collateral: string | bigint): bigint | null {
  const scaledCollateral = BigInt(collateral) * 10n ** BigInt(DEBT_DECIMALS - COLLATERAL_DECIMALS);
  if (scaledCollateral === 0n) return null;
  const ratio = (BigInt(debt) * 10_000n + scaledCollateral / 2n) / scaledCollateral;
  return ratio === 0n && BigInt(debt) > 0n ? 1n : ratio;
}

export function formatPercentage(basisPoints: bigint | null): string {
  if (basisPoints === null) return "—";
  if (basisPoints > 0n && basisPoints < 10n) return "<0.1%";
  if (basisPoints >= 9950n && basisPoints < 10050n && basisPoints !== 10000n)
    return fixed(basisPoints, 2, 2, { trailing: false }) + "%";
  return fixed(basisPoints, 2, 1, { grouping: true, roundLarge: true }) + "%";
}

// Do not label distinct debt and collateral balances as equal after rounding.
export function debtRatioLabel(
  position: Pick<Position, "debt" | "collateral">,
  ratio = debtToCollateral(position.debt, position.collateral),
) {
  if (ratio === 10000n) {
    const debt = BigInt(position.debt);
    const collateral = BigInt(position.collateral) * 10n ** BigInt(DEBT_DECIMALS - COLLATERAL_DECIMALS);
    if (debt !== collateral) return debt < collateral ? "<100%" : ">100%";
  }
  return formatPercentage(ratio);
}

export function pct(value: number, precision = 1) {
  if (value && Math.abs(value) < 0.1) return (value < 0 ? "−" : "") + "<0.1%";
  return value.toLocaleString("en-US", { maximumFractionDigits: precision }) + "%";
}

const dollars = (digits: number, notation: "standard" | "compact" = "standard") =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation,
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  });
const cents = dollars(2);
const whole = dollars(0);
const abbreviated = dollars(1, "compact");

export function money(value: number) {
  const magnitude = Math.abs(value);
  const formatter = magnitude >= 10 ? whole : cents;
  return subCent(value, 0) ?? (value < 0 ? "−" : "") + formatter.format(magnitude);
}

export function compact(value: number) {
  if (Math.abs(value) < 1000) return money(value);
  return (value < 0 ? "−" : "") + abbreviated.format(Math.abs(value));
}

export const integer = (n: number) => n.toLocaleString("en-US");
