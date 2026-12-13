import { publishCensus } from "../lib/publish-census.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  matchingPositions,
  censusChanges,
  censusHistory,
  censusPage,
  readCensus,
  type PositionQuery,
} from "../lib/census.ts";
import type { Address, Position } from "../lib/types.ts";
import { lendingAudience, WAD } from "../lib/domain.ts";
import { factorySnapshot } from "../lib/market-history.ts";

const address = (i: number): Address => ("0x" + (1000 + i).toString(16).padStart(40, "0")) as Address;
const base = 1800000000;
// A single collateral asset with a fixed 80% collateral factor in this fixture.
function position(id: number, c: number, d: number): Position {
  return {
    address: address(id),
    collateral: String(BigInt(c) * 10n ** 26n),
    debt: String(BigInt(d) * 10n ** 53n),
    healthFactor: d ? String((BigInt(c) * 80n * WAD) / (100n * BigInt(d))) : null,
    balances: [{ reserveId: 0, collateral: true, supplied: String(c * 1000000), debt: String(d * 1000000) }],
  };
}
function fixture(t: { after: (f: () => void) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "market-positions-"));
  const file = join(dir, "positions.db"),
    registry = join(dir, "factory.db");
  const db = new DatabaseSync(registry);
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  db.exec(
    "CREATE TABLE safes(ordinal INTEGER PRIMARY KEY,address TEXT);CREATE TABLE snapshot(block INTEGER,total INTEGER,hash TEXT)",
  );
  const insert = db.prepare("INSERT INTO safes VALUES (?,?)");
  for (let i = 0; i < 40; i++) insert.run(i, address(i));
  const publish = (last: number, rows: Position[], elapsed = last * 300) => {
    db.exec("DELETE FROM snapshot");
    db.prepare("INSERT INTO snapshot VALUES(?,?,?)").run(last, 40, address(last));
    const head = { last, first: 1, hash: address(last), firstHash: address(1), time: base + elapsed };
    const reserves = [{ id: 0, symbol: "USDC", price: "100000000", address: address(100), decimals: 6 }];
    publishCensus({ head, total: 40, active: [1, 2, 3, 4, 5].map(address), reserves }, rows, file, registry);
  };
  return {
    file,
    publish,
    read: () => readCensus(file)!,
    download: (q: PositionQuery) =>
      Array.from(
        matchingPositions(q, { [address(4)]: "Market Maker" }, file, registry),
        (r) => r.position.address,
      ),
    query: (q: PositionQuery = {}) => censusPage(q, { [address(4)]: "Market Maker" }, file, registry),
  };
}
test("every deployment is pageable, including unfunded and closed Safes", (t) => {
  const { publish, query, read, download } = fixture(t);
  const rows = [position(1, 100, 10), position(2, 545, 400), position(4, 355, 0)];
  publish(1, rows);
  const r = read();
  assert.equal(r.total, 40);
  assert.equal(r.point.collateral, 1000);
  assert.equal(r.point.borrowers, 2);
  assert.equal(r.open, 3);
  assert.equal(r.exposure.debt.total, 410n * 10n ** 26n);
  assert.equal(r.distribution[1].count, 1);
  const first = query();
  assert.equal(first.rows.length, 30);
  assert.equal(download({ page: "1" }).length, 40);
  assert.deepEqual(download({ view: "c0", q: "maker" }), [address(4)]);
  assert.deepEqual(download({ filter: "borrowers", sort: "debt", dir: "desc" }), [address(2), address(1)]);
  assert.deepEqual(first.rows[0], rows[1]);
  assert.equal(first.rows[0].healthFactor, "1090000000000000000");
  const last = query({ page: "9999" });
  assert.equal(last.page, 1);
  assert.equal(last.rows.length, 10);
  assert.equal(new Set([...first.rows, ...last.rows].map((p) => p.address)).size, 40);
  assert.deepEqual(query({ q: address(12) }).rows, [
    { address: address(12), debt: "0", collateral: "0", healthFactor: null, balances: [] },
  ]);
  assert.deepEqual(query({ q: "maker" }).rows, [rows[2]]);
  assert.equal(query({ q: "03E9" }).rows[0].address, rows[0].address);
  assert.equal(query({ filter: "open" }).count, 3);
  assert.equal(query({ filter: "borrowers" }).count, 2);
  assert.equal(query({ filter: "no-debt" }).count, 38);
  for (const view of ["risk", "band-1"]) assert.deepEqual(query({ view }).rows, [rows[1]]);
  assert.equal(query({ view: "largest" }).count, 2);
  assert.equal(query({ view: "d0" }).count, 2);
  assert.equal(query({ view: "c0" }).count, 3);
  assert.deepEqual(query({ filter: "open", sort: "collateral", dir: "desc" }).rows, [
    rows[1],
    rows[2],
    rows[0],
  ]);
});
test("usage groups partition the registry and exports follow position changes", (t) => {
  const { publish, query, download } = fixture(t);
  const a = position(1, 1000, 25),
    b = position(2, 2400, 0);
  publish(1, [a, b]);
  assert.deepEqual(download({ filter: "suppliers" }), [b.address]);
  const unused = query({ filter: "unused" });
  assert.equal(unused.count, 35);
  assert.equal(lendingAudience(unused.rows[0], false), "Idle");
  assert.equal(lendingAudience(query({ filter: "exited" }).rows[0], true), "Exited");
  assert.deepEqual(query({ filter: "exited" }).exited, [5, 4, 3].map(address));
  assert.deepEqual(download({ filter: "exited", q: "maker" }), [address(4)]);
  assert.deepEqual(download({ filter: "exited", min: "1000" }), []);
  assert.deepEqual(download({ filter: "suppliers", min: "1000", view: "c0" }), [b.address]);
  const all = ["borrowers", "suppliers", "exited", "unused"].flatMap((filter) => download({ filter }));
  assert.equal(all.length, 40);
  assert.equal(new Set(all).size, 40);
  publish(2, [position(1, 1000, 0)]);
  assert.deepEqual(download({ filter: "suppliers" }), [a.address]);
  assert.ok(download({ filter: "exited" }).includes(b.address));
  assert.ok(!download({ filter: "unused" }).includes(b.address));
});
test("size is inclusive, uses either USD balance and filters before paging", (t) => {
  const { publish, query } = fixture(t);
  publish(1, [position(1, 999, 1), position(2, 1000, 0), position(3, 1200, 1000), position(4, 9999, 10000)]);
  assert.equal(query({ min: "1000" }).count, 3);
  assert.equal(query({ min: "1000", filter: "borrowers" }).count, 2);
  assert.equal(query({ min: "1000", filter: "no-debt" }).rows[0].address, address(2));
  assert.equal(query({ min: "10000", q: "maker", page: "12" }).rows[0].address, address(4));
  assert.equal(query({ min: "30000" }).count, 0);
  assert.equal(query({ min: "invalid" }).count, 40);
});
test("threshold crossings and exits are carried across complete blocks without repeats", (t) => {
  const { file, read, publish } = fixture(t);
  publish(1, [position(1, 100000, 1000), position(2, 300000, 100000)]);
  publish(2, [position(1, 10000, 7600), position(2, 150000, 0)]);
  assert.deepEqual(
    censusChanges(file)
      .map((e) => e.kind)
      .sort(),
    ["drop", "health"],
  );
  publish(3, [position(1, 9999, 7600), position(2, 150000, 0)]);
  publish(4, [position(1, 9999, 7600)]);
  publish(5, []);
  const notices = censusChanges(file);
  assert.equal(notices.length, 4);
  assert.equal(notices.filter((e) => e.kind === "health").length, 1);
  assert.ok(
    notices.some(
      (e) =>
        e.kind === "drop" &&
        e.safe === address(2) &&
        e.metric === "collateral" &&
        e.peak === 300000 &&
        e.value === 0,
    ),
  );
  assert.equal(read().since, base + 300);
  assert.deepEqual(
    censusHistory(read(), file).hourly.map((p) => p.timestamp),
    [1, 2, 3, 4, 5].map((i) => base + i * 300),
  );
  publish(6, [position(2, 200000, 0)]);
  publish(7, [], 94 * 86400);
  assert.deepEqual(censusChanges(file), []);
  assert.deepEqual(censusHistory(read(), file).hourly, [read().point]);
});
test("invalid balances, missing prices and older publishes leave the previous report intact", (t) => {
  const { read, publish, query } = fixture(t);
  const row = position(3, 120000, 3000);
  publish(2, [row]);
  assert.throws(() => publish(3, [{ ...row, balances: null }]), /Incomplete Safe/);
  assert.throws(
    () => publish(4, [{ ...row, balances: [{ ...row.balances![0], reserveId: 12 }] }]),
    /Incomplete reserve prices/,
  );
  assert.throws(() => publish(5, [position(99, 1, 1)]), /Incomplete Safe/);
  publish(1, []);
  assert.equal(read().head.last, 2);
  assert.deepEqual(query({ filter: "open" }).rows, [row]);
});

