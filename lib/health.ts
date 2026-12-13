import { WAD, fixed } from "./units.ts";
import type { Position } from "./types.ts";

export const NEAR = 11n * 10n ** 17n;

export const positionLabels = {
  below: "Below threshold",
  threshold: "At threshold",
  near: "Near threshold",
  above: "Healthy",
  none: "No debt",
  closed: "No balance",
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

export function formatHealth(raw: string | null): string {
  if (raw === null) return "—";
  const factor = BigInt(raw);
  const gap = factor > WAD ? factor - WAD : WAD - factor;
  if (gap > 0n && gap < 5n * 10n ** 14n) return factor < WAD ? "<1.00" : ">1.00";
  return fixed(factor, 18, gap > 0n && gap < NEAR - WAD ? 3 : 2);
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

export function collateralDrop(raw: string | null): string | null {
  if (raw === null || BigInt(raw) <= WAD) return null;
  const factor = BigInt(raw);
  const decline = factor - WAD;
  const tenths = (decline * 1000n + factor / 2n) / factor;
  if (tenths >= 1000n) return ">99.9%";
  if (tenths >= 995n) return fixed(tenths, 1, 1) + "%";
  if (tenths >= 100n) return ((decline * 100n + factor / 2n) / factor).toString() + "%";
  return tenths === 0n ? "<0.1%" : fixed(tenths, 1, 1) + "%";
}
