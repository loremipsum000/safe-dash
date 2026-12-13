import { directoryPage, matchingAccounts } from "../lib/account-directory.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { temporaryDirectory } from "./helpers.ts";
import { DatabaseSync } from "node:sqlite";
import { activityWindow, netDeposits, rollingActivity, sumActivity } from "../lib/activity.ts";
import { mergeLending } from "../lib/safe-readings.ts";
import { feeTotals, liquidationFees } from "../lib/liquidation.ts";
import {
  bounds,
  indexedAccount,
  eventRow,
  ledgerPage,
  marketCount,
  marketHistory,
  openLedger,
  origin,
  receiptAccounts,
  receiptFilter,
  reportFile,
} from "../lib/market-history.ts";
import { activityKinds, type MarketEvent } from "../lib/types.ts";
import { DEPLOYMENT_BLOCK } from "../lib/chain.ts";

test("broad receipt searches keep every address and label match without a giant address list", (t) => {
  const dir = temporaryDirectory(t);
  const file = join(dir, "market.db");
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE directory(period TEXT, address TEXT)");
    const insert = db.prepare("INSERT INTO directory VALUES('All', ?)");
    for (let i = 0; i < 120; i++) insert.run("0xa" + i);
    insert.run("0xbb");
    insert.run("0xcc");
    const accounts = receiptAccounts("A", { "0xbb": "Whale" }, file);
    assert.deepEqual(accounts, { fragment: "a", labeled: ["0xbb"] });
    const filter = receiptFilter("address", accounts);
    const query = db.prepare("SELECT count(*) AS n FROM directory WHERE period='All'" + filter.sql);
    assert.equal(query.get(...filter.args)?.n, 121);
    db.exec(`CREATE TABLE events(seq INTEGER PRIMARY KEY, safe TEXT, tx BLOB, kind INTEGER, reserve INTEGER, amount TEXT);
      INSERT INTO events SELECT 100000000 + rowid, address, x'22', 0, 0, '10' FROM directory`);
    const head = { first: 100, last: 104, time: 1008, hash: "0x11", firstHash: "0x22" } as const;
    const result = ledgerPage(db, head, { from: 1000, to: 1009, min: 0, kind: "all", page: 0, accounts });
    assert.equal(result.total, 121);
    assert.equal(result.events[0].safe, "0xbb");
  } finally {
    db.close();
  }
});

