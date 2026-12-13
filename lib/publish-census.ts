import { DatabaseSync } from "node:sqlite";
import { renameSync, rmSync } from "node:fs";
import { bandOf } from "./portfolio.ts";
import { factoryFile } from "./market-history.ts";
import { NEAR, WAD, formatHealth } from "./domain.ts";
import { largeBalance, smallBalance, monitorDays, type Observation } from "./notifications.ts";
import type { Anchor } from "./discovery.ts";
import type { Address, Position } from "./types.ts";
import {
  censusFile,
  readCensus,
  registry,
  unpack,
  summarizeCensus,
  type Coverage,
  type Census,
} from "./census.ts";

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
 CREATE INDEX by_band_health ON positions(band,health IS NULL,health ASC,debt DESC,id DESC) WHERE band>=0;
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
