import { DatabaseSync } from "node:sqlite";
import { existsSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { assetBreakdown, bandOf, bands, portfolio } from "./portfolio.ts";
import { tiers } from "./exposure.ts";
import { factoryFile, reportFile } from "./market-history.ts";
import { ROWS_PER_PAGE, NEAR, WAD, formatHealth } from "./domain.ts";
import { largeBalance, smallBalance, monitorDays, type Observation } from "./notifications.ts";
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
function registry(db: DatabaseSync, file: string) {
  db.exec("PRAGMA busy_timeout=5000");
  db.prepare("ATTACH DATABASE ? AS registry").run(file);
}

// Preserve each day's high for large balances. This also catches exits where
// the account no longer has a row with balances in the new snapshot.
function recordBalanceChanges(
  db: DatabaseSync,
  before: DatabaseSync | undefined,
  previous: Census | null,
  head: Anchor,
) {
  type Metric = "debt" | "collateral";
  type High = { id: number; metric: Metric; time: number; amount: string };
  const highs = new Map<string, High[]>();
  const earliest = head.time - monitorDays * 86400;
  function high(row: High) {
    const key = row.id + row.metric;
    const series = highs.get(key) ?? [];
    // A newer peak supersedes all smaller values, including those on older days.
    while (series.length && BigInt(series.at(-1)!.amount) <= BigInt(row.amount)) series.pop();
    if (!series.length || Math.floor(series.at(-1)!.time / 86400) !== Math.floor(row.time / 86400))
      series.push(row);
    highs.set(key, series);
  }
  // Include a dollar of slack in the SQL prefilter for older rounded REAL values. Check the exact units below.
  function seed(source: DatabaseSync, time: number) {
    for (const row of source
      .prepare("SELECT id,body FROM positions WHERE collateral>=? OR debt>=?")
      .all(largeBalance - 1, largeBalance - 1)) {
      const [collateral, debt] = JSON.parse(String(row.body)) as [string, string];
      if (BigInt(collateral) >= BigInt(largeBalance) * 10n ** 26n)
        high({ id: Number(row.id), metric: "collateral", time, amount: collateral });
      if (BigInt(debt) >= BigInt(largeBalance) * 10n ** 53n)
        high({ id: Number(row.id), metric: "debt", time, amount: debt });
    }
  }
  if (before && previous && previous.head.time >= earliest) {
    if (before.prepare("SELECT 1 FROM sqlite_master WHERE name='highs'").get()) {
      for (const row of before.prepare("SELECT * FROM highs WHERE time>=? ORDER BY time").all(earliest))
        high(row as High);
    } else seed(before, previous.head.time);
  }
  db.exec("CREATE TABLE highs(id INTEGER,metric TEXT,time INTEGER,amount TEXT)");
  const save = db.prepare("INSERT INTO highs VALUES (?,?,?,?)");
  const add = db.prepare("INSERT INTO health_changes VALUES(?,?)");
  const current = db.prepare(
    "SELECT body,address FROM positions JOIN registry.safes ON ordinal=id WHERE id=?",
  );
  for (const [key, series] of highs) {
    const peak = series[0];
    const row = current.get(peak.id)!;
    const units = peak.metric === "debt" ? 10n ** 53n : 10n ** 26n;
    const amount = BigInt(unpack(row.address as Address, row.body as string | null)[peak.metric]);
    if (amount < BigInt(smallBalance) * units) {
      const event: Observation = {
        kind: "drop",
        metric: peak.metric,
        safe: row.address as Address,
        block: head.last,
        timestamp: head.time,
        peakTime: peak.time,
        peak: Number(peak.amount + (peak.metric === "debt" ? "e-53" : "e-26")),
        value: Number(amount + (peak.metric === "debt" ? "e-53" : "e-26")),
      };
      add.run(head.time, JSON.stringify(event));
      highs.delete(key);
    }
  }
  seed(db, head.time);
  for (const series of highs.values()) for (const h of series) save.run(h.id, h.metric, h.time, h.amount);
}

// Ordinals refer to the append-only factory index. Store a row for every checked
// Safe, but avoid duplicating addresses or serializing hundreds of thousands of zeros.
export function publishCensus(
  { active, ...coverage }: Omit<Coverage, "participants"> & { active: Address[] },
  positions: Position[],
  path = censusFile,
  factory = factoryFile,
) {
  const { head, total } = coverage;
  const participants = active.length;
  const prior = readCensus(path);
  if (prior && prior.head.last >= head.last) return;
  if (!total || participants > total || positions.length > total) throw Error("Invalid census size");
  const tmp = path + "." + process.pid + ".tmp";
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  try {
    registry(db, factory);
    const info = db.prepare("SELECT total,block,hash FROM registry.snapshot").get();
    if (
      !info ||
      Number(info.block) < head.last ||
      Number(info.total) < total ||
      (Number(info.block) === head.last && (info.hash !== head.hash || Number(info.total) !== total))
    )
      throw Error("Registry does not cover this position snapshot");
    const ids = new Map(
      db
        .prepare("SELECT ordinal,address FROM registry.safes WHERE ordinal<?")
        .all(total)
        .map((r) => [String(r.address), Number(r.ordinal)]),
    );
    if (ids.size !== total) throw Error("Incomplete factory list");
    db.exec(`PRAGMA main.journal_mode=OFF;PRAGMA main.synchronous=OFF;
 CREATE TABLE report(body TEXT);
 CREATE TABLE exited(id INTEGER PRIMARY KEY);
 CREATE TABLE positions(id INTEGER PRIMARY KEY, collateral REAL, debt REAL, health REAL, ratio REAL, band INTEGER, assets TEXT, body TEXT);
 BEGIN;`);
    const save = db.prepare("INSERT INTO positions VALUES(?,?,?,?,?,?,?,?)");
    for (const p of positions) {
      const id = ids.get(p.address);
      if (
        id == null ||
        !p.balances ||
        !p.balances.length ||
        BigInt(p.debt) > 0n !== (p.healthFactor !== null)
      )
        throw Error("Incomplete Safe " + p.address);
      const c = Number(p.collateral + "e-26"),
        d = Number(p.debt + "e-53");
      const assets = p.balances
        .map(
          (b) =>
            (b.collateral && BigInt(b.supplied) > 0n ? "c" + b.reserveId + "," : "") +
            (BigInt(b.debt) > 0n ? "d" + b.reserveId + "," : ""),
        )
        .join("");
      const body = JSON.stringify([
        p.collateral,
        p.debt,
        p.healthFactor,
        p.balances.map((b) => [b.reserveId, b.supplied, b.debt, +b.collateral]),
      ]);
      save.run(
        id,
        c,
        d,
        p.healthFactor === null ? null : Number(p.healthFactor) / 1e18,
        c ? d / c : null,
        bandOf(p),
        "," + assets,
        body,
      );
    }

    // Only the small set of former participants needs additional storage.
    // The active list and balances are both pinned to the census block.
    const funded = new Set(positions.map((p) => p.address));
    const exit = db.prepare("INSERT INTO exited VALUES(?)");
    for (const address of active) {
      if (funded.has(address)) continue;
      const id = ids.get(address);
      if (id === undefined) throw Error("Unknown historical participant");
      exit.run(id);
    }
    db.prepare("INSERT OR IGNORE INTO positions(id) SELECT ordinal FROM registry.safes WHERE ordinal<?").run(
      total,
    );
    if (Number(db.prepare("SELECT count(*) n FROM positions").get()?.n) !== total)
      throw Error("Incomplete census");
    const meta = summarizeCensus({ ...coverage, participants }, positions);
    if (meta.exposure.debt.missing || meta.exposure.collateral.missing)
      throw Error("Incomplete reserve prices");
    db.exec(
      "CREATE TABLE health_changes(time INTEGER,body TEXT);CREATE TABLE timeline(time INTEGER PRIMARY KEY,body TEXT)",
    );
    const recordPoint = db.prepare("INSERT OR REPLACE INTO timeline VALUES(?,?)");
    const cutoff = head.time - 91 * 86400;
    if (prior) {
      meta.since = prior.since ?? prior.head.time;
      const before = new DatabaseSync(path, { readOnly: true });
      try {
        const add = db.prepare("INSERT INTO health_changes VALUES(?,?)");
        if (before.prepare("SELECT 1 FROM sqlite_master WHERE name='health_changes'").get()) {
          for (const row of before.prepare("SELECT * FROM health_changes WHERE time>?").all(cutoff))
            add.run(row.time, row.body);
          for (const row of before.prepare("SELECT * FROM timeline WHERE time>?").all(cutoff))
            recordPoint.run(row.time, row.body);
        }
        recordPoint.run(prior.head.time, JSON.stringify(prior.point));
        recordBalanceChanges(db, before, prior, head);
        const previous = before.prepare("SELECT body FROM positions WHERE id=? AND debt>0");
        for (const p of positions) {
          if (prior.head.time <= cutoff) break;
          if (!p.healthFactor || BigInt(p.healthFactor) >= NEAR) continue;
          const row = previous.get(ids.get(p.address)!);
          if (!row) continue;
          const old = unpack(p.address, String(row.body));
          if (
            old.healthFactor &&
            [NEAR, WAD].some((v) => BigInt(old.healthFactor!) >= v && BigInt(p.healthFactor!) < v)
          ) {
            const event: Observation = {
              kind: "health",
              safe: p.address,
              block: head.last,
              timestamp: head.time,
              debt: Number(p.debt + "e-53"),
              before: formatHealth(old.healthFactor),
              after: formatHealth(p.healthFactor),
            };
            add.run(head.time, JSON.stringify(event));
          }
        }
      } finally {
        before.close();
      }
    } else recordBalanceChanges(db, undefined, null, head);
    recordPoint.run(head.time, JSON.stringify(meta.point));

    db.prepare("INSERT INTO report VALUES(?)").run(
      JSON.stringify(meta, (_k, v) => (typeof v === "bigint" ? v.toString() : v)),
    );
    db.exec(`CREATE INDEX by_health ON positions(health IS NULL,health ASC,debt DESC,id DESC);
 CREATE INDEX by_debt ON positions(debt DESC,id DESC);
 COMMIT;`);
  } catch (e) {
    db.close();
    rmSync(tmp, { force: true });
    throw e;
  }
  db.close();
  if ((readCensus(path)?.head.last ?? 0) >= head.last) {
    rmSync(tmp, { force: true });
    return;
  }
  renameSync(tmp, path);
}
let cache: { path: string; mtime: number; ino: number; report: Census } | undefined;
export function readCensus(path = censusFile): Census | null {
  if (!existsSync(path)) return null;
  const { mtimeMs: mtime, ino } = statSync(path);
  if (cache?.path === path && cache.mtime === mtime && cache.ino === ino) return cache.report;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const report = JSON.parse(String(db.prepare("SELECT body FROM report").get()?.body), (k, v) =>
      (k === "total" || k === "value") && typeof v === "string" ? BigInt(v) : v,
    ) as Census;
    cache = { path, mtime, ino, report };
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

function unpack(address: Address, body: string | null): Position {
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
  if (query.view === "risk") terms.push("band IN (0,1)");
  if (query.view === "largest")
    terms.push("id IN (SELECT id FROM positions WHERE debt>0 ORDER BY debt DESC,id DESC LIMIT 10)");
  if (/^band-[0-6]$/.test(query.view ?? "")) {
    terms.push("band=?");
    args.push(Number(query.view!.slice(5)));
  }
  if (/^[cd]\d{1,5}$/.test(query.view ?? "")) {
    terms.push("instr(assets,?)>0");
    args.push("," + query.view + ",");
  }
  const needle = query.q?.trim().toLowerCase().slice(0, 80);
  if (needle) {
    if (/^0x[0-9a-f]{40}$/.test(needle)) {
      terms.push("id=(SELECT ordinal FROM registry.safes WHERE address=?)");
      args.push(needle);
    } else {
      const matches = Object.keys(labels).filter((a) => labels[a].toLowerCase().includes(needle));
      terms.push(
        "id IN (SELECT ordinal FROM registry.safes WHERE instr(address,?)>0 OR address IN (SELECT value FROM json_each(?)))",
      );
      args.push(needle, JSON.stringify(matches));
    }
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
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    registry(db, factory);
    const { where, order, args } = positionSelection(query, labels);
    const report = JSON.parse(String(db.prepare("SELECT body FROM report").get()?.body)) as Census;
    prepareAudience(db, report);
    const { head } = report;
    const records = db.prepare(
      "SELECT (SELECT address FROM registry.safes WHERE ordinal=positions.id) AS address,body,id IN (SELECT id FROM exited) AS exited FROM positions" +
        where +
        " ORDER BY " +
        order,
    );
    for (const r of records.iterate(...args))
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
    const report = JSON.parse(String(db.prepare("SELECT body FROM report").get()?.body)) as Census;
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
