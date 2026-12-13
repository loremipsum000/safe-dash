import type { DatabaseSync } from "node:sqlite";
import type { Address } from "./types.ts";
import type { Ledger } from "./market-history.ts";
import { bounds, eventRow, openLedger } from "./ledger-store.ts";
import { activityTotals, type Flows } from "./whales.ts";

// No row for one account means zero activity. No rows for a whole period
// can mean that the publisher never built that window.
export function trendFlows(
  directory: DatabaseSync,
  { head, reserves }: Pick<Ledger, "head" | "reserves">,
  days: number,
  addresses: Address[],
  ledgerPath?: string,
) {
  const periods = [...new Set([1, 7, 30, days])].filter((d) => d <= days);
  const label = (n: number) => (n === 1 ? "24h" : n + "D");
  const available = directory.prepare("SELECT 1 FROM directory WHERE period=? LIMIT 1");
  const missing = periods.filter((d) => !available.get(label(d)));
  const amounts = directory.prepare(
    "SELECT supply,withdraw,borrow,repay FROM directory WHERE period=? AND address=?",
  );
  const ledger = missing.length ? openLedger(head, ledgerPath) : null;
  if (missing.length && !ledger) throw Error("Missing ledger for trend periods " + missing.join(", "));
  try {
    const read = ledger?.prepare("SELECT * FROM events WHERE safe=? AND seq>=? AND seq<? ORDER BY seq");
    const end = head.time + 1;
    const [lo, hi] = bounds(head, end - Math.max(0, ...missing) * 86400, end);
    return addresses.map((address) => {
      const events = read?.all(address, lo, hi).map((r) => eventRow(r, head)) ?? [];
      const flows: Record<number, Flows> = {};
      for (const n of periods) {
        if (missing.includes(n)) {
          flows[n] = activityTotals(events, reserves, head.time, n);
          continue;
        }
        const row = amounts.get(label(n), address);
        flows[n] = {
          supply: Number(row?.supply ?? 0),
          withdraw: Number(row?.withdraw ?? 0),
          borrow: Number(row?.borrow ?? 0),
          repay: Number(row?.repay ?? 0),
        };
      }
      return flows;
    });
  } finally {
    ledger?.close();
  }
}
