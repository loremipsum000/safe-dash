import { snapshotMode } from "./runtime.ts";
import { DatabaseSync } from "node:sqlite";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { cachePath, type Anchor } from "./discovery.ts";
import { ROWS_PER_PAGE, receiptAmounts } from "./domain.ts";
import {
  activityKinds,
  type ActivityReceiptPage,
  type ActivityReceiptQuery,
  type ActivitySlice,
  type Address,
  type MarketEvent,
  type Reserve,
} from "./types.ts";
import { sumActivity, type ActivityRange } from "./activity.ts";

export type Ledger = { head: Anchor; reserves: Reserve[]; total: number };
export type MarketHistory = Ledger & {
  addresses: number;
  verified: number;
  dailySlices: ActivitySlice[];
  hourlySlices: ActivitySlice[];
  counts: Record<string, number>;
};
export const recentFile = join(process.cwd(), "data", "recent-events.db");
export function openActivityLedger(head: Anchor) {
  return openLedger(head, snapshotMode ? recentFile : ledgerFile);
}
export const ledgerFile = join(cachePath, "market.sqlite");
export const reportFile = join(process.cwd(), "data", "market-history.db");
export const factoryFile = join(process.cwd(), "data", "factory.db");
export function factorySnapshot(path = factoryFile) {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  db.exec("PRAGMA busy_timeout=2000");
  try {
    const row = db.prepare("SELECT block,total FROM snapshot").get();
    return row ? { block: Number(row.block), total: Number(row.total) } : null;
  } finally {
    db.close();
  }
}
// A missing row differs from an active address outside the ether.fi factory.
export function indexedAccount(address: Address, path = reportFile): boolean | undefined {
  if (!existsSync(path)) return undefined;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare("SELECT verified FROM directory WHERE period='All' AND address=?").get(address);
    return row ? Boolean(row.verified) : undefined;
  } finally {
    db.close();
  }
}
export function origin(head: Anchor) {
  return head.time - (head.last - head.first) * 2;
}
let cache: { mtime: number; report: MarketHistory } | undefined;
export function marketHistory() {
  if (!existsSync(reportFile)) return null;
  const mtime = statSync(reportFile).mtimeMs;
  if (cache?.mtime !== mtime) {
    const db = new DatabaseSync(reportFile, { readOnly: true });
    try {
      cache = { mtime, report: JSON.parse(String(db.prepare("SELECT body FROM report").get()?.body)) };
    } finally {
      db.close();
    }
  }
  return cache.report;
}
export function eventRow(r: Record<string, unknown>, head: Anchor): MarketEvent {
  const block = Math.floor(Number(r.seq) / 1e6);
  return {
    block,
    logIndex: Number(r.seq) % 1e6,
    timestamp: head.time - (head.last - block) * 2,
    transaction: ("0x" + Buffer.from(r.tx as Uint8Array).toString("hex")) as Address,
    safe: String(r.safe) as Address,
    kind: activityKinds[Number(r.kind)],
    reserveId: Number(r.reserve),
    amount: String(r.amount),
    ...(r.extra ? JSON.parse(String(r.extra)) : {}),
  };
}
// Query half-open timestamp ranges against the same immutable ledger head as the chart.
export function bounds(head: Anchor, from: number, to: number) {
  const seq = (t: number) =>
    Math.max(head.first, Math.min(head.last + 1, head.last + Math.ceil((t - head.time) / 2))) * 1e6;
  return [seq(from), seq(to)] as const;
}
export function openLedger(head: Anchor, path = ledgerFile) {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  if (db.prepare("SELECT 1 FROM indexed WHERE block=? AND hash=?").get(head.last, head.hash)) return db;
  db.close();
  return null;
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
// Resolve address fragments and labels against the smaller directory before
// using the receipt ledger's (safe, seq) index. An empty result still filters.
export function receiptAccounts(text: string | undefined, labels: Record<string, string>, path = reportFile) {
  const q = typeof text === "string" ? text.trim().toLowerCase().slice(0, 80) : "";
  if (!q || q === "0x" || q === "0" || q === "x") return;
  const matches = Object.keys(labels).filter((a) => labels[a].toLowerCase().includes(q));
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare(
        "SELECT address FROM directory WHERE period='All' AND (instr(address,?)>0 OR address IN (SELECT value FROM json_each(?)))",
      )
      .all(q, JSON.stringify(matches))
      .map((row) => String(row.address));
  } finally {
    db.close();
  }
}
type LedgerQuery = ActivityReceiptQuery & { accounts?: string[] };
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
// "units" stores significant digits prefixed by their length. Round the
// per-reserve threshold UP to the first qualifying token unit, then use
// the same exact, indexed ordering as the normal receipt sort.
export function receiptSelection(head: Anchor, query: LedgerQuery, reserves: Reserve[]) {
  const [lo, hi] = bounds(head, query.from, query.to);
  const k = query.kind === "all" ? -1 : activityKinds.indexOf(query.kind);
  let where = " WHERE seq >= ? AND seq < ?" + (k < 0 ? "" : " AND kind=?");
  const args: (number | string)[] = k < 0 ? [lo, hi] : [lo, hi, k];
  if (query.accounts) {
    where += " AND safe IN (SELECT value FROM json_each(?))";
    args.push(JSON.stringify(query.accounts));
  }
  // A label or short list of addresses is more selective than a market-wide
  // action or amount index. Keep broad substring searches on the normal plan.
  const targeted = query.accounts && query.accounts.length <= 100;
  const sourceByOwner = " FROM events INDEXED BY owner_events";
  if (!query.min) return { k, lo, hi, source: targeted ? sourceByOwner : " FROM events", where, args };
  const key = receiptAmounts(reserves);
  const floors: (string | number)[] = [];
  for (const r of reserves) {
    if (!r.price || BigInt(r.price) <= 0n) continue;
    const price = BigInt(r.price);
    const raw = (BigInt(query.min) * 10n ** BigInt(8 + r.decimals) + price - 1n) / price;
    const digits = key(r.id, raw.toString())!.replace(/^0+/, "");
    floors.push(r.id, String(digits.length).padStart(3, "0") + digits);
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
  const { k, lo, hi, source, where, args } = receiptSelection(head, query, reserves);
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
  const index = byUnits
    ? " INDEXED BY " + (k < 0 ? "amount_events" : "kind_amount")
    : k < 0
      ? " NOT INDEXED"
      : " INDEXED BY kind_events";
  const rows = db
    .prepare("SELECT * FROM events" + index + where + " ORDER BY " + sort + " LIMIT ? OFFSET ?")
    .all(...args, ROWS_PER_PAGE, page * ROWS_PER_PAGE);
  return { total, page, events: rows.map((r) => eventRow(r, head)) };
}

export type DirectoryRow = {
  address: Address;
  verified: number;
  first: number;
  last: number;
  events: number;
  volume: number;
  supply: number;
  borrow: number;
  repay: number;
  withdraw: number;
  liquidation: number;
};
function directorySelection(
  db: DatabaseSync,
  period: ActivityRange,
  kind: ActivityReceiptQuery["kind"],
  params: Record<string, string | undefined>,
  labels: Record<string, string>,
  registry: string,
  download: boolean,
) {
  const size = ROWS_PER_PAGE;
  const query = typeof params.q === "string" ? params.q.slice(0, 80).toLowerCase().trim() : "";
  const matches = Object.keys(labels).filter((a) => labels[a].toLowerCase().includes(query));
  const factory = factorySnapshot(registry);
  const deployed = params.scope === "deployed" && kind === "all" && !!factory;
  const metrics = ["first", "last", "events", "volume", ...activityKinds];
  const sort =
    metrics.find((k) => params.sort === k) ?? (deployed ? "ordinal" : kind === "all" ? "volume" : kind);
  const asc = params.dir === "asc" && sort !== "ordinal";
  const direction = asc ? " ASC" : " DESC";
  const searchArgs = query ? [query, JSON.stringify(matches)] : [];
  const search = "(instr(address,?)>0 OR address IN (SELECT value FROM json_each(?)))";
  function pagination(count: number) {
    const page = Math.min(
      Math.max(0, Math.floor(Number(params.page) || 0)),
      Math.max(0, Math.ceil(count / size) - 1),
    );
    return { page, count, size, sort, asc, factory, deployed };
  }
  if (deployed) {
    db.exec("PRAGMA busy_timeout=2000");
    db.prepare("ATTACH DATABASE ? AS deployed").run(registry);
    // Keep dormant Safes out of the lending aggregates. Only join the requested
    // page unless a value from the lending ledger determines the order.
    // An append between the snapshot read and this query belongs to the next page refresh.
    const source = " FROM deployed.safes WHERE ordinal < ?" + (query ? " AND " + search : "");
    const registryArgs = [factory.total, ...searchArgs];
    const paging = pagination(
      query ? Number(db.prepare("SELECT count(*) AS n" + source).get(...registryArgs)?.n) : factory.total,
    );
    const byDeployment = sort === "ordinal";
    const limit = download ? "" : " LIMIT ? OFFSET ?";
    const slice = "SELECT ordinal,address" + source + (byDeployment ? " ORDER BY ordinal DESC" + limit : "");
    const fields = metrics.map((key) => "coalesce(d." + key + ",0) AS " + key).join(",");
    const order = byDeployment ? "f.ordinal DESC" : sort + direction + ",f.ordinal DESC" + limit;
    const bounds = download ? [] : [size, paging.page * size];
    return {
      paging,
      stmt: db.prepare(
        "SELECT f.address,1 AS verified," +
          fields +
          " FROM (" +
          slice +
          ") AS f LEFT JOIN directory d ON d.period=? AND d.address=f.address ORDER BY " +
          order,
      ),
      args: [...registryArgs, ...(byDeployment ? [...bounds, period] : [period, ...bounds])],
    };
  }
  const condition = ["period=?"];
  const args = [period] as string[];
  if (kind !== "all") condition.push("n_" + kind + ">0");
  if (download || params.scope === "verified" || params.scope === "deployed") condition.push("verified=1");
  if (params.scope === "large") condition.push("max(supply,withdraw,borrow,repay)>=100000");
  if (query) {
    condition.push(search);
    args.push(...searchArgs);
  }
  const where = " FROM directory WHERE " + condition.join(" AND ");
  const count = Number(db.prepare("SELECT count(*) AS n" + where).get(...args)?.n);
  const paging = pagination(count);
  return {
    paging,
    stmt: db.prepare(
      "SELECT address,verified,first,last,events,volume,supply,withdraw,borrow,repay,liquidation" +
        where +
        " ORDER BY " +
        sort +
        direction +
        ",address" +
        (download ? "" : " LIMIT ? OFFSET ?"),
    ),
    args: download ? args : [...args, size, paging.page * size],
  };
}
export function directoryPage(
  period: ActivityRange,
  kind: ActivityReceiptQuery["kind"],
  params: Record<string, string | undefined>,
  labels: Record<string, string>,
  path = reportFile,
  registry = factoryFile,
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const { paging, stmt, args } = directorySelection(db, period, kind, params, labels, registry, false);
    return { ...paging, rows: stmt.all(...args).map((r) => ({ ...r }) as DirectoryRow) };
  } finally {
    db.close();
  }
}
export function* matchingAccounts(
  period: ActivityRange,
  kind: ActivityReceiptQuery["kind"],
  params: Record<string, string | undefined>,
  labels: Record<string, string>,
  path = reportFile,
  registry = factoryFile,
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const { stmt, args } = directorySelection(db, period, kind, params, labels, registry, true);
    for (const row of stmt.iterate(...args)) yield row as DirectoryRow;
  } finally {
    db.close();
  }
}
