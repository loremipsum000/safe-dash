import { alertRules } from "./alert-rules.ts";
import { dateTimeLabel, EXPLORER, formatTokens } from "./domain.ts";
import { groupEvents } from "./event-groups.ts";
import type { MarketEvent, Reserve } from "./types.ts";

export function alertMessages(events: MarketEvent[], reserves: Map<number, Reserve>) {
  const describe = (assets: Map<number, bigint>) =>
    Array.from(assets, ([id, amount]) => formatTokens(String(amount), reserves.get(id), 6)).join(" + ");
  return Array.from(groupEvents(events), ([id, { source, amounts, collateral }]) => {
    const { transaction, kind, safe, block, timestamp } = source;
    const action = describe(amounts) + (kind === "liquidation" ? " debt repaid" : "");
    const removed = collateral.size ? "\n" + describe(collateral) + " collateral removed" : "";
    return {
      id,
      safe,
      rule: kind,
      block,
      observedAt: timestamp,
      text: [
        alertRules[kind] + " on Optimism",
        "Safe " + safe,
        action + removed,
        dateTimeLabel(timestamp) + " UTC",
        EXPLORER + "/tx/" + transaction + "#eventlog",
      ].join("\n"),
    };
  });
}
