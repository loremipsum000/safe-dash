import { addressFilter } from "./address-filter.ts";
import type { ExportWindow } from "./export-window.ts";
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { fileRevision } from "./snapshot-cache.ts";
import { parseCensus } from "./snapshot-data.ts";
import { join } from "node:path";
import { assetBreakdown, bandOf, bands, portfolio } from "./portfolio.ts";
import { tiers } from "./exposure.ts";
import { factoryFile, reportFile } from "./ledger-store.ts";
import { ROWS_PER_PAGE } from "./domain.ts";
import { type Observation } from "./notifications.ts";
import type { Anchor } from "./discovery.ts";
import type { Address, Position, Reserve } from "./types.ts";

export const censusFile = join(process.cwd(), "data", "positions.db");
export type Coverage = { head: Anchor; reserves: Reserve[]; participants: number; total: number };
export function summarizeCensus(coverage: Coverage, positions: Position[]) {
  const { reserves, head } = coverage;
  const distribution = bands.map(() => ({ debt: 0, count: 0 }));
  for (const p of positions) {
    const b = bandOf(p);
    if (b >= 0) {
      distribution[b].count++;
      distribution[b].debt += Number(p.debt + "e-53");
    }
  }
  return {
    ...coverage,
    since: head.time,
    open: positions.length,
    enabled: positions.filter((p) => BigInt(p.collateral) > 0n).length,
    point: { ...portfolio(positions), timestamp: head.time },
    distribution,
    exposure: {
      collateral: assetBreakdown(positions, reserves, "collateral"),
      debt: assetBreakdown(positions, reserves, "debt"),
    },
  };
}
export type Census = ReturnType<typeof summarizeCensus>;
export function registry(db: DatabaseSync, file: string) {
  db.exec("PRAGMA busy_timeout=5000");
  db.prepare("ATTACH DATABASE ? AS registry").run(file);
}

let cache: { path: string; version: string; report: Census } | undefined;
export function readCensus(path = censusFile): Census | null {
  if (!existsSync(path)) return null;
  const version = fileRevision(path);
  if (cache?.path === path && cache.version === version) return cache.report;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const report = parseCensus(db.prepare("SELECT body FROM report").get()?.body);
    cache = { path, version, report };
    return report;
  } finally {
    db.close();
  }
}

// Short windows retain the actual publication times. For longer views, send at
// most one observation per day and the opening point of the selected window.
export function censusHistory(census: Census, path = censusFile) {
  const db = new DatabaseSync(path, { readOnly: true });
  const end = census.head.time;
  const latest = [census.point];
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='timeline'").get())
      return { history: latest, hourly: latest };
    const select = (span: number, bucket: number) => {
      const points = db
        .prepare(
          `SELECT body, max(time) AS observed FROM timeline WHERE time>? AND time<=?
        GROUP BY CAST((? - time) / ? AS INTEGER) ORDER BY observed`,
        )
        .all(end - span, end, end, bucket)
        .map((r) => JSON.parse(String(r.body)) as Census["point"]);
      if (!points.length || points.at(-1)!.timestamp !== end) return latest;
      return points;
    };
    return { history: select(91 * 86400, 86400), hourly: select(86400, 1) };
  } finally {
    db.close();
  }
}

