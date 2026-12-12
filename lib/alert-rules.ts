import { NEAR, WAD } from "./domain.ts";

export const alertRules = {
  liquidation: "Liquidation",
  near: "Health factor drops below 1.10",
  below: "Health factor drops below 1.00",
  supply: "Supply",
  borrow: "Borrow",
  repay: "Repayment",
  withdraw: "Withdrawal",
} as const;

export type AlertRule = keyof typeof alertRules;
export const alertRuleIds = Object.keys(alertRules) as AlertRule[];

export function isAlertRule(value: unknown): value is AlertRule {
  return typeof value === "string" && Object.hasOwn(alertRules, value);
}

export function crossesHealthThreshold(before: string | null, after: string | null, rule: "near" | "below"): boolean {
  const threshold = rule === "near" ? NEAR : WAD;
  return after !== null && BigInt(after) < threshold && (before === null || BigInt(before) >= threshold);
}
