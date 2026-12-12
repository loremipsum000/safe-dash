// Rebuild the portable public subset from scratch. No private app tables are copied.
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { renameSync } from "node:fs";
import { indexFile, indexedSafe, receiptsFor, portableFile } from "../lib/discovery.ts";
import { whaleReport } from "../lib/whale-store.ts";
import { activityTotals, flowKinds } from "../lib/whales.ts";

const report = whaleReport();
const head = indexedSafe()?.head;
if (!report || !head || head.hash !== report.head.hash || head.first !== report.head.first)
  throw Error("Scan report and receipts must have the same coverage");
const source = new DatabaseSync(indexFile, { readOnly: true });
const tmp = portableFile + "." + process.pid + ".tmp";
const out = new DatabaseSync(tmp);
let count = 0;
try {
  out.exec(
    "CREATE TABLE coverage(body TEXT); CREATE TABLE receipts(safe TEXT PRIMARY KEY, body BLOB) WITHOUT ROWID; BEGIN",
  );
  out.prepare("INSERT INTO coverage VALUES(?)").run(JSON.stringify(report.head));
  const insert = out.prepare("INSERT INTO receipts VALUES(?,?)");
  for (const row of report.rows) {
    const events = receiptsFor(source, head, head.keys, row.address);
    const totals = activityTotals(events, report.reserves, report.head.time, report.days);
    if (flowKinds.some((k) => totals[k] !== row.flows[report.days][k]))
      throw Error("Activity totals do not reconcile");
    insert.run(row.address, gzipSync(JSON.stringify(events), { level: 6 }));
    count += events.length;
  }
  out.exec("COMMIT");
} finally {
  out.close();
  source.close();
}
renameSync(tmp, portableFile);
console.log(count, "receipts reconciled across", report.rows.length, "large Safes");
