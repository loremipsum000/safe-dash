import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { groupsFor, receiptsFor, type Manifest, type CompactAction } from "../lib/discovery.ts";
import { forPeriod, activityTotals } from "../lib/whales.ts";
import { pageOfNotices } from "../lib/feed.ts";
import { detectTransactions, detectPositions } from "../lib/notifications.ts";
import type { Address, Reserve, Position } from "../lib/types.ts";
import { whaleReport } from "../lib/whale-store.ts";

const address: Address = "0x0000000000000000000000000000000000000001";
const usdc: Reserve = { id: 0, symbol: "USDC", decimals: 6, price: "100000000", address };
const manifest: Manifest = {
  first: 40000,
  last: 50000,
  hash: "0x123",
  firstHash: "0x456",
  time: 200000,
  ranges: [
    { a: 46800, b: 50000, file: "3" },
    { a: 43200, b: 46799, file: "2" },
    { a: 40000, b: 43199, file: "1" },
  ],
};
const position: Position = { address, collateral: "0", debt: "0", healthFactor: null, balances: null };
test("a report cannot skip or double count a range", () => {
  assert.deepEqual(
    groupsFor(manifest).map((g) => g.key),
    ["43200-50000", "40000-43199"],
  );
  for (const delta of [-1, 1]) {
    const m = structuredClone(manifest);
    m.ranges[1].b += delta;
    assert.throws(() => groupsFor(m));
  }
  assert.throws(() => groupsFor({ ...manifest, first: 39999 }));
});
test("a Safe reads only published slices and retains both legs of a swap", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE by_user (safe TEXT, slice TEXT, body TEXT)");
    const save = db.prepare("INSERT INTO by_user VALUES (?,?,?)");
    const rows: CompactAction[] = [
      [address, 49999, 4, "0xabc", 3, 0, "20027103"],
      [address, 49999, 5, "0xabc", 0, 0, "19853981"],
    ];
    save.run(address, "43200-50000", JSON.stringify(rows));
    save.run(address, "43200-49999", JSON.stringify(rows));
    save.run("0xdead", "43200-50000", JSON.stringify(rows));
    const events = receiptsFor(
      db,
      manifest,
      groupsFor(manifest).map((g) => g.key),
      address,
    );
    assert.deepEqual(
      events.map((e) => [e.kind, e.timestamp]),
      [
        ["supply", 199998],
        ["withdraw", 199998],
      ],
    );
    const flows = activityTotals(
      [...events, { ...events[0], timestamp: 200000 - 86400 }, { ...events[1], timestamp: 200001 }],
      [usdc],
      200000,
      1,
    );
    assert.deepEqual(flows, { supply: 19.853981, withdraw: 20.027103, borrow: 0, repay: 0 });
    const row = forPeriod(
      {
        address,
        position,
        series: [
          [5000, 0, null],
          [200000, 1000, 3],
          [500, 0, null],
        ],
        flows: { 2: flows },
      },
      2,
    );
    assert.equal(row.change, -4500);
    assert.equal(row.drawdown, 199500);
    assert.equal(row.debt, 0);
  } finally {
    db.close();
  }
});
test("server-side counts, paging, watchlist, alias and minimum all use the same event set", () => {
  const events = detectTransactions(
    Array.from({ length: 15 }, (_, i) => ({
      safe: address,
      kind: "supply",
      logIndex: i,
      transaction: ("0x" + i) as Address,
      timestamp: 1000,
      block: 50,
      reserveId: 0,
      amount: i === 14 ? "249999999999" : "250000000000",
    })),
    [usdc],
  );
  const falls = detectPositions(
    [300000, 9000].map((v, i) => ({
      block: i,
      timestamp: i * 86400,
      positions: [{ ...position, collateral: String(BigInt(v) * 10n ** 26n) }],
    })),
  );
  const feed = { from: 0, end: 86401, events: [...events, ...falls], checked: 0 };
  const params = { min: "250000", scope: "watchlist", page: "1", q: "Alpha" };
  const labels = { [address]: "Alpha" };
  assert.equal(pageOfNotices(feed, params, [], labels).count, 0);
  const page = pageOfNotices(feed, params, [address], labels);
  assert.equal(page.count, 15);
  assert.equal(page.selected.length, 3);
  assert.equal(page.histograms.find((h) => h.kind === "supply")?.total, 14);
  assert.equal(page.histograms.find((h) => h.kind === "drop")?.total, 1);
  assert.equal(pageOfNotices(feed, { ...params, kind: "drop" }, [address], labels).index, 0);
});
test("bundled daily readings reconcile with each large Safe and all reported periods", () => {
  const report = whaleReport();
  assert.ok(report, "Missing bundled whale report");
  assert.equal(report.days * 43200, report.head.last - report.head.first + 1);
  assert.ok(report.total >= report.active && report.verified <= report.screened);
  assert.equal(new Set(report.rows.map((r) => r.address)).size, report.rows.length);
  for (const row of report.rows) {
    assert.equal(row.series.length, report.days + 1);
    assert.equal(row.position.address, row.address);
    assert.equal(row.series.at(-1)![0], Number(row.position.collateral) / 1e26);
    assert.equal(row.series.at(-1)![1], Number(row.position.debt) / 1e53);
    for (const [d, flows] of Object.entries(row.flows)) {
      assert.equal(forPeriod(row, Number(d)).points.length, Number(d) + 1);
      for (const amount of Object.values(flows)) assert.ok(Number.isFinite(amount) && amount >= 0);
    }
  }
  const ids = new Set<string>();
  for (const e of report.notices) {
    const id = [
      e.safe,
      e.kind,
      "transaction" in e ? e.transaction : e.block,
      e.kind === "drop" ? e.metric : "",
    ].join(":");
    assert.ok(!ids.has(id));
    ids.add(id);
    assert.ok(e.block >= report.head.first && e.block <= report.head.last);
    if (e.kind === "drop") assert.ok(e.peak >= 100000 && e.value < 10000);
  }
});
