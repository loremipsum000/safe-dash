import { DatabaseSync } from "node:sqlite";
import { readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cachePath, type Manifest } from "../lib/discovery.ts";
import {
  openLedger,
  reportFile,
  origin,
  marketHistory,
  type Ledger,
  type MarketHistory,
} from "../lib/market-history.ts";
import { sumActivity } from "../lib/activity.ts";
import { chartReader, moveFlows, type Flow } from "../lib/market-rollup.ts";
import { feeTotals } from "../lib/liquidation.ts";
import { usdValue } from "../lib/domain.ts";
import { activityKinds, type ActivitySlice, type Address } from "../lib/types.ts";

const manifest = JSON.parse(readFileSync(join(cachePath, "history.json"), "utf8")) as Manifest;
const db = openLedger(manifest);
if (!db) throw Error("Run index-history first");
const ledger = JSON.parse(
  String(db.prepare("SELECT body FROM indexed WHERE hash=?").get(manifest.hash)?.body),
) as Ledger;
const { head, reserves, total } = ledger;
const incremental = process.argv.includes("--incremental");
const membership = new DatabaseSync(
  join(cachePath, incremental ? "latest-membership.sqlite" : "membership.sqlite"),
  { readOnly: true },
);
const flags = new Map(
  membership
    .prepare("SELECT address,valid FROM verified WHERE hash=?")
    .all(head.hash)
    .map((r) => [String(r.address), Number(r.valid)]),
);
membership.close();
const temp = reportFile + "." + process.pid + ".tmp";
process.on("exit", () => rmSync(temp, { force: true }));
const out = new DatabaseSync(temp);
out.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF");
out.exec(`
 CREATE TABLE report(body TEXT);
 CREATE TABLE directory(period TEXT, address TEXT, verified INTEGER,first INTEGER,last INTEGER,
 events INTEGER, volume REAL,supply REAL,borrow REAL,repay REAL,withdraw REAL,liquidation REAL,
 n_supply INTEGER,n_borrow INTEGER,n_repay INTEGER,n_withdraw INTEGER,n_liquidation INTEGER,
 PRIMARY KEY(period,address)) WITHOUT ROWID;
`);
const add = out.prepare("INSERT INTO directory VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");

const counts: Record<string, number> = {};
const dailySlices: ActivitySlice[] = [];
const assets = new Map(reserves.map((r) => [r.id, r]));
const usd = (raw: bigint) => Number(raw + "e-26");
function publish(period: string, flow: Map<Address, Flow>, bins: ActivitySlice[]) {
  let volume = 0n,
    eventCount = 0;
  out.exec("BEGIN");
  counts[period] = flow.size;
  for (const kind of activityKinds) counts[period + kind] = 0;
  let n = 0;
  for (const [address, row] of flow) {
    const verified = flags.get(address);
    if (verified === undefined) throw Error("Factory verification incomplete for " + address);
    n += verified;
    const events = row.counts.reduce((a, b) => a + b, 0);
    row.counts.forEach((value, i) => {
      if (value) counts[period + activityKinds[i]]++;
    });
    const amounts = activityKinds.map(() => 0n);
    for (const [key, amount] of Object.entries(row.raw)) {
      const asset = assets.get(Math.floor(Number(key) / activityKinds.length));
      const value = asset ? usdValue(amount, asset) : null;
      if (value === null) throw Error("Missing asset price");
      amounts[Number(key) % activityKinds.length] += value;
    }
    const sum = amounts.reduce((a, b) => a + b, 0n);
    volume += sum;
    eventCount += events;
    add.run(
      period,
      address,
      verified,
      row.first,
      row.last,
      events,
      usd(sum),
      ...amounts.map(usd),
      ...row.counts,
    );
  }
  const chart = sumActivity(bins);
  if (volume !== chart.usd || chart.events !== eventCount)
    throw Error("Directory and chart disagree for " + period);
  out.exec("COMMIT");
  console.log(period, flow.size, "active", n, "verified");
  return n;
}
const since = origin(head);
const end = head.time + 1;
const days = Math.ceil((end - since) / 86400);
const cache = new DatabaseSync(join(cachePath, "rollups.sqlite"));
cache.exec(
  "PRAGMA busy_timeout=10000; CREATE TABLE IF NOT EXISTS periods(period TEXT PRIMARY KEY,hash TEXT,end INTEGER,body TEXT)",
);
const slice = chartReader(db, cache, head, reserves);
for (let d = days; d > 0; d--) dailySlices.push(slice(end - d * 86400, 86400));
const hourlySlices = Array.from({ length: 24 }, (_, i) => slice(end - (24 - i) * 3600, 3600));

// Each rolling window adds the new tail and expires only its outgoing edge.
// The one-time warmup walks the ledger once, in successively longer windows.
const load = cache.prepare("SELECT hash,end,body FROM periods WHERE period=?");
const save = cache.prepare("INSERT OR REPLACE INTO periods VALUES(?,?,?,?)");
const valid = db.prepare("SELECT 1 FROM indexed WHERE hash=? AND block<=?");
const warmup = new Map<Address, Flow>();
let previousStart = end;
let verified = 0;
cache.exec("BEGIN IMMEDIATE");
for (const length of [1, 7, 30, 90, 0]) {
  const period = length === 0 ? "All" : length === 1 ? "24h" : length + "D";
  const start = length ? end - length * 86400 : since;
  const prior = load.get(period);
  const at = Number(prior?.end);
  let rows: Map<Address, Flow>;
  if (prior && at <= end && at >= start && valid.get(prior.hash, head.last)) {
    rows = new Map(JSON.parse(String(prior.body)));
    if (length) moveFlows(db, head, rows, at - length * 86400, start, true);
    moveFlows(db, head, rows, at, end);
  } else {
    moveFlows(db, head, warmup, start, previousStart);
    previousStart = start;
    rows = warmup;
  }
  save.run(period, head.hash, end, JSON.stringify([...rows]));
  verified = publish(period, rows, length === 1 ? hourlySlices : dailySlices.slice(-length));
}
if (
  sumActivity(dailySlices).events !== total ||
  sumActivity(hourlySlices).events !== sumActivity(dailySlices.slice(-1)).events
)
  throw Error("Inconsistent history counts");
if (!feeTotals(dailySlices) || !feeTotals(hourlySlices))
  throw Error("Incomplete liquidation pricing. Run node scripts/price-liquidations.ts before publishing.");
const report: MarketHistory = {
  ...ledger,
  dailySlices,
  hourlySlices,
  verified,
  addresses: counts.All,
  addressCounts: counts,
};
// Only the all-time directory backs global search. Including period in the
// index lets SQLite use it for the default Accounts order without a temp sort.
out.exec("CREATE INDEX by_all_volume ON directory(period,volume DESC,address) WHERE period='All'");
out.prepare("INSERT INTO report VALUES(?)").run(JSON.stringify(report));
out.close();
db.close();
cache.exec("COMMIT");
cache.close();
if ((marketHistory()?.head.last ?? 0) > head.last) throw Error("Refusing to overwrite newer report");
renameSync(temp, reportFile);
console.log("Published", total, "events from", new Date(since * 1000), "to", new Date(head.time * 1000));
