import { DatabaseSync } from "node:sqlite";
import { reportFile, factoryFile } from "@/lib/market-history";
import { addressPattern, type AccountMatch } from "@/lib/search";

const limit = 8;
export function GET(request: Request) {
  const pattern = addressPattern(new URL(request.url).searchParams.get("q") ?? "");
  if (pattern === null) return Response.json([], { status: 400 });
  const matches = new Map<string, AccountMatch>();
  const db = new DatabaseSync(reportFile, { readOnly: true });
  try {
    const rows = db
      .prepare(
        "SELECT address,verified FROM directory WHERE period='All'" +
          (pattern ? " AND address LIKE ?" : "") +
          " ORDER BY volume DESC LIMIT ?",
      )
      .all(...(pattern ? [pattern, limit] : [limit]));
    for (const row of rows) {
      const address = String(row.address);
      matches.set(address, { address, verified: Boolean(row.verified) });
    }
    // Include deployed Safes that have never interacted with the market.
    if (pattern && matches.size < limit) {
      db.prepare("ATTACH DATABASE ? AS registry").run(factoryFile);
      const extras = db
        .prepare("SELECT address FROM registry.safes WHERE address LIKE ? ORDER BY ordinal DESC LIMIT ?")
        .all(pattern, limit);
      for (const row of extras) {
        const address = String(row.address);
        matches.set(address, { address, verified: true });
        if (matches.size === limit) break;
      }
    }
    return Response.json([...matches.values()], {
      headers: { "Cache-Control": "public, max-age=60, s-maxage=300" },
    });
  } finally {
    db.close();
  }
}
