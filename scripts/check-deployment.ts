import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { activityWindow } from "../lib/activity.ts";
import { readCensus } from "../lib/census.ts";
import {
  factorySnapshot,
  ledgerPage,
  marketCount,
  marketHistory,
  openLedger,
  recentFile,
} from "../lib/market-history.ts";
import { activityKinds } from "../lib/types.ts";

// Run only in the clean deployment checkout. Local workspaces contain private
// preferences and indexer state, neither of which belongs in the upload.
const assets = [
  "activity-receipts.json.gz",
  "factory.db",
  "market-history.db",
  "position-history.json.gz",
  "positions.db",
  "recent-events.db",
  "seed.json",
  "whale-actions.db",
  "whales.json.gz",
];
assert.deepEqual(
  readdirSync("data").sort(),
  assets,
  "Use a clean checkout with just the public snapshots in data/.",
);
const census = readCensus();
const factory = factorySnapshot();
const market = marketHistory();
assert(census && factory && market, "Missing market snapshot.");
assert(
  census.head.last <= factory.block && factory.block <= market.head.last && census.total <= factory.total,
  "Inconsistent SafeFactory coverage.",
);
const db = openLedger(market.head, recentFile);
assert(db, "Rebuild recent-events.db against the published market block with pnpm snapshot:receipts.");
try {
  const period = activityWindow(market.head.time, "24h");
  for (const kind of ["all", ...activityKinds] as const) {
    const query = { ...period, kind, page: 0, min: 0 };
    const actual: number = ledgerPage(db, market.head, query).total;
    assert.equal(actual, marketCount(market, query), "Incomplete receipt snapshot for " + kind);
  }
  console.log(
    "Verified",
    census.total,
    "Safes and 24 hours of receipts through Optimism block",
    market.head.last,
  );
} finally {
  db.close();
}
