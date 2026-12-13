import { parseAddress } from "./domain.ts";
import { isAlertRule } from "./alert-rules.ts";
import { openAlerts } from "./alerts-store.ts";
import { LabelError, memoryLabels, readLabelBook, storeLabel, type LabelBook } from "./labels.ts";

// Preferences are untrusted presentation data. They never reach the worker or
// give access to a shared database. Keep both cookies below header limits.
export const preferenceLimit = 3000;
function rows(value?: string): unknown[] {
  if (!value || value.length > preferenceLimit) return [];
  const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  return Array.isArray(parsed) ? parsed : [];
}

// Keep only overrides in the browser. An empty name explicitly hides a
// published label, so removal survives a refresh without affecting visitors.
export function encodeLabels(book: LabelBook, defaults?: LabelBook) {
  const values: [string, string, string, number][] = [];
  for (const [safe, name] of Object.entries(book.labels)) {
    const rank = book.pins.indexOf(safe);
    if (
      defaults &&
      name === defaults.labels[safe] &&
      book.groups[safe] === defaults.groups[safe] &&
      rank === defaults.pins.indexOf(safe)
    )
      continue;
    values.push([safe, name, book.groups[safe] ?? "", rank + 1]);
  }
  for (const safe of Object.keys(defaults?.labels ?? {})) {
    if (!book.labels[safe]) values.push([safe, "", "", 0]);
  }
  return Buffer.from(JSON.stringify(values)).toString("base64url");
}

export function browserLabels(value?: string, defaults?: LabelBook): ReturnType<typeof memoryLabels> {
  const db = memoryLabels();
  try {
    const data = rows(value).reverse();
    const limit = data.length + (defaults?.pins.length ?? 0);
    const pin = db.prepare("UPDATE label_meta SET pinned=? WHERE safe=?");
    const overrides = new Set<string>();
    for (const row of data) {
      if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[2] !== "string") continue;
      const safe = parseAddress(row[0]);
      const rank = row[3];
      if (!safe || !Number.isInteger(rank) || rank < 0 || rank > limit) continue;
      storeLabel(safe, row[1], db, row[2]);
      overrides.add(safe);
      // Personal pins win ties when an existing visitor first sees the defaults.
      if (rank) pin.run(2 * (limit + 1 - rank) + 1, safe);
    }
    if (defaults) {
      for (const [address, name] of Object.entries(defaults.labels).reverse()) {
        const safe = parseAddress(address);
        if (!safe || overrides.has(safe)) continue;
        try {
          storeLabel(safe, name, db, defaults.groups[safe] ?? "");
        } catch (error) {
          // A visitor may already use this name for a different Safe.
          if (error instanceof LabelError) continue;
          throw error;
        }
        const rank = defaults.pins.indexOf(safe);
        if (rank >= 0) pin.run(2 * (limit - rank), safe);
      }
    }
    return db;
  } catch (error) {
    db.close();
    if (value) return browserLabels(undefined, defaults);
    throw error;
  }
}

// Decode once per server instance. Each visitor still gets an isolated
// in-memory database for their edits, using the same validation as local labels.
export function publishedLabels(value?: string): LabelBook | undefined {
  if (!value) return;
  const db = browserLabels(value);
  try {
    return readLabelBook(db);
  } finally {
    db.close();
  }
}

export function encodeWatches(db: ReturnType<typeof openAlerts>) {
  const values = db.watches().map(({ safe, rule, since }) => [safe, rule, since]);
  return Buffer.from(JSON.stringify(values)).toString("base64url");
}

export function browserWatches(value?: string) {
  const db = openAlerts(":memory:");
  try {
    for (const row of rows(value)) {
      if (!Array.isArray(row) || typeof row[0] !== "string") continue;
      const safe = parseAddress(row[0]);
      if (!safe || !isAlertRule(row[1]) || !Number.isSafeInteger(row[2])) continue;
      const rules = db
        .watches()
        .filter((w) => w.safe === safe)
        .map((w) => w.rule);
      db.replaceRules(safe, [...rules, row[1]], row[2]);
    }
    return db;
  } catch {
    db.close();
    return openAlerts(":memory:");
  }
}
