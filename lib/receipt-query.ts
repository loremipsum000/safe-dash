import { addressFilter } from "./address-filter.ts";
import { DatabaseSync } from "node:sqlite";
import type { Anchor } from "./discovery.ts";
import { bounds, eventRow, reportFile } from "./ledger-store.ts";
import { minimumAmounts, receiptIndex, receiptKey } from "./receipt-schema.ts";
import { receiptAmounts, ROWS_PER_PAGE } from "./domain.ts";
import { activityKinds, type ActivityReceiptPage, type ActivityReceiptQuery, type Reserve } from "./types.ts";

// Small matches use the ledger's (safe, seq) index. For broad searches use
// the predicate directly so a single character never materializes the directory.
const ownerLimit = 100;
type ReceiptAccounts = string[] | { fragment: string; labeled: string[] };

export function receiptFilter(column: "safe" | "address", accounts?: ReceiptAccounts) {
  if (!accounts) return { sql: "", args: [] };
  const member = column + " IN (SELECT value FROM json_each(?))";
  if (Array.isArray(accounts)) return { sql: " AND " + member, args: [JSON.stringify(accounts)] };
  return {
    sql: " AND (instr(" + column + ", ?) > 0 OR " + member + ")",
    args: [accounts.fragment, JSON.stringify(accounts.labeled)],
  };
}

export function receiptAccounts(text: string | undefined, labels: Record<string, string>, path = reportFile) {
  const q = typeof text === "string" ? text.trim().toLowerCase().slice(0, 80) : "";
  if (!q || q === "0x" || q === "0" || q === "x") return;
  const filter = addressFilter(q, labels);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db
      .prepare("SELECT address FROM directory WHERE period='All' AND " + filter.sql + " LIMIT ?")
      .all(...filter.args, ownerLimit + 1);
    if (rows.length <= ownerLimit) return rows.map((row) => String(row.address));
    const labeled = Object.keys(labels).filter((a) => labels[a].toLowerCase().includes(q));
    return { fragment: q, labeled };
  } finally {
    db.close();
  }
}
export type LedgerQuery = ActivityReceiptQuery & { accounts?: ReceiptAccounts };
// "units" stores significant digits prefixed by their length. Round the
// per-reserve threshold UP to the first qualifying token unit, then use
// the same exact, indexed ordering as the normal receipt sort.
export function receiptSelection(head: Anchor, query: LedgerQuery, reserves: Reserve[], db?: DatabaseSync) {
  const [lo, hi] = bounds(head, query.from, query.to);
  const k = query.kind === "all" ? -1 : activityKinds.indexOf(query.kind);
  let where = " WHERE seq >= ? AND seq < ?" + (k < 0 ? "" : " AND kind=?");
  const args: (number | string)[] = k < 0 ? [lo, hi] : [lo, hi, k];
  const filter = receiptFilter("safe", query.accounts);
  where += filter.sql;
  args.push(...filter.args);
  const targeted = Array.isArray(query.accounts) && query.accounts.length <= ownerLimit;
  // With both an action and an exact Safe, SQLite otherwise scans the
  // entire action index to find a handful of receipts.
  const sourceByOwner = " FROM events" + (targeted && db ? receiptIndex(db, "owner_events") : "");
  if (!query.min) return { k, lo, hi, source: targeted ? sourceByOwner : " FROM events", where, args };
  const key = receiptAmounts(reserves);
  const floors: (string | number)[] = [];
  for (const [id, raw] of minimumAmounts(reserves, query.min)) {
    floors.push(id, receiptKey(key(id, String(raw))!));
  }
  if (!floors.length) return { k, lo, hi, source: " FROM events", where: where + " AND 0", args };
  if (targeted) {
    const cases = " WHEN ? THEN ?".repeat(floors.length / 2);
    return {
      k,
      lo,
      hi,
      source: sourceByOwner,
      where: where + " AND units >= CASE reserve" + cases + " END",
      args: [...args, ...floors],
    };
  }
  const pairs = Array(floors.length / 2)
    .fill("(?,?)")
    .join(",");
  const source = " FROM (VALUES " + pairs + ") f JOIN events ON reserve=f.column1 AND units>=f.column2";
  return { k, lo, hi, source, where, args: [...floors, ...args] };
}
export function ledgerPage(
  db: DatabaseSync,
  head: Anchor,
  query: LedgerQuery,
  knownTotal?: number,
  reserves: Reserve[] = [],
): ActivityReceiptPage {
  const { k, lo, hi, source, where, args } = receiptSelection(head, query, reserves, db);
  const total = knownTotal ?? Number(db.prepare("SELECT count(*) AS n" + source + where).get(...args)?.n);
  const page = Math.min(query.page, Math.max(0, Math.ceil(total / ROWS_PER_PAGE) - 1));
  const sort =
    query.sort === "asc" ? "units ASC,seq DESC" : query.sort === "desc" ? "units DESC,seq ASC" : "seq DESC";
  if (query.min || query.accounts) {
    const hits = db
      .prepare("SELECT seq" + source + where + " ORDER BY " + sort + " LIMIT ? OFFSET ?")
      .all(...args, ROWS_PER_PAGE, page * ROWS_PER_PAGE);
    const lookup = db.prepare("SELECT * FROM events WHERE seq=?");
    return { total, page, events: hits.map((r) => eventRow(lookup.get(r.seq)!, head)) };
  }
  const byUnits = sort !== "seq DESC" && hi - lo > 7 * 43200 * 1e6;
  let index = k < 0 ? " NOT INDEXED" : receiptIndex(db, "kind_events");
  if (byUnits) {
    // The full ledger has amount indexes. Portable and older ledgers may
    // omit them, in which case SQLite can still order the matching rows.
    const name = k < 0 ? "amount_events" : "kind_amount";
    index = receiptIndex(db, name);
  }
  const rows = db
    .prepare("SELECT * FROM events" + index + where + " ORDER BY " + sort + " LIMIT ? OFFSET ?")
    .all(...args, ROWS_PER_PAGE, page * ROWS_PER_PAGE);
  return { total, page, events: rows.map((r) => eventRow(r, head)) };
}
