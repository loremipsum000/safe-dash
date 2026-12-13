import { trendFlows } from "../lib/trend-flows.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { borrowingPower, productRate, sizeBand } from "../lib/exposure.ts";
import { claimJob, updateJob } from "../lib/dashboard-jobs.ts";
import { groupLabels, pinLabel, readLabelBook, storeLabel } from "../lib/labels.ts";
import { trendTimes } from "../lib/live-trends.ts";
import { chartReader, priceChunks, summarizeChunk, moveFlows, type Flow } from "../lib/market-rollup.ts";
import { feeTotals } from "../lib/liquidation.ts";
import { eventRow } from "../lib/market-history.ts";
import { pricedBuckets } from "../lib/activity.ts";
import type { Address, Position, Reserve, MarketEvent } from "../lib/types.ts";

const a: Address = "0xaaa",
  b: Address = "0xbbb";
const usdc: Reserve = {
  id: 0,
  symbol: "USDC",
  price: "100000000",
  decimals: 6,
  address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
};
const ethfi: Reserve = {
  id: 8,
  symbol: "ETHFI",
  price: "200000000",
  decimals: 18,
  address: "0xe0080d2F853ecDdbd81A643dC10DA075Df26fD3f",
};
function temporaryDb(run: (file: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "borrow-dashboard-"));
  try {
    run(join(dir, "test.db"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("USD tags use inclusive lower bounds, before rounding, and omit unpriced events", () => {
  const bounds = [0, 1000, 10000, 30000, 100000, 300000, 1000000];
  const labels = ["<$1K", "$1K+", "$10K+", "$30K+", "$100K+", "$300K+", "$1M+"];
  for (const [tier, min] of bounds.entries()) {
    const usd = BigInt(min) * 10n ** 26n;
    assert.equal(sizeBand(usd)?.label, labels[tier]);
    assert.deepEqual(sizeBand(min), sizeBand(usd));
    if (min) assert.equal(sizeBand(usd - 1n)?.tier, tier - 1);
  }
  for (const v of [null, NaN, Infinity, -1, -1n]) assert.equal(sizeBand(v), null);
});

test("power applies the published LTV to enabled collateral, including mixed precisions and excess debt", () => {
  const unit = 10n ** 53n;
  const position: Position = {
    address: a,
    collateral: String(200n * 10n ** 26n),
    debt: String(50n * unit),
    healthFactor: null,
    balances: [
      { reserveId: 0, collateral: true, supplied: "100000000", debt: "0" },
      { reserveId: 8, collateral: true, supplied: String(50n * 10n ** 18n), debt: "0" },
      { reserveId: 99, collateral: false, supplied: "17500000000", debt: "0" },
    ],
  };
  const assets = [usdc, ethfi];
  assert.deepEqual(borrowingPower(position, assets), {
    limit: 101n * unit,
    used: 49.5,
    left: 51n * unit,
    over: 0n,
    breakdown: ["USDC 81%", "ETHFI 20%"],
  });
  const over = borrowingPower({ ...position, debt: String(120n * unit) }, assets);
  assert.equal(over?.left, 0n);
  assert.equal(over?.over, 19n * unit);
  assert.equal(borrowingPower({ ...position, debt: "0" }, assets)?.used, 0);
  assert.equal(borrowingPower({ ...position, balances: null }, assets), null);
  assert.deepEqual(borrowingPower(position, [usdc]), {
    limit: null,
    missingRates: ["Reserve #8"],
    missingPrices: [],
  });
  assert.deepEqual(borrowingPower(position, [usdc, { ...ethfi, price: null }]), {
    limit: null,
    missingRates: [],
    missingPrices: ["ETHFI"],
  });
  assert.deepEqual(borrowingPower(position, [usdc, { ...ethfi, symbol: "other" }]), {
    limit: null,
    missingRates: ["other"],
    missingPrices: [],
  });
  const unknown = { ...usdc, id: 99, symbol: "NEW" };
  const mixed = {
    ...position,
    balances: [...position.balances!, { reserveId: unknown.id, supplied: "1", collateral: true, debt: "0" }],
  };
  assert.deepEqual(borrowingPower(mixed, [usdc, { ...ethfi, price: null }, unknown]), {
    limit: null,
    missingRates: ["NEW"],
    missingPrices: ["ETHFI"],
  });
});

test("Staked Gold, Swiss Franc and Bold USD use their own product limits", () => {
  const base = { decimals: 18, price: "100000000" };
  const assets: Reserve[] = [
    { ...base, id: 24, symbol: "iPAXGy", address: "0x5168E0cDeb3f308F47fDF0D9A2E250A2135C3cF5" },
    { ...base, id: 25, symbol: "ZCHF", address: "0xD4dD9e2F021BB459D5A5f6c24C12fE09c5D45553" },
    { ...base, id: 29, symbol: "liquidDeFi", address: "0x4299b11815F25DB50fC56CD8a1C24cCCDD2AEECe" },
  ];
  // $100, $200 and $300 of enabled collateral contribute $63, $150 and $192.
  const unit = 10n ** 53n;
  const position: Position = {
    address: a,
    collateral: String(600n * 10n ** 26n),
    debt: String((2025n * unit) / 10n),
    healthFactor: null,
    balances: assets.map(({ id }, index) => ({
      reserveId: id,
      collateral: true,
      supplied: String(BigInt(index + 1) * 100n * 10n ** 18n),
      debt: "0",
    })),
  };
  assert.deepEqual(borrowingPower(position, assets), {
    limit: 405n * unit,
    left: (2025n * unit) / 10n,
    over: 0n,
    used: 50,
    breakdown: ["iPAXGy 63%", "ZCHF 75%", "liquidDeFi 64%"],
  });
  const gold = { id: 20, symbol: "iPAXG", address: "0x41a7f2bb9789199654c206f09392674c1af6676c" } as const;
  assert.equal(productRate(gold), 68);
  assert.equal(productRate({ ...assets[0], address: gold.address }), undefined);
  assert.equal(productRate({ ...assets[0], id: gold.id }), undefined);
  assert.equal(productRate({ ...assets[0], symbol: gold.symbol }), undefined);
});

test("legacy labels keep pins and groups on rename, reject normalized duplicates and roll back invalid moves", () =>
  temporaryDb((file) => {
    const db = new DatabaseSync(file);
    db.exec(
      "CREATE TABLE labels(safe TEXT PRIMARY KEY,label TEXT NOT NULL, edited INTEGER NOT NULL);INSERT INTO labels VALUES('0xaaa','Whale 01',1)",
    );
    db.close();
    assert.deepEqual(readLabelBook(file), { labels: { [a]: "Whale 01" }, groups: {}, pins: [] });
    assert.throws(() => storeLabel(b, " Ｗhale   01 ", file), /already in use/);
    storeLabel(b, "Whale 02", file);
    groupLabels([a, b], "Large", file);
    pinLabel(a, true, file);
    storeLabel(a, "Alpha", file, "large");
    assert.throws(() => groupLabels([b, "0xccc"], "Other", file));
    assert.deepEqual(readLabelBook(file), {
      labels: { [a]: "Alpha", [b]: "Whale 02" },
      groups: { [a]: "Large", [b]: "Large" },
      pins: [a],
    });
    storeLabel(a, "", file);
    assert.deepEqual(readLabelBook(file), {
      labels: { [b]: "Whale 02" },
      groups: { [b]: "Large" },
      pins: [],
    });
  }));

test("dashboard leases prevent overlapping updates and admit new cycles after a failed run", () =>
  temporaryDb((file) => {
    const now = Date.now();
    assert.ok(claimJob("market", now, file));
    assert.ok(!claimJob("market", now, file));
    assert.ok(claimJob("monitor", now, file));
    assert.ok(!claimJob("monitor", now + 60000, file));
    updateJob("monitor", now, false, file);
    assert.ok(claimJob("monitor", now + 60000, file));
    updateJob("market", now, true, file);
    assert.ok(!claimJob("market", now + 299999, file));
    assert.ok(claimJob("market", now + 300000, file));
  }));

test("Trends uses exact start blocks for 24h, 7D, 30D and the entire study", () => {
  const end = 100 * 86400 + 59764;
  const times = trendTimes(0, end, 90);
  assert.equal(times.length, 91);
  for (const d of [0, 1, 7, 30, 90]) assert.equal(times.at(-1 - d), end - d * 86400);
  assert.ok(times.every((n, i) => !i || n > times[i - 1]));
  assert.equal(trendTimes(0, end + 300, 90)[10], times[10]);
});

test("a report retry picks up liquidation prices even with an incomplete legacy cache", () => {
  const ledger = new DatabaseSync(":memory:");
  const cache = new DatabaseSync(":memory:");
  try {
    const head = { first: 0, last: 3599, time: 7198, hash: a, firstHash: b };
    const receipt = {
      collateral: { reserveId: 0, amount: "1500000" },
      liquidation: { seizedShares: "10", paidShares: "9" },
    };
    ledger.exec(
      "CREATE TABLE events(seq INTEGER,safe TEXT,tx BLOB,kind INTEGER,reserve INTEGER,amount TEXT,extra TEXT)",
    );
    ledger
      .prepare("INSERT INTO events VALUES(?,?,?,?,?,?,?)")
      .run(2000e6, a, Buffer.alloc(32), 4, 0, "1000000", JSON.stringify(receipt));
    const read = chartReader(ledger, cache, head, [usdc]);
    assert.equal(feeTotals([read(3600, 3600)]), null);
    assert.equal(cache.prepare("SELECT 1 FROM hours").get(), undefined);
    const stale = summarizeChunk([eventRow(ledger.prepare("SELECT * FROM events").get()!, head)]);
    cache.prepare("INSERT INTO hours VALUES(?,?)").run(1800e6, JSON.stringify(stale));
    const liquidation = { ...receipt.liquidation, collateralPrice: usdc.price, debtPrice: usdc.price };
    ledger.prepare("UPDATE events SET extra=?").run(JSON.stringify({ ...receipt, liquidation }));
    const expected = { gross: 5n * 10n ** 25n, revenue: 15n * 10n ** 24n, reward: 35n * 10n ** 24n };
    assert.deepEqual(feeTotals([read(3600, 3600)]), expected);
    ledger.exec("DELETE FROM events");
    assert.deepEqual(feeTotals([read(3600, 3600)]), expected);
  } finally {
    ledger.close();
    cache.close();
  }
});

test("repricing cached chunks matches full receipt counts and leaders including mixed-asset transactions", () => {
  const row = (transaction: Address, asset: Reserve, n: number, safe = a): MarketEvent => ({
    transaction,
    block: 102,
    timestamp: 1004,
    logIndex: 1,
    kind: "supply",
    safe,
    reserveId: asset.id,
    amount: String(BigInt(n) * 10n ** BigInt(asset.decimals)),
  });
  const rows = [
    row("0x02", usdc, 12),
    row("0x01", usdc, 12),
    row("0x03", usdc, 4),
    row("0x03", ethfi, 5, b),
    row("0x04", ethfi, 6),
  ];
  const boundary = [1059, 1060].map((timestamp) => ({ ...rows[0], timestamp }));
  assert.equal(pricedBuckets(boundary, [usdc], 1000, 1000, 1060, 60, 1)[0].counts.supply, 1);
  assert.equal(pricedBuckets(boundary, [usdc], 1060, 1060, 1120, 60, 1)[0].counts.supply, 1);
  const chunks = [summarizeChunk(rows.slice(0, 2)), summarizeChunk(rows.slice(2))];
  for (const price of ["50000000", "200000000", "500000000"]) {
    const assets = [usdc, { ...ethfi, price }];
    assert.deepEqual(
      priceChunks(chunks, assets, 1000, 60),
      pricedBuckets(rows, assets, 1000, 1000, 1060, 60, 1)[0],
    );
  }
  assert.throws(() => priceChunks(chunks, [usdc], 1000, 60));
});

test("sliding a directory window agrees with a fresh query including accounts that drop out", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const head = { first: 100, last: 105, time: 1010, hash: a, firstHash: b };
    db.exec(
      "CREATE TABLE events(seq INTEGER PRIMARY KEY,safe TEXT,kind INTEGER,reserve INTEGER,amount TEXT)",
    );
    for (const [i, safe] of [a, b, a, a, "0xccc", b].entries())
      db.prepare("INSERT INTO events VALUES(?,?,?,?,?)").run(
        (head.first + i) * 1e6,
        safe,
        i % 2,
        i % 3,
        String(i + 12),
      );
    const moved = new Map<Address, Flow>(),
      fresh = new Map<Address, Flow>();
    moveFlows(db, head, moved, 1000, 1008);
    moveFlows(db, head, moved, 1000, 1004, true);
    assert.ok(!moved.has(b));
    moveFlows(db, head, moved, 1008, 1011);
    moveFlows(db, head, fresh, 1004, 1011);
    assert.deepEqual(moved, fresh);
    assert.equal(moved.get(a)?.first, 1004);
    assert.equal(moved.get(b)?.first, 1010);
  } finally {
    db.close();
  }
});

test("a missing trend period uses anchored receipts while an inactive account stays zero", () =>
  temporaryDb((file) => {
    const db = new DatabaseSync(file);
    const head = { first: 100, last: 4_000_100, time: 9_000_000, hash: a, firstHash: b };
    try {
      db.exec(`CREATE TABLE indexed(block,hash);
      INSERT INTO indexed VALUES(4000100,'0xaaa');
      CREATE TABLE directory(period,address,supply,withdraw,borrow,repay);
      INSERT INTO directory VALUES('24h','0xaaa',17,0,0,0),('7D','0xbbb',5,0,0,0);
      CREATE TABLE events(seq INTEGER PRIMARY KEY, safe, tx, kind, reserve, amount);
      INSERT INTO events VALUES(1408100000000,'0xaaa',x'01',0,0,'13000000');`);
      const market = { head, reserves: [usdc] };
      const [first, second] = trendFlows(db, market, 90, [a, b], file);
      assert.equal(first[1].supply, 17);
      assert.equal(first[7].supply, 0);
      assert.equal(first[30].supply, 0);
      assert.equal(first[90].supply, 13);
      assert.equal(second[7].supply, 5);
      assert.equal(second[90].supply, 0);
      assert.throws(() => trendFlows(db, market, 90, [a], file + ".missing"), /Missing ledger/);
      assert.equal(trendFlows(db, market, 7, [a], file + ".missing")[0][1].supply, 17);
    } finally {
      db.close();
    }
  }));
