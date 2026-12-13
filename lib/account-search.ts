import { DatabaseSync } from "node:sqlite";
import { reportFile, factoryFile } from "./ledger-store.ts";
import type { AccountMatch } from "./search.ts";
import { snapshotCache } from "./snapshot-cache.ts";

const limit = 8;
const matchesFor = snapshotCache<AccountMatch[]>([reportFile, factoryFile], 128);

// The caller restricts input to an address fragment with optional % wildcards.
export function searchAccounts(pattern: string) {
  return matchesFor(pattern, () => {
    const matches = new Map<string, AccountMatch>();
    const db = new DatabaseSync(reportFile, { readOnly: true });
    try {
      const exact = /^0x[0-9a-f]{40}%$/.test(pattern);
      const condition = exact ? "address=?" : "address LIKE ?";
      const value = exact ? pattern.slice(0, -1) : pattern;
      const rows = db
        .prepare(
          "SELECT address,verified FROM directory WHERE period='All'" +
            (pattern ? " AND " + condition : "") +
            " ORDER BY volume DESC LIMIT ?",
        )
        .all(...(pattern ? [value, limit] : [limit]));
      for (const row of rows) {
        const address = String(row.address);
        matches.set(address, { address, verified: Boolean(row.verified) });
      }
      if (pattern && matches.size < limit && !(exact && matches.size)) {
        db.prepare("ATTACH DATABASE ? AS registry").run(factoryFile);
        const extras = db
          .prepare("SELECT address FROM registry.safes WHERE " + condition + " ORDER BY ordinal DESC LIMIT ?")
          .all(value, limit);
        for (const row of extras) {
          const address = String(row.address);
          matches.set(address, { address, verified: true });
          if (matches.size === limit) break;
        }
      }
      return [...matches.values()];
    } finally {
      db.close();
    }
  });
}