test("factory directory joins active Safes and preserves the distinction between inactive and external accounts", (t) => {
  const dir = temporaryDirectory(t);
  const file = join(dir, "market.db"),
    registry = join(dir, "factory.db");
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE directory(period,address,verified,first,last,events,volume,supply,borrow,repay,withdraw,liquidation,n_supply);
 INSERT INTO directory VALUES('All','0xa1',1,11,12,2,110,110,0,0,0,0,2),('All','0xbb',0,10,10,1,100,100,0,0,0,0,1);`);
  db.close();
  const factory = new DatabaseSync(registry);
  factory.exec(
    `CREATE TABLE snapshot(block,total);INSERT INTO snapshot VALUES(12,31);CREATE TABLE safes(ordinal INTEGER PRIMARY KEY,address TEXT)`,
  );
  for (let i = 0; i < 31; i++)
    factory.prepare("INSERT INTO safes VALUES(?,?)").run(i, i === 0 ? "0xa1" : "0xc" + i);
  factory.close();
  const get = (options: Record<string, string>, kind: "all" | "supply" = "all") =>
    directoryPage("All", kind, options, { "0xc20": "Whale" }, file, registry);
  assert.equal(get({}).count, 2);
  const download = (p: Record<string, string>) =>
    [...matchingAccounts("All", "all", p, { "0xc20": "Whale" }, file, registry)].map((r) => r.address);
  assert.deepEqual(download({}), ["0xa1"]);
  assert.deepEqual(download({ scope: "deployed", q: "whale" }), ["0xc20"]);
  assert.equal(download({ scope: "deployed", page: "1" }).length, 31);
  assert.equal(indexedAccount("0xa1", file), true);
  assert.equal(indexedAccount("0xbb", file), false);
  assert.equal(indexedAccount("0xc20", file), undefined);
  assert.deepEqual(receiptAccounts("0xA1", {}, file), ["0xa1"]);
  assert.deepEqual(receiptAccounts("foO", { "0xbb": "Foo bar" }, file), ["0xbb"]);
  assert.deepEqual(receiptAccounts("unmatched", {}, file), []);
  assert.equal(receiptAccounts("", {}, file), undefined);
  const scope = "deployed";
  const page = get({ scope });
  assert.equal(page.count, 31);
  assert.equal(page.rows.length, 30);
  assert.equal(page.rows[0].address, "0xc30");
  assert.equal(page.rows[0].events, 0);
  assert.equal(page.rows[0].verified, 1);
  assert.equal(get({ scope, page: "1" }).rows[0].address, "0xa1");
  assert.equal(get({ scope, sort: "volume" }).rows[0].volume, 110);
  assert.equal(get({ scope, q: "0xA" }).count, 1);
  assert.equal(get({ scope, q: "whal", sort: "last" }).rows[0].address, "0xc20");
  assert.equal(get({ scope, q: "0xbb" }).count, 0);
  assert.equal(get({ scope }, "supply").count, 1);
});

test("the first partial chart day includes deployment, and prior periods are preserved on live merge", () => {
  const end = 1800000001;
  const start = end - 134 * 86400 - 80;
  const event: MarketEvent = {
    kind: "supply",
    timestamp: start,
    logIndex: 1,
    reserveId: 0,
    amount: "1500000",
    transaction: "0x11",
    safe: "0x01",
    block: 1,
  };
  const extra: MarketEvent = { ...event, logIndex: 2, safe: "0x02" };
  const recent = { ...event, transaction: "0x22" as const, timestamp: end, block: 2 };
  const all = mergeLending([event, extra], [event, recent], end, start);
  assert.equal(all.length, 3);
  const rows = rollingActivity(
    all,
    [{ id: 0, symbol: "USDC", address: "0x01", decimals: 6, price: "100000000" }],
    start,
    end,
    true,
  );
  assert.equal(rows.dailySlices.length, 135);
  assert.equal(sumActivity(rows.dailySlices).events, 3);
  assert.deepEqual(new Set(rows.dailySlices[0].largest?.supply?.safes), new Set(["0x01", "0x02"]));
  assert.equal(sumActivity(rows.dailySlices.slice(-90)).events, 1);
  assert.equal(activityWindow(end, "All", start).from, start);
});
test("receipt bounds include the first block and exclude the following interval", () => {
  const head = { first: 100, last: 104, time: 1008, hash: "0x01", firstHash: "0x02" } as const;
  assert.deepEqual(bounds(head, 999, 1009), [100e6, 105e6]);
  assert.deepEqual(bounds(head, 1000, 1002), [100e6, 101e6]);
  assert.deepEqual(bounds(head, 1001, 1003), [101e6, 102e6]);
});
test("published account and volume totals agree for every market period and action", () => {
  const report = marketHistory();
  assert.ok(report);
  assert.equal(report.head.first, DEPLOYMENT_BLOCK);
  const db = new DatabaseSync(reportFile, { readOnly: true });
  try {
    for (const period of ["24h", "7D", "30D", "90D", "All"] as const) {
      const { from, to } = activityWindow(report.head.time, period, origin(report.head));
      const bins =
        period === "24h" ? report.hourlySlices : report.dailySlices.filter((s) => s.start + 86400 > from);
      const rolled = sumActivity(bins);
      assert.equal(rolled.priced, rolled.events);
      assert.ok(feeTotals(bins), "Missing liquidation fees in " + period);
      const stats = db
        .prepare(
          "SELECT count(*) n,sum(events) events,sum(volume) volume,sum(supply - withdraw) net,sum(verified) verified FROM directory WHERE period=?",
        )
        .get(period)!;
      assert.equal(stats.events, rolled.events);
      assert.equal(stats.n, report.addressCounts[period]);
      assert.ok(Math.abs(Number(stats.volume) - Number(rolled.usd) / 1e26) < 0.01);
      const net = netDeposits(bins);
      assert.notEqual(net, null);
      assert.ok(Math.abs(Number(stats.net) - Number(net) / 1e26) < 0.01);
      if (period === "All") {
        assert.equal(stats.verified, report.verified);
        assert.equal(stats.n, report.addresses);
        assert.equal(stats.events, report.total);
      }
      for (const kind of activityKinds) {
        const check = db
          .prepare(
            "SELECT sum(n_" +
              kind +
              ") n, count(*) accounts FROM directory WHERE period=? AND n_" +
              kind +
              ">0",
          )
          .get(period)!;
        assert.equal(Number(check.n), marketCount(report, { from, to, kind, page: 0 }));
        assert.equal(check.accounts, report.addressCounts[period + kind]);
        for (const bin of bins) if (bin.largest?.[kind]) assert.ok(bin.largest[kind].safes?.length);
      }
    }
  } finally {
    db.close();
  }
});
test("directory rows can be rendered by React, filtered by label and paged deterministically", () => {
  const first = directoryPage("All", "all", {}, {});
  const entry = first.rows[0];
  for (const q of [entry.address.toUpperCase(), entry.address.slice(2)]) {
    assert.deepEqual(receiptAccounts(q, {}), [entry.address]);
    assert.deepEqual(directoryPage("All", "all", { q }, {}).rows, [entry]);
  }
  const labeled = first.rows[1].address;
  const labels = { [labeled]: entry.address };
  assert.deepEqual(
    new Set(receiptAccounts(entry.address, labels) as string[]),
    new Set([entry.address, labeled]),
  );
  assert.equal(directoryPage("All", "all", { q: entry.address }, labels).count, 2);
  assert.equal(Object.getPrototypeOf(entry), Object.prototype);
  assert.equal(directoryPage("All", "all", { q: "test tag" }, { [entry.address]: "Test tag" }).count, 1);
  assert.ok(!directoryPage("All", "all", { page: "1" }, {}).rows.some((r) => r.address === entry.address));
  assert.equal(directoryPage("All", "all", { scope: "verified" }, {}).count, marketHistory()!.verified);
});
test("local receipt ledger reconciles with the chart at both ends of all time", (t) => {
  const report = marketHistory()!;
  const db = openLedger(report.head, process.env.TEST_LEDGER_PATH);
  if (process.env.TEST_LEDGER_PATH) assert(db, "The requested test ledger does not cover the snapshot hash");
  if (!db) return t.skip("full receipt index is optional in the portable distribution");
  try {
    const query = {
      ...activityWindow(report.head.time, "All", origin(report.head)),
      kind: "all",
      page: 0,
    } as const;
    const first = ledgerPage(db, report.head, query);
    assert.equal(first.total, report.total);
    const oldest = ledgerPage(db, report.head, { ...query, page: first.total });
    assert.ok(oldest.events.length && oldest.events.at(-1)!.timestamp < report.head.time - 90 * 86400);
    const partial = { ...query, to: report.dailySlices[0].start + 86400 };
    assert.equal(
      ledgerPage(db, report.head, partial).total,
      sumActivity(report.dailySlices.slice(0, 1)).events,
    );
    assert.equal(marketCount(report, partial), undefined);
    const assets = new Map(report.reserves.map((reserve) => [reserve.id, reserve]));
    const liquidations = db
      .prepare("SELECT * FROM events WHERE kind=? AND seq>=? AND seq<?")
      .all(activityKinds.indexOf("liquidation"), ...bounds(report.head, query.from, query.to));
    assert.equal(liquidations.length, sumActivity(report.dailySlices, ["liquidation"]).events);
    let gross = 0n,
      revenue = 0n;
    for (const row of liquidations) {
      const fees = liquidationFees(eventRow(row, report.head), assets);
      assert.ok(fees);
      gross += fees.gross;
      revenue += fees.revenue;
    }
    assert.deepEqual(feeTotals(report.dailySlices), { gross, revenue, reward: gross - revenue });
  } finally {
    db.close();
  }
});
