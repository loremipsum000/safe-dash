import type { MarketEvent } from "./types.ts";

type Group = { source: MarketEvent; amounts: Map<number, bigint>; collateral: Map<number, bigint> };

function add(amounts: Map<number, bigint>, { reserveId, amount }: Pick<MarketEvent, "reserveId" | "amount">) {
  amounts.set(reserveId, (amounts.get(reserveId) ?? 0n) + BigInt(amount));
}

// Batched transactions may contain multiple actions, reserves and Safes.
export function groupEvents(events: MarketEvent[]) {
  const groups = new Map<string, Group>();
  for (const event of events) {
    const key = [event.transaction, event.safe, event.kind].join(":");
    const group = groups.get(key) ?? { source: event, amounts: new Map(), collateral: new Map() };
    add(group.amounts, event);
    if (event.collateral) add(group.collateral, event.collateral);
    groups.set(key, group);
  }
  return groups;
}
