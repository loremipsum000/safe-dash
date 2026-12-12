import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { positionSeries } from "./position-history.ts";
import { captureReceipts } from "./activity-receipts.ts";
import {
  detectPositions,
  detectTransactions,
  monitorDays,
  type Notice,
  type Movement,
} from "./notifications.ts";
import type { WhaleReport } from "./whales.ts";
import type { Capture, DailyPositions } from "./types.ts";

const file = join(process.cwd(), "data", "signals.sqlite");
const span = monitorDays * 86400;
type Cursor = { block: number; timestamp: number; hash: string; checked: number };
export function openMonitor(capture: Capture, path = file, report?: WhaleReport | null) {
  const db = new DatabaseSync(path);
  db.exec(`
 PRAGMA busy_timeout=5000;
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS cursor(base TEXT PRIMARY KEY,block INTEGER,time INTEGER,hash TEXT,checked INTEGER);
 CREATE TABLE IF NOT EXISTS signals(base TEXT,id TEXT,time INTEGER,body TEXT,PRIMARY KEY(base,id));
 CREATE TABLE IF NOT EXISTS samples(base TEXT,time INTEGER,body TEXT,PRIMARY KEY(base,time));
 `);
  const base = report ? "scan:" + report.head.hash + ":" + report.days : sourceId(capture);
  const read = () => {
    const row = db.prepare("SELECT * FROM cursor WHERE base=?").get(base);
    return row
      ? {
          block: Number(row.block),
          timestamp: Number(row.time),
          hash: String(row.hash),
          checked: Number(row.checked),
        }
      : report
        ? { block: report.head.last, timestamp: report.head.time, hash: report.head.hash, checked: 0 }
        : { block: capture.block, timestamp: capture.timestamp, hash: capture.blockHash, checked: 0 };
  };
  return {
    read,
    close: () => db.close(),
    save(previous: Cursor, current: Cursor, events: Movement[], days: DailyPositions[]) {
      db.exec("BEGIN IMMEDIATE");
      try {
        if (read().block !== previous.block || current.block < previous.block)
          throw new Error("Monitor cursor changed");
        const insert = db.prepare("INSERT OR IGNORE INTO signals VALUES(?,?,?,?)");
        for (const row of events)
          insert.run(
            base,
            [row.transaction, row.safe, row.kind].join(":"),
            row.timestamp,
            JSON.stringify(row),
          );
        const sample = db.prepare("INSERT OR IGNORE INTO samples VALUES(?,?,?)");
        for (const day of days) sample.run(base, day.timestamp, JSON.stringify(day));
        db.prepare("INSERT OR REPLACE INTO cursor VALUES(?,?,?,?,?)").run(
          base,
          current.block,
          current.timestamp,
          current.hash,
          current.checked,
        );
        for (const table of ["signals", "samples"])
          db.prepare("DELETE FROM " + table + " WHERE time<?").run(current.timestamp - span);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    extra() {
      return {
        cursor: read(),
        events: db
          .prepare("SELECT body FROM signals WHERE base=?")
          .all(base)
          .map((row) => JSON.parse(String(row.body)) as Movement),
        days: db
          .prepare("SELECT body FROM samples WHERE base=? ORDER BY time")
          .all(base)
          .map((row) => JSON.parse(String(row.body)) as DailyPositions),
      };
    },
  };
}

// An index refresh can change discovery scope or history at the same block.
function sourceId(c: Capture) {
  return createHash("sha256")
    .update(
      [
        c.blockHash,
        c.mode,
        c.windows.map((w) => [w.fromBlock, w.toBlock, ...w.kinds].join("/")).join(","),
        c.positions
          .map((p) => p.address)
          .sort()
          .join(","),
      ].join(":"),
    )
    .digest("hex");
}
let last: { hash: string; movements: Movement[] } | undefined;
export function notificationFeed(capture: Capture, path = file, report?: WhaleReport | null) {
  const store = existsSync(path) ? openMonitor(capture, path, report) : null;
  let extra;
  try {
    extra = store?.extra();
  } finally {
    store?.close();
  }
  if (report) {
    const end = extra?.cursor.timestamp ?? report.head.time;
    const from = Math.max(end - span, report.head.time - report.days * 86400);
    const events = [...report.notices, ...(extra?.events ?? [])];
    if (extra?.days.length) {
      const samples = Array.from({ length: report.days + 1 }, (_, i) => ({
        block: report.head.last - (report.days - i) * 43200,
        timestamp: report.head.time - (report.days - i) * 86400,
        positions: report.rows.map(({ address, series }) => {
          const [collateral, debt, hf] = series[i];
          return {
            address,
            collateral: String(BigInt(Math.round(collateral * 1e6)) * 10n ** 20n),
            debt: String(BigInt(Math.round(debt * 1e6)) * 10n ** 47n),
            healthFactor: hf === null ? null : String(BigInt(Math.round(hf * 1e18))),
            balances: null,
          };
        }),
      }));
      const changed = detectPositions([...samples, ...extra.days].filter((d) => d.timestamp >= from));
      events.push(...changed.filter((e) => e.timestamp > report.head.time));
    }
    return {
      events: events
        .filter((e) => e.timestamp > from && e.timestamp <= end)
        .sort((a, b) => b.timestamp - a.timestamp || a.safe.localeCompare(b.safe)),
      end,
      from,
      checked: extra?.cursor.checked ?? 0,
      observations: report.days + 1 + (extra?.days.length ?? 0),
    };
  }
  const end = extra?.cursor.timestamp ?? capture.timestamp;
  const tracked = new Set(capture.positions.map((x) => x.address));
  const id = sourceId(capture);
  if (last?.hash !== id) {
    last = {
      hash: id,
      movements: detectTransactions(
        captureReceipts(capture).filter((e) => tracked.has(e.safe)),
        capture.reserves,
      ),
    };
  }
  const days = [...positionSeries(capture), ...(extra?.days ?? [])].filter((d) => d.timestamp >= end - span);
  const events: Notice[] = [...last.movements, ...(extra?.events ?? []), ...detectPositions(days)]
    .filter((e) => e.timestamp > end - span && e.timestamp <= end)
    .sort((a, b) => b.timestamp - a.timestamp || a.safe.localeCompare(b.safe));
  return {
    events,
    end,
    checked: extra?.cursor.checked ?? 0,
    observations: days.length,
    from: Math.max(end - span, Math.min(...capture.windows.map((w) => w.from), capture.timestamp)),
  };
}
