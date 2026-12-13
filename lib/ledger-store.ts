import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { cachePath, type Anchor } from "./discovery.ts";
import { snapshotMode } from "./runtime.ts";
import { activityKinds, type Address, type MarketEvent } from "./types.ts";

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
  try {
    if (db.prepare("SELECT 1 FROM indexed WHERE block=? AND hash=?").get(head.last, head.hash)) return db;
  } catch (error) {
    db.close();
    throw error;
  }
  db.close();
  return null;
}
