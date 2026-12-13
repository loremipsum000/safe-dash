import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Address } from "./types.ts";

const path = join(process.cwd(), "data", "labels.sqlite");
export type LabelBook = { labels: Record<string, string>; groups: Record<string, string>; pins: string[] };
export class LabelError extends Error {}
type Store = string | DatabaseSync;
export function readLabelBook(file: Store = path): LabelBook {
  const result: LabelBook = { labels: {}, groups: {}, pins: [] };
  if (typeof file === "string" && !existsSync(file)) return result;
  const db = typeof file === "string" ? new DatabaseSync(file, { readOnly: true }) : file;
  try {
    result.labels = Object.fromEntries(
      db
        .prepare("SELECT safe,label FROM labels ORDER BY edited DESC,safe")
        .all()
        .map((row) => [String(row.safe), String(row.label)]),
    );
    if (db.prepare("SELECT name FROM sqlite_master WHERE name='label_meta'").get()) {
      for (const row of db.prepare("SELECT * FROM label_meta ORDER BY pinned DESC,safe").all()) {
        const safe = String(row.safe);
        if (!result.labels[safe]) continue;
        if (row.category) result.groups[safe] = String(row.category);
        if (row.pinned) result.pins.push(safe);
      }
    }
    return result;
  } finally {
    if (typeof file === "string") db.close();
  }
}
// A fresh database keeps browser preferences isolated for one request.
export function memoryLabels() {
  const db = new DatabaseSync(":memory:");
  edit(db, () => {});
  return db;
}
export function readLabels(file = path) {
  return readLabelBook(file).labels;
}
function edit(file: Store, fn: (db: DatabaseSync) => void) {
  const db = typeof file === "string" ? new DatabaseSync(file) : file;
  try {
    db.exec(`PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS labels (safe TEXT PRIMARY KEY, label TEXT NOT NULL, edited INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS label_meta (safe TEXT PRIMARY KEY,category TEXT NOT NULL DEFAULT '',pinned INTEGER DEFAULT 0);
  BEGIN IMMEDIATE;`);
    try {
      fn(db);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    if (typeof file === "string") db.close();
  }
}
const key = (s: string) => s.normalize("NFKC").replace(/\s+/gu, " ").toLowerCase();
function check(s: string) {
  if (typeof s !== "string" || s.trim().length > 32 || /[\p{Cc}\p{Cf}]/u.test(s))
    throw new LabelError("Use up to 32 visible characters.");
  return s.trim();
}
function assignGroup(db: DatabaseSync, addresses: string[], group: string) {
  let clean = check(group);
  if (["pinned", "ungrouped"].includes(key(clean))) throw new LabelError("Choose a different group name.");
  const match = db
    .prepare("SELECT DISTINCT category FROM label_meta")
    .all()
    .find((r) => key(String(r.category)) === key(clean));
  if (match) clean = String(match.category);
  const update = db.prepare(
    "INSERT INTO label_meta(safe,category) VALUES(?,?) ON CONFLICT(safe) DO UPDATE SET category=excluded.category",
  );
  for (const safe of addresses) {
    if (!db.prepare("SELECT 1 FROM labels WHERE safe=?").get(safe))
      throw new LabelError("Label no longer exists.");
    update.run(safe, clean);
  }
}
export function groupLabels(addresses: string[], group: string, file: Store = path) {
  edit(file, (db) => assignGroup(db, addresses, group));
}
export function pinLabel(safe: Address, pin: boolean, file: Store = path) {
  edit(file, (db) => {
    if (!db.prepare("SELECT 1 FROM labels WHERE safe=?").get(safe))
      throw new LabelError("Label no longer exists.");
    db.prepare(
      "INSERT INTO label_meta(safe,pinned) VALUES(?,?) ON CONFLICT(safe) DO UPDATE SET pinned=excluded.pinned",
    ).run(safe, pin ? Date.now() : 0);
  });
}
export function storeLabel(safe: Address, label: string, file: Store = path, group?: string) {
  const clean = check(label);
  edit(file, (db) => {
    if (!clean) {
      db.prepare("DELETE FROM label_meta WHERE safe=?").run(safe);
      db.prepare("DELETE FROM labels WHERE safe=?").run(safe);
      return;
    }
    const duplicate = db
      .prepare("SELECT label FROM labels WHERE safe<>?")
      .all(safe)
      .some((row) => key(String(row.label)) === key(clean));
    if (duplicate) throw new LabelError("That name is already in use. Choose a unique label.");
    db.prepare("INSERT OR REPLACE INTO labels VALUES(?,?,?)").run(safe, clean, Date.now());
    if (group !== undefined) assignGroup(db, [safe], group);
  });
}