export function unpack(address: Address, body: string | null): Position {
  if (!body) return { address, collateral: "0", debt: "0", healthFactor: null, balances: [] };
  const [collateral, debt, healthFactor, items] = JSON.parse(body) as [
    string,
    string,
    string | null,
    [number, string, string, number][],
  ];
  return {
    address,
    collateral,
    debt,
    healthFactor,
    balances: items.map(([reserveId, supplied, debt, use]) => ({
      reserveId,
      supplied,
      debt,
      collateral: !!use,
    })),
  };
}
export type PositionQuery = {
  sort?: string;
  dir?: string;
  q?: string;
  filter?: string;
  min?: string;
  view?: string;
  page?: string;
};
// Older snapshots only stored a participant count. Recover the set up to
// this exact block, without counting events from a newer directory publication.
function prepareAudience(db: DatabaseSync, report: Census) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='exited'").get()) return;
  db.prepare("ATTACH DATABASE ? AS market").run(reportFile);
  db.exec("CREATE TEMP TABLE exited(id INTEGER PRIMARY KEY)");
  const verified = " FROM market.directory WHERE period='All' AND verified=1 AND first<=?";
  if (db.prepare("SELECT count(*) AS n" + verified).get(report.head.time)?.n !== report.participants)
    throw Error("Incomplete participation history");
  db.prepare(
    "INSERT INTO exited SELECT f.ordinal FROM registry.safes f JOIN (SELECT address" +
      verified +
      ") h ON h.address=f.address JOIN positions p ON p.id=f.ordinal WHERE p.body IS NULL",
  ).run(report.head.time);
}
function positionSelection(query: PositionQuery, labels: Record<string, string>) {
  const terms: string[] = [],
    args: (string | number)[] = [];
  const min = tiers.find((t) => t === Number(query.min));
  if (min) {
    terms.push("(collateral>=? OR debt>=?)");
    args.push(min, min);
  }
  if (query.filter === "borrowers") terms.push("debt>0");
  if (query.filter === "suppliers") terms.push("body IS NOT NULL AND debt=0");
  if (query.filter === "exited") terms.push("id IN (SELECT id FROM exited)");
  if (query.filter === "unused") terms.push("body IS NULL AND id NOT IN (SELECT id FROM exited)");
  if (query.filter === "no-debt") terms.push("coalesce(debt,0)=0");
  if (query.filter === "open") terms.push("body IS NOT NULL");
  // Mirror the partial index. Supply-only and empty rows have no risk band.
  if (query.view === "risk") terms.push("band>=0 AND band IN (0,1)");
  if (query.view === "largest")
    terms.push("id IN (SELECT id FROM positions WHERE debt>0 ORDER BY debt DESC,id DESC LIMIT 10)");
  if (/^band-[0-6]$/.test(query.view ?? "")) {
    terms.push("band>=0 AND band=?");
    args.push(Number(query.view!.slice(5)));
  }
  if (/^[cd]\d{1,5}$/.test(query.view ?? "")) {
    terms.push("instr(assets,?)>0");
    args.push("," + query.view + ",");
  }
  const needle = query.q?.trim().toLowerCase().slice(0, 80);
  if (needle) {
    const match = addressFilter(needle, labels, true);
    terms.push("id IN (SELECT ordinal FROM registry.safes WHERE " + match.sql + ")");
    args.push(...match.args);
  }
  const where = terms.length ? " WHERE " + terms.join(" AND ") : "";
  const sort = ["debt", "collateral", "ratio", "health"].find((k) => query.sort === k) ?? "health";
  const direction = query.dir === "asc" || (!query.dir && sort === "health") ? "ASC" : "DESC";
  const order =
    (sort === "health" || sort === "ratio" ? sort + " IS NULL," : "") +
    sort +
    " " +
    direction +
    (sort === "debt" ? "" : ",debt DESC") +
    ",id DESC";
  return { args, where, order };
}
// Keep the snapshot open for the entire download, even during a new publication.
export function* matchingPositions(
  query: PositionQuery,
  labels: Record<string, string>,
  path = censusFile,
  factory = factoryFile,
  batch?: ExportWindow,
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    registry(db, factory);
    const { where, order, args } = positionSelection(query, labels);
    const report = parseCensus(db.prepare("SELECT body FROM report").get()?.body);
    prepareAudience(db, report);
    const { head } = report;
    const bounds = batch?.bounds(
      where ? Number(db.prepare("SELECT count(*) n FROM positions" + where).get(...args)?.n) : report.total,
      head.time,
    );
    const records = db.prepare(
      "SELECT (SELECT address FROM registry.safes WHERE ordinal=positions.id) AS address,body,id IN (SELECT id FROM exited) AS exited FROM positions" +
        where +
        " ORDER BY " +
        order +
        (bounds ? " LIMIT ? OFFSET ?" : ""),
    );
    for (const r of records.iterate(...args, ...(bounds ?? [])))
      yield {
        position: unpack(r.address as Address, r.body as string | null),
        exited: Boolean(r.exited),
        block: head.last,
        time: head.time,
      };
  } finally {
    db.close();
  }
}
export function censusPage(
  query: PositionQuery,
  labels: Record<string, string>,
  path = censusFile,
  factory = factoryFile,
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    registry(db, factory);
    const report = parseCensus(db.prepare("SELECT body FROM report").get()?.body);
    prepareAudience(db, report);
    const { where, order, args } = positionSelection(query, labels);
    const count = where
      ? Number(db.prepare("SELECT count(*) n FROM positions" + where).get(...args)?.n)
      : report.total;
    const page = Math.min(
      Math.max(0, Math.floor(Number(query.page) || 0)),
      Math.max(0, Math.ceil(count / ROWS_PER_PAGE) - 1),
    );
    const data = db
      .prepare(
        "SELECT id,body,id IN (SELECT id FROM exited) AS exited FROM positions" +
          where +
          " ORDER BY " +
          order +
          " LIMIT ? OFFSET ?",
      )
      .all(...args, ROWS_PER_PAGE, page * ROWS_PER_PAGE);
    const get = db.prepare("SELECT address FROM registry.safes WHERE ordinal=?");
    const rows = data.map((r) => unpack(get.get(r.id)?.address as Address, r.body as string | null));
    const exited = rows.filter((_, i) => data[i].exited).map((p) => p.address);
    return { rows, exited, count, page, block: report.head.last };
  } finally {
    db.close();
  }
}
export type CensusPage = ReturnType<typeof censusPage>;
export function censusChanges(path = censusFile): Observation[] {
  if (!existsSync(path)) return [];
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='health_changes'").get()) return [];
    return db
      .prepare("SELECT body FROM health_changes ORDER BY time DESC")
      .all()
      .map((row) => JSON.parse(String(row.body)));
  } finally {
    db.close();
  }
}
