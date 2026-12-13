import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { snapshotFiles } from "../lib/snapshot-files.mjs";
import { activityWindow } from "../lib/activity.ts";
import { matchingPositions, readCensus } from "../lib/census.ts";
import { borrowingPower, productRate } from "../lib/exposure.ts";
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
assert.deepEqual(
  readdirSync("data").sort(),
  snapshotFiles,
  "Use a clean checkout with just the public snapshots in data/.",
);
// The compact Positions function cannot reconstruct exits from a separate market directory.
const positions = new DatabaseSync("data/positions.db", { readOnly: true });
try {
  positions.prepare("SELECT id FROM exited LIMIT 1").get();
} finally {
  positions.close();
}
const census = readCensus();
const factory = factorySnapshot();
const market = marketHistory();
assert(census && factory && market, "Missing market snapshot.");
for (const reserve of [...census.reserves, ...market.reserves]) {
  const rate = productRate(reserve);
  assert(
    rate !== undefined && Number.isInteger(rate) && rate >= 0 && rate <= 100,
    "Review product LTV for reserve " + reserve.symbol + " at " + reserve.address,
  );
}
let borrowers = 0;
let debt = 0n;
for (const { position } of matchingPositions({ filter: "borrowers" }, {})) {
  const power = borrowingPower(position, census.reserves);
  assert(power, "Missing balances for " + position.address);
  if (power.limit === null) {
    throw Error(
      "Incomplete borrowing power for " +
        position.address +
        " · " +
        [...power.missingRates, ...power.missingPrices].join(", "),
    );
  }
  debt += BigInt(position.debt);
  borrowers++;
}
assert.equal(borrowers, census.point.borrowers, "Incomplete borrower coverage.");
// Debt in the account summary has 53 decimal places. Each token balance
// is rounded separately before its USD exposure is added at 26 decimals.
const residual = debt - census.exposure.debt.total * 10n ** 27n;
assert((residual < 0n ? -residual : residual) < 10n ** 51n, "Debt exposure differs by at least one cent");
assert.equal(Number(debt + "e-53"), census.point.debt, "Borrower debts do not match the headline");
assert.equal(
  Number(census.exposure.collateral.total + "e-26"),
  census.point.collateral,
  "Collateral totals disagree",
);
console.log("Verified", census.open, "funded Safes and borrowing power for", borrowers, "borrowers.");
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
