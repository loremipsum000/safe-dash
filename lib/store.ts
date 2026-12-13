import { parseCapture } from "./snapshot-data.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import seed from "../data/seed.json" with { type: "json" };
import type { IndexedEvent } from "./chain.ts";
import { minimumAmounts } from "./receipt-schema.ts";
import { receiptAmounts, ROWS_PER_PAGE } from "./domain.ts";
import type {
  ActivityKind,
  ActivityReceiptPage,
  ActivityReceiptQuery,
  Address,
  Capture,
  MarketEvent,
} from "./types.ts";

const database = join(process.cwd(), "data", "monitor.sqlite");
type BlockRange = { from: number; to: number };

export function readCapture(): Capture {
  if (!existsSync(database)) return seed as Capture;
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const ready = db.prepare("SELECT name FROM sqlite_master WHERE name = 'capture'").get();
    const row = ready ? db.prepare("SELECT body FROM capture WHERE id = 1").get() : undefined;
    return row ? parseCapture(row.body) : (seed as Capture);
  } finally {
    db.close();
  }
}

export function readSafeActivity(address: Address, capture: Capture): MarketEvent[] {
  if (capture.mode === "sample") return capture.recentReceipts.filter((row) => row.safe === address);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const first = Math.min(...capture.windows.map((window) => window.fromBlock));
    const rows = db
      .prepare(
        "SELECT body FROM activity WHERE safe = ? AND block BETWEEN ? AND ? ORDER BY block DESC, log_index DESC",
      )
      .all(address, first, capture.block);
    return rows.map((row) => JSON.parse(String(row.body)) as IndexedEvent).map(publicEvent);
  } finally {
    db.close();
  }
}

function indexedReceiptFilter(capture: Capture, query: ActivityReceiptQuery) {
  const windows = capture.windows.filter(
    (window) => query.kind === "all" || window.kinds.includes(query.kind),
  );
  if (!windows.length) return null;
  const cohort = capture.activitySafes ?? [
    ...new Set([
      ...capture.positions.map((position) => position.address),
      ...capture.missingPositions,
      ...capture.recentReceipts.map((event) => event.safe),
    ]),
  ];
  const filter = `
    FROM activity
    WHERE block BETWEEN ? AND ?
      AND safe IN (SELECT value FROM json_each(?))
      AND json_extract(body, '$.timestamp') >= ?
      AND json_extract(body, '$.timestamp') < ?
      ${query.kind === "all" ? "" : "AND kind = ?"}
  `;
  const params = [
    Math.min(...windows.map((window) => window.fromBlock)),
    capture.block,
    JSON.stringify(cohort),
    query.from,
    query.to,
  ];
  if (query.kind !== "all") params.push(query.kind);
  return { filter, params };
}

export function indexedActivityHistory(capture: Capture, from: number) {
  const query = indexedReceiptFilter(capture, { from, to: capture.timestamp + 1, kind: "all", page: 0 });
  if (!query) return [];
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    return db
      .prepare("SELECT body " + query.filter)
      .all(...query.params)
      .map((row) => JSON.parse(String(row.body)) as IndexedEvent);
  } finally {
    db.close();
  }
}

export function readIndexedActivityReceipts(
  capture: Capture,
  query: ActivityReceiptQuery,
  path = database,
): ActivityReceiptPage {
  const selection = indexedReceiptFilter(capture, query);
  if (!selection) return { events: [], total: 0, page: 0 };
  const { params } = selection;
  let filter = selection.filter;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (query.min) {
      const floors = minimumAmounts(capture.reserves, query.min);
      db.function("meets_minimum", { deterministic: true }, (id, amount) => {
        const minimum = floors.get(Number(id));
        return Number(minimum !== undefined && BigInt(String(amount)) >= minimum);
      });
      filter += " AND meets_minimum(json_extract(body, '$.reserveId'), json_extract(body, '$.amount'))";
    }
    db.exec("BEGIN");
    const total = Number(db.prepare("SELECT COUNT(*) AS count " + filter).get(...params)?.count ?? 0);
    const page = Math.min(query.page, Math.max(0, Math.ceil(total / ROWS_PER_PAGE) - 1));
    let order = "block DESC, log_index DESC";
    if (query.sort === "asc" || query.sort === "desc") {
      const amountKey = receiptAmounts(capture.reserves);
      db.function("token_amount", { deterministic: true }, (id, amount) =>
        amountKey(Number(id), String(amount)),
      );
      const direction = query.sort === "asc" ? "ASC" : "DESC";
      order = `token_amount(json_extract(body, '$.reserveId'), json_extract(body, '$.amount')) ${direction} NULLS LAST, ${order}`;
    }
    const events = db
      .prepare("SELECT body " + filter + " ORDER BY " + order + " LIMIT ? OFFSET ?")
      .all(...params, ROWS_PER_PAGE, page * ROWS_PER_PAGE)
      .map((row) => publicEvent(JSON.parse(String(row.body)) as IndexedEvent));
    return { events, total, page };
  } finally {
    db.close();
  }
}

