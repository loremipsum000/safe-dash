import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import type { Anchor } from "./discovery.ts";
import { activityKinds, type ActivitySlice, type Address, type Reserve } from "./types.ts";
import { sumActivity } from "./activity.ts";
import { eventRow, origin, reportFile, openLedger } from "./ledger-store.ts";
import type { LedgerQuery } from "./receipt-query.ts";
import { fileRevision } from "./snapshot-cache.ts";
import { parseMarket } from "./snapshot-data.ts";

export {
  bounds,
  eventRow,
  factoryFile,
  factorySnapshot,
  indexedAccount,
  ledgerFile,
  openActivityLedger,
  openLedger,
  origin,
  recentFile,
  reportFile,
} from "./ledger-store.ts";
export { ledgerPage, receiptAccounts, receiptFilter, receiptSelection } from "./receipt-query.ts";

export type Ledger = { head: Anchor; reserves: Reserve[]; total: number };
export type MarketHistory = Ledger & {
  addresses: number;
  verified: number;
  dailySlices: ActivitySlice[];
  hourlySlices: ActivitySlice[];
  addressCounts: Record<string, number>;
};

let cache: { version: string; report: MarketHistory } | undefined;
export function marketHistory() {
  if (!existsSync(reportFile)) return null;
  const version = fileRevision(reportFile);
  if (cache?.version !== version) {
    const db = new DatabaseSync(reportFile, { readOnly: true });
    try {
      const report = parseMarket(db.prepare("SELECT body FROM report").get()?.body);
      cache = { version, report };
    } finally {
      db.close();
    }
  }
  return cache.report;
}
export function ledgerSafe(address: Address, headOnly = false) {
  const history = marketHistory();
  if (!history) return null;
  const { head } = history;
  const db = openLedger(head);
  if (!db) return null;
  try {
    const events = headOnly
      ? []
      : db
          .prepare("SELECT * FROM events WHERE safe=? AND seq>=? AND seq<? ORDER BY seq DESC")
          .all(address, head.first * 1e6, (head.last + 1) * 1e6)
          .map((r) => eventRow(r, head));
    return { head, events };
  } finally {
    db.close();
  }
}
// Only whole chart windows can use the inexpensive precomputed count.
export function marketCount(report: MarketHistory, query: LedgerQuery) {
  if (query.min || query.accounts) return;
  const end = report.head.time + 1;
  if (query.to !== end) return;
  const elapsed = end - query.from;
  if (query.from !== origin(report.head) && ![1, 7, 30, 90].some((days) => elapsed === days * 86400)) return;
  const bins =
    elapsed === 86400 ? report.hourlySlices : report.dailySlices.filter((s) => s.start + 86400 > query.from);
  return sumActivity(bins, query.kind === "all" ? activityKinds : [query.kind]).events;
}