test("the published market, filters and chart totals reconcile with the deployment registry", () => {
  const report = readCensus()!;
  const registry = factorySnapshot()!;
  assert.ok(registry.block >= report.head.last);
  assert.ok(registry.total >= report.total);
  assert.ok(report.total >= report.participants);
  if (registry.block === report.head.last) assert.equal(report.total, registry.total);
  assert.equal(
    report.distribution.reduce((n, b) => n + b.count, 0),
    report.point.borrowers,
  );
  assert.ok(Math.abs(report.distribution.reduce((n, b) => n + b.debt, 0) - report.point.debt) < 0.01);
  const collateral = report.exposure.collateral;
  assert.equal(collateral.missing, 0);
  assert.ok(Math.abs(Number(collateral.total + "e-26") - report.point.collateral) < 0.01);
  for (const [query, count] of [
    [{}, report.total],
    [{ filter: "open" }, report.open],
    [{ filter: "borrowers" }, report.point.borrowers],
    [{ view: "risk" }, report.distribution[0].count + report.distribution[1].count],
    ...collateral.rows.slice(0, 5).map((r) => [{ view: "c" + r.reserve.id }, r.accounts] as const),
  ] as const) {
    const page = censusPage(query, {});
    // A background publication can finish between these independent reads.
    if (page.block === report.head.last) assert.equal(page.count, count);
  }
});