export function publicEvent(event: IndexedEvent): MarketEvent {
  const { caller: _caller, ...publicFields } = event;
  return publicFields;
}

export function openIndex() {
  const db = new DatabaseSync(database);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS activity (
      hash TEXT NOT NULL, log_index INTEGER NOT NULL, block INTEGER NOT NULL,
      safe TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY (hash, log_index)
    );
    CREATE INDEX IF NOT EXISTS activity_block ON activity (block, log_index);
    CREATE INDEX IF NOT EXISTS activity_safe ON activity (safe, block);
    CREATE INDEX IF NOT EXISTS activity_kind ON activity (kind, block);
    CREATE TABLE IF NOT EXISTS scanned (
      kind TEXT NOT NULL, first_block INTEGER NOT NULL, last_block INTEGER NOT NULL,
      PRIMARY KEY (kind, first_block, last_block)
    );
    CREATE TABLE IF NOT EXISTS capture (
      id INTEGER PRIMARY KEY CHECK (id = 1), block INTEGER NOT NULL, body TEXT NOT NULL
    );
  `);

  return {
    gaps(kind: ActivityKind, range: BlockRange): BlockRange[] {
      const saved = db
        .prepare(
          "SELECT first_block, last_block FROM scanned WHERE kind = ? AND last_block >= ? AND first_block <= ? ORDER BY first_block",
        )
        .all(kind, range.from, range.to);
      const missing: BlockRange[] = [];
      let next = range.from;
      for (const page of saved) {
        const first = Number(page.first_block);
        const last = Number(page.last_block);
        if (first > next) missing.push({ from: next, to: first - 1 });
        next = Math.max(next, last + 1);
      }
      if (next <= range.to) missing.push({ from: next, to: range.to });
      return missing;
    },
    commit(kind: ActivityKind, range: BlockRange, events: IndexedEvent[]) {
      const insert = db.prepare("INSERT OR REPLACE INTO activity VALUES (?, ?, ?, ?, ?, ?)");
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const event of events) {
          insert.run(
            event.transaction,
            event.logIndex,
            event.block,
            event.safe,
            event.kind,
            JSON.stringify(event),
          );
        }
        db.prepare("INSERT OR IGNORE INTO scanned VALUES (?, ?, ?)").run(kind, range.from, range.to);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    activity(range: BlockRange): IndexedEvent[] {
      return db
        .prepare("SELECT body FROM activity WHERE block BETWEEN ? AND ? ORDER BY block DESC, log_index DESC")
        .all(range.from, range.to)
        .map((row) => JSON.parse(String(row.body)) as IndexedEvent);
    },
    borrowed(range: BlockRange): Address[] {
      return db
        .prepare("SELECT DISTINCT safe FROM activity WHERE kind = 'borrow' AND block BETWEEN ? AND ?")
        .all(range.from, range.to)
        .map((row) => String(row.safe) as Address);
    },
    publish(capture: Capture) {
      db.prepare(
        `
        INSERT INTO capture VALUES (1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET block = excluded.block, body = excluded.body
        WHERE excluded.block >= capture.block
      `,
      ).run(capture.block, JSON.stringify(capture));
    },
    close() {
      db.close();
    },
  };
}
