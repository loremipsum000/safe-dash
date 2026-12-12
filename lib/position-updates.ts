import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { cache } from "react";
import { collectPositions, type PositionSnapshot } from "./collect-positions.ts";
import { readCapture } from "./store.ts";
import type { Capture } from "./types.ts";

export const POSITION_INTERVAL = 5 * 60 * 1000;
const file = join(process.cwd(), "data", "live-positions.sqlite");

function sourceId(base: Capture) {
  const addresses = [...base.positions.map((p) => p.address), ...base.missingPositions].sort();
  return createHash("sha256")
    .update([base.mode, base.blockHash, ...addresses].join(":"))
    .digest("hex");
}

export function savedPositions(base: Capture, path = file): PositionSnapshot | null {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const row = db.prepare("SELECT body FROM snapshot WHERE id=1 AND source=?").get(sourceId(base));
    return row?.body ? JSON.parse(String(row.body)) : null;
  } finally {
    db.close();
  }
}

// The header and table must see one version, even if a refresh finishes during render.
export const readPortfolio = cache(() => {
  const base = readCapture();
  try {
    return { base, live: savedPositions(base) };
  } catch {
    return { base, live: null };
  }
});

export async function refreshPositions(
  base: Capture,
  path = file,
  collect = collectPositions,
  now = Date.now(),
) {
  const db = new DatabaseSync(path);
  const source = sourceId(base);
  try {
    db.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS snapshot(
        id INTEGER PRIMARY KEY, source TEXT, started INTEGER, failed INTEGER DEFAULT 0,
        block INTEGER, body TEXT
      );
    `);
    // Claim a single cycle across tabs, hot reloads and server processes.
    // Keep serving the last complete report while the next block is being read.
    const claim = db
      .prepare(
        `
      INSERT INTO snapshot (id,source,started) VALUES(1,?,?)
      ON CONFLICT(id) DO UPDATE SET
        started=excluded.started, source=excluded.source,
        body=CASE WHEN source=excluded.source THEN body END,
        block=CASE WHEN source=excluded.source THEN block END
      WHERE source<>excluded.source OR started<=?
    `,
      )
      .run(source, now, now - POSITION_INTERVAL);
    if (!claim.changes)
      return Number(db.prepare("SELECT started FROM snapshot").get()!.started) + POSITION_INTERVAL;
    try {
      const prior = savedPositions(base, path);
      const next = await collect(base, prior);
      if (
        next.block <= (prior ?? base).block ||
        next.positions.length !== base.positions.length + base.missingPositions.length
      )
        throw Error("Incomplete or older portfolio");
      db.prepare(
        `
        UPDATE snapshot SET block=?,body=?,failed=0
        WHERE id=1 AND source=? AND started=?
      `,
      ).run(next.block, JSON.stringify(next), source, now);
    } catch (error) {
      db.prepare("UPDATE snapshot SET failed=1 WHERE id=1 AND source=? AND started=?").run(source, now);
      throw error;
    }
    return now + POSITION_INTERVAL;
  } finally {
    db.close();
  }
}

// Start on the first dashboard visit and keep updating for the life of this server.
// A sleeping server or a restarted process catches up on the next visit.
const runtime = globalThis as typeof globalThis & {
  portfolioTimer?: NodeJS.Timeout;
  refreshingPortfolio?: boolean;
};

async function tick() {
  if (runtime.refreshingPortfolio) return;
  runtime.refreshingPortfolio = true;
  clearTimeout(runtime.portfolioTimer);
  let next = Date.now() + POSITION_INTERVAL;
  try {
    next = await refreshPositions(readCapture());
  } catch {
    console.warn("Positions refresh failed. Retaining the last snapshot and retrying in five minutes.");
  } finally {
    runtime.refreshingPortfolio = false;
    runtime.portfolioTimer = setTimeout(tick, Math.max(1000, next - Date.now())).unref();
  }
}

export function positionStatus() {
  if (!runtime.portfolioTimer) void tick();
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const row = db.prepare("SELECT started, block, failed FROM snapshot WHERE id=1").get();
      if (!row || Date.now() - Number(row.started) >= POSITION_INTERVAL) void tick();
      return { block: row?.block ?? null, delayed: !!row?.failed, started: row?.started };
    } finally {
      db.close();
    }
  } catch {
    return { block: null, delayed: true };
  }
}
