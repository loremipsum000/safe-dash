import type { DatabaseSync } from "node:sqlite";
import type { Reserve } from "./types.ts";

// Both the local ledger and the portable day of receipts use the same event keys.
export const eventsTable = `CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, safe TEXT NOT NULL, tx BLOB, kind INTEGER, reserve INTEGER, amount TEXT, units TEXT, extra TEXT);
`;
export const eventsIndexes = `
    CREATE INDEX IF NOT EXISTS owner_events ON events(safe,seq);
    CREATE INDEX IF NOT EXISTS kind_events ON events(kind,seq);
    CREATE INDEX IF NOT EXISTS amount_events ON events(units,seq DESC);
    CREATE INDEX IF NOT EXISTS kind_amount ON events(kind,units,seq DESC);
    CREATE INDEX IF NOT EXISTS reserve_amount ON events(reserve,units,kind);
`;

// Prefix the number of significant digits so lexicographic SQLite order
// is numeric even for tokens whose integer amounts exceed 64 bits.
export function receiptKey(units: string) {
  const digits = units.replace(/^0+/, "") || "0";
  return String(digits.length).padStart(3, "0") + digits;
}

// First qualifying raw token unit. Round up so an amount one unit under
// the floor never passes through a displayed dollar value rounded upwards.
export function minimumAmounts(reserves: Reserve[], min: number) {
  const result = new Map<number, bigint>();
  for (const reserve of reserves) {
    if (!reserve.price || BigInt(reserve.price) <= 0n) continue;
    const price = BigInt(reserve.price);
    result.set(reserve.id, (BigInt(min) * 10n ** BigInt(8 + reserve.decimals) + price - 1n) / price);
  }
  return result;
}

// Indexes accelerate newer ledgers. Missing hints must not prevent paging an
// older snapshot while its replacement is being built.
export function receiptIndex(
  db: DatabaseSync,
  name: "owner_events" | "kind_events" | "amount_events" | "kind_amount",
) {
  const found = db.prepare("SELECT 1 FROM pragma_index_list('events') WHERE name=?").get(name);
  return found ? " INDEXED BY " + name : "";
}
