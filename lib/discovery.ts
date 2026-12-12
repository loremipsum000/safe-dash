import { existsSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { activityKinds, type Address, type MarketEvent } from "./types.ts";

export type CompactAction = [
  Address,
  number,
  number,
  Address,
  number,
  number,
  string,
  MarketEvent["collateral"]?,
  MarketEvent["liquidation"]?,
];
export type Anchor = { first: number; last: number; time: number; hash: Address; firstHash: Address };
export type Range = { a: number; b: number; file: string };
export type Manifest = Anchor & { ranges: Range[] };
export const cachePath = join(process.cwd(), "data", "discovery-v1");
export const indexFile = join(cachePath, "receipts.sqlite");

export function unpack(
  [safe, block, logIndex, transaction, k, reserveId, amount, collateral, liquidation]: CompactAction,
  head: Anchor,
): MarketEvent {
  return {
    safe,
    block,
    logIndex,
    transaction,
    kind: activityKinds[k],
    reserveId,
    amount,
    timestamp: head.time - (head.last - block) * 2,
    ...(collateral ? { collateral, liquidation } : {}),
  };
}

export function groupsFor(m: Manifest) {
  const groups: Range[][] = [];
  let next = m.last;
  for (const range of m.ranges) {
    if (range.b !== next || range.a > range.b || range.a < m.first)
      throw Error("Missing or overlapping scan ranges");
    if (!groups.length || Math.floor(range.a / 43200) !== Math.floor(groups.at(-1)![0].a / 43200))
      groups.push([]);
    groups.at(-1)!.push(range);
    next = range.a - 1;
  }
  if (next !== m.first - 1) throw Error("Incomplete discovery window");
  return groups.map((ranges) => ({ key: ranges.at(-1)!.a + "-" + ranges[0].b, ranges }));
}

export function receiptsFor(db: DatabaseSync, head: Anchor, keys: string[], address: Address) {
  const events: MarketEvent[] = [];
  const rows = db
    .prepare("SELECT body FROM by_user WHERE safe=? AND slice IN (SELECT value FROM json_each(?))")
    .all(address, JSON.stringify(keys));
  for (const row of rows) {
    const actions = JSON.parse(String(row.body)) as CompactAction[];
    for (const action of actions) events.push(unpack(action, head));
  }
  return events.sort((a, b) => b.block - a.block || b.logIndex - a.logIndex);
}

// The active set changes only after every range has been indexed. An interrupted
// refresh cannot expose an incomplete day or double-count overlapping windows.
export function indexedSafe(address?: Address, path = indexFile) {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=3000");
    const row = db.prepare("SELECT body FROM active WHERE id=1").get();
    if (!row) return null;
    const head = JSON.parse(String(row.body)) as Anchor & { keys: string[] };
    const events = address ? receiptsFor(db, head, head.keys, address) : [];
    return { head, events };
  } finally {
    db.close();
  }
}

export const portableFile = join(process.cwd(), "data", "whale-actions.db");
export function bundledActivity(address: Address, headOnly = false, file = portableFile) {
  if (!existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const row = db
      .prepare(headOnly ? "SELECT 1 FROM receipts WHERE safe=?" : "SELECT body FROM receipts WHERE safe=?")
      .get(address);
    if (!row) return null;
    const head = JSON.parse(String(db.prepare("SELECT body FROM coverage").get()?.body)) as Anchor;
    const events = headOnly
      ? []
      : (JSON.parse(gunzipSync(row.body as Uint8Array).toString()) as MarketEvent[]);
    return { head, events };
  } finally {
    db.close();
  }
}
export function localActivity(address: Address, headOnly = false) {
  return indexedSafe(headOnly ? undefined : address) ?? bundledActivity(address, headOnly);
}
