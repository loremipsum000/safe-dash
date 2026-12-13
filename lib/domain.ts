import type { ActivityKind, Address, Position, Reserve } from "./types.ts";

export const WAD = 10n ** 18n;
export const NEAR = 11n * 10n ** 17n;
export const COLLATERAL_DECIMALS = 26;
export const DEBT_DECIMALS = 53;
export const EXPLORER = "https://optimistic.etherscan.io";
export const ROWS_PER_PAGE = 30;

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

export const activityLabels: Record<ActivityKind, string> = {
  supply: "Supply",
  borrow: "Borrow",
  repay: "Repay",
  withdraw: "Withdrawal",
  liquidation: "Liquidation",
};

export const positionLabels = {
  below: "Below threshold",
  threshold: "At threshold",
  near: "Near threshold",
  above: "Healthy",
  none: "No debt",
  closed: "Closed",
  unavailable: "Unavailable",
} as const;

// Current supply without a loan still counts as lending participation.
export function lendingAudience(position: Position, exited: boolean) {
  if (BigInt(position.debt) > 0n) return "Borrowers";
  if (position.balances?.length || BigInt(position.collateral) > 0n) return "Supply only";
  return exited ? "Exited" : "Idle";
}

export type Risk = keyof typeof positionLabels;

export function positionRisk(position: Position): Risk {
  if (BigInt(position.debt) === 0n) {
    return position.balances?.length === 0 && BigInt(position.collateral) === 0n ? "closed" : "none";
  }
  if (position.healthFactor === null) return "unavailable";
  const factor = BigInt(position.healthFactor);
  if (factor < WAD) return "below";
  if (factor === WAD) return "threshold";
  return factor < NEAR ? "near" : "above";
}

export function rankPositions(list: Position[]): Position[] {
  return [...list].sort((a, b) => {
    const debtA = BigInt(a.debt);
    const debtB = BigInt(b.debt);
    const factorA = debtA > 0n && a.healthFactor !== null ? BigInt(a.healthFactor) : null;
    const factorB = debtB > 0n && b.healthFactor !== null ? BigInt(b.healthFactor) : null;
    if (factorA !== factorB) {
      if (factorA === null) return 1;
      if (factorB === null) return -1;
      return factorA < factorB ? -1 : 1;
    }
    if (debtA !== debtB) return debtA > debtB ? -1 : 1;
    return a.address.localeCompare(b.address);
  });
}

function fixed(
  value: string | bigint,
  decimals: number,
  precision: number,
  grouping: boolean,
  trailing: boolean,
  roundLarge = false,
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

export function formatUsd(raw: string | bigint, decimals: number, precision?: number): string {
  return "$" + fixed(raw, decimals, precision ?? 2, true, true, precision === undefined);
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
  const text = fixed(raw, reserve.decimals, precision, true, false);
  const minimum = precision === 0 ? "<1" : "<0." + "0".repeat(precision - 1) + "1";
  return (raw > 0n && text === "0" ? minimum : text) + " " + reserve.symbol;
}

// Keep cent-level balances and fractional repayments visible when inspecting one Safe.
export function balanceUsd(amount: string | bigint, decimals: number) {
  const scale = 10n ** BigInt(decimals);
  const raw = BigInt(amount);
  if (raw > 0n && raw * 100n < scale) return "<$0.01";
  return formatUsd(raw, decimals, raw < 100n * scale ? 2 : undefined);
}

export function formatHealth(raw: string | null): string {
  if (raw === null) return "—";
  const factor = BigInt(raw);
  const gap = factor > WAD ? factor - WAD : WAD - factor;
  if (gap > 0n && gap < 5n * 10n ** 14n) return factor < WAD ? "<1.00" : ">1.00";
  return fixed(factor, 18, gap > 0n && gap < NEAR - WAD ? 3 : 2, false, true);
}

// Points correspond to a uniform percentage fall in collateral with fixed debt.
// Current readings use the exact WAD ratio. Stored chart readings are unscaled.
export function healthScore(factor: bigint | number | null): number | null {
  if (factor === null) return null;
  if (typeof factor === "bigint") {
    return factor <= WAD ? 0 : (100 * Number(factor - WAD)) / Number(factor);
  }
  return factor <= 1 ? 0 : 100 * (1 - 1 / factor);
}

export function formatHealthScore(score: number): string {
  if (score > 0 && score < 0.01) return "<0.01";
  if (score > 99.99) return ">99.99";
  return String(Number(score.toFixed(2)));
}

export function positionHealth(position: Position) {
  if (position.healthFactor === null || BigInt(position.debt) === 0n) return null;
  return healthScore(BigInt(position.healthFactor));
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
  return fixed(basisPoints, 2, 1, true, true, true) + "%";
}

export function collateralDrop(raw: string | null): string | null {
  if (raw === null || BigInt(raw) <= WAD) return null;
  const factor = BigInt(raw);
  const decline = factor - WAD;
  const tenths = (decline * 1000n + factor / 2n) / factor;
  if (tenths >= 1000n) return ">99.9%";
  if (tenths >= 995n) return fixed(tenths, 1, 1, false, true) + "%";
  if (tenths >= 100n) return ((decline * 100n + factor / 2n) / factor).toString() + "%";
  return tenths === 0n ? "<0.1%" : fixed(tenths, 1, 1, false, true) + "%";
}

export function usdValue(amount: string, reserve: Reserve): bigint | null {
  if (reserve.price === null || BigInt(reserve.price) <= 0n) return null;
  return (BigInt(amount) * BigInt(reserve.price) * WAD) / 10n ** BigInt(reserve.decimals);
}

export function parseAddress(input: string): Address | null {
  const address = input.trim();
  return /^0x[0-9a-f]{40}$/i.test(address) ? (address.toLowerCase() as Address) : null;
}

export function shortAddress(address: string, length = 6): string {
  return address.slice(0, 2 + length) + "…" + address.slice(-4);
}

const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const timeOnly = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const dateOnly = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export const dateLabel = (t: number) => dateOnly.format(new Date(t * 1000));
export const timeLabel = (t: number) => timeOnly.format(new Date(t * 1000));
export const dateTimeLabel = (t: number) => dateTime.format(new Date(t * 1000));

// Only the portfolio header uses local time. Reports and receipt tables stay in UTC.
export function snapshotLabel(timestamp: number, now: number, timeZone?: string) {
  const local = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
    timeZone,
  }).format(timestamp * 1000);
  const seconds = now - timestamp;
  const age =
    seconds < 0
      ? ""
      : seconds < 60
        ? "just now"
        : seconds < 3600
          ? Math.floor(seconds / 60) + "m ago"
          : seconds < 172800
            ? Math.floor(seconds / 3600) + "h ago"
            : Math.floor(seconds / 86400) + "d ago";
  return { local, age };
}

export const integer = (n: number) => n.toLocaleString("en-US");
