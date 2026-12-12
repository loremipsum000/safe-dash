import { parseAddress } from "./domain.ts";
import { isAlertRule } from "./alert-rules.ts";
import { openAlerts } from "./alerts-store.ts";
import { memoryLabels, storeLabel, type LabelBook } from "./labels.ts";

// Preferences are untrusted presentation data. They never reach the worker or
// give access to a shared database. Keep both cookies below header limits.
export const preferenceLimit = 3000;
function rows(value?: string): unknown[] {
  if (!value || value.length > preferenceLimit) return [];
  const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  return Array.isArray(parsed) ? parsed : [];
}

export function encodeLabels(book: LabelBook) {
  const values = Object.entries(book.labels).map(([safe, name]) => [
    safe,
    name,
    book.groups[safe] ?? "",
    book.pins.indexOf(safe) + 1,
  ]);
  return Buffer.from(JSON.stringify(values)).toString("base64url");
}

export function browserLabels(value?: string) {
  const db = memoryLabels();
  try {
    const data = rows(value).reverse();
    const pin = db.prepare("UPDATE label_meta SET pinned=? WHERE safe=?");
    for (const row of data) {
      if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[2] !== "string") continue;
      const safe = parseAddress(row[0]);
      if (!safe || !Number.isInteger(row[3]) || row[3] < 0 || row[3] > data.length) continue;
      storeLabel(safe, row[1], db, row[2]);
      if (row[3]) pin.run(data.length + 1 - row[3], safe);
    }
    return db;
  } catch {
    db.close();
    return memoryLabels();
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
