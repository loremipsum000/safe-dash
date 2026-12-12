// Refresh the deployable receipt window from a completed local history scan.
import { DatabaseSync } from "node:sqlite";
import { renameSync, rmSync } from "node:fs";
import { activityWindow } from "../lib/activity.ts";
import { bounds, ledgerFile, marketHistory, recentFile } from "../lib/market-history.ts";

const report = marketHistory();
if (!report) throw Error("Run pnpm history before preparing the receipt snapshot.");
const { head } = report;
const { from, to } = activityWindow(head.time, "24h");
const [lo, hi] = bounds(head, from, to);
const temp = recentFile + "." + process.pid + ".tmp";
const db = new DatabaseSync(temp);
try {
  db.prepare("ATTACH DATABASE ? AS ledger").run("file:" + ledgerFile + "?mode=ro");
  db.exec("BEGIN");
  if (!db.prepare("SELECT 1 FROM ledger.indexed WHERE block=? AND hash=?").get(head.last, head.hash))
    throw Error("The ledger does not match market-history.db.");
  db.exec(`
    CREATE TABLE indexed(block INTEGER PRIMARY KEY,hash TEXT NOT NULL);
    CREATE TABLE events(seq INTEGER PRIMARY KEY, safe TEXT NOT NULL, tx BLOB, kind INTEGER, reserve INTEGER, amount TEXT, units TEXT, extra TEXT);
  `);
  db.prepare("INSERT INTO indexed VALUES(?,?)").run(head.last, head.hash);
  const { changes } = db
    .prepare(
      "INSERT INTO events SELECT seq,safe,tx,kind,reserve,amount,units,extra FROM ledger.events WHERE seq>=? AND seq<? ORDER BY seq",
    )
    .run(lo, hi);
  if (!changes) throw Error("No transactions in the last day.");
  db.exec(`
    CREATE INDEX owner_events ON events(safe,seq);
    CREATE INDEX kind_events ON events(kind,seq);
    CREATE INDEX reserve_amount ON events(reserve,units,kind);
    COMMIT;
  `);
  if (db.prepare("PRAGMA main.quick_check").get()?.quick_check !== "ok")
    throw Error("Snapshot failed integrity check");
  console.log("Optimism block", head.last, "·", changes, "events");
} catch (error) {
  db.close();
  rmSync(temp, { force: true });
  throw error;
}
db.close();
renameSync(temp, recentFile);
