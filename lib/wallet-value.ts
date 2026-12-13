import type { Address, MarketEvent, Reserve } from "./types.ts";
import type { WalletTransaction } from "./wallet-activity.ts";
import { usdValue } from "./domain.ts";

// The repayment reduces debt even if a withdrawal funded it in the same call.
// Value the repayment once. The change column tracks the wallet balance instead.
export function walletRepayment(
  tx: WalletTransaction,
  safe: Address,
  events: MarketEvent[],
  reserves: Reserve[],
) {
  if (tx.failed) return null;
  const receipts = events.filter((e) => e.safe === safe && e.transaction === tx.hash && e.kind === "repay");
  const outgoing = tx.movements.filter((m) => m.direction === "out");
  let asset: Reserve | undefined;
  let amount: bigint;
  if (receipts.length) {
    if (!receipts.every((e) => e.reserveId === receipts[0].reserveId)) return null;
    asset = reserves.find((r) => r.id === receipts[0].reserveId);
    amount = receipts.reduce((sum, e) => sum + BigInt(e.amount), 0n);
  } else {
    // When the lending window is shorter than the wallet feed, only infer a
    // repayment for a single send or a matching same-token round trip.
    if (tx.method !== "repay" || outgoing.length !== 1 || !outgoing[0].token) return null;
    const sent = outgoing[0];
    const received = tx.movements.find((m) => m.direction === "in");
    if (
      tx.movements.length > 1 &&
      (tx.movements.length !== 2 ||
        !received ||
        received.token !== sent.token ||
        received.amount !== sent.amount ||
        received.counterparty !== sent.counterparty)
    )
      return null;
    asset = reserves.find((r) => r.address.toLowerCase() === sent.token);
    amount = BigInt(sent.amount);
  }
  if (!asset) return null;
  const token = asset.address.toLowerCase();
  const net =
    tx.movements.length && tx.movements.every((m) => m.token === token)
      ? tx.movements.reduce(
          (sum, m) => sum + (m.direction === "in" ? 1n : m.direction === "out" ? -1n : 0n) * BigInt(m.amount),
          0n,
        )
      : null;
  return { asset, amount: amount.toString(), net, value: usdValue(amount.toString(), asset) };
}
