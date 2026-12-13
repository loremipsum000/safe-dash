import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { temporaryDirectory } from "./helpers.ts";
import seed from "../data/seed.json" with { type: "json" };
import { captureReceipts, readActivityReceipts } from "../lib/activity-receipts.ts";
import { readIndexedActivityReceipts } from "../lib/store.ts";
import { eventsTable, eventsIndexes, minimumAmounts, receiptKey } from "../lib/receipt-schema.ts";
import type { Capture, Reserve } from "../lib/types.ts";
import { ledgerPage } from "../lib/receipt-query.ts";
import { usdValue, ROWS_PER_PAGE } from "../lib/domain.ts";

test("the portable and local ledger schema supports both amount indexes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(eventsTable + eventsIndexes);
    db.exec(eventsTable + eventsIndexes);
    for (const index of ["amount_events", "kind_amount", "owner_events", "kind_events", "reserve_amount"])
      assert.ok(db.prepare("SELECT 1 FROM pragma_index_list('events') WHERE name=?").get(index));
    assert.deepEqual(["0000", "001", "0123"].map(receiptKey), ["0010", "0011", "003123"]);
  } finally {
    db.close();
  }
});

test("indexed receipts include exactly the first qualifying token unit", (t) => {
  const dir = temporaryDirectory(t);
  const file = join(dir, "test.db");
  const safe = "0x0000000000000000000000000000000000000001" as const;
  const asset: Reserve = { id: 1, symbol: "TEST", price: "300000000", decimals: 2, address: safe };
  const reserves = [asset, { ...asset, id: 2, price: null }];
  assert.equal(minimumAmounts(reserves, 1000).get(1), 33334n);
  const capture: Capture = {
    ...(seed as Capture),
    block: 9,
    activitySafes: [safe],
    reserves,
    windows: [{ ...(seed.windows[0] as Capture["windows"][number]), fromBlock: 1 }],
  };
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TABLE activity(block,log_index,safe,kind,body)");
    const insert = db.prepare("INSERT INTO activity VALUES(1,?,?,'repay',?)");
    for (const [i, amount] of ["33333", "33334", "33400", "999999"].entries()) {
      insert.run(
        i,
        safe,
        JSON.stringify({
          safe,
          block: 1,
          logIndex: i,
          kind: "repay",
          timestamp: 2,
          reserveId: i === 3 ? 2 : 1,
          amount,
          caller: safe,
        }),
      );
    }
  } finally {
    db.close();
  }
  const result = readIndexedActivityReceipts(
    capture,
    { from: 1, to: 3, min: 1000, kind: "all", page: 0, sort: "asc" },
    file,
  );
  assert.equal(result.total, 2);
  assert.deepEqual(
    result.events.map((event) => event.amount),
    ["33334", "33400"],
  );
  assert.ok(!("caller" in result.events[0]));
});

test("filtered bundled pages count the entire requested period and clamp to the last match", () => {
  const capture = seed as Capture;
  const query = {
    kind: "all",
    from: capture.timestamp - 86400 + 1,
    to: capture.timestamp + 1,
    min: 1000,
  } as const;
  const indexed = new Map(capture.reserves.map((r) => [r.id, r]));
  const expected = captureReceipts(capture).filter((event) => {
    const reserve = indexed.get(event.reserveId);
    return (
      reserve &&
      event.timestamp >= query.from &&
      event.timestamp < query.to &&
      (usdValue(event.amount, reserve) ?? 0n) >= 10n ** 29n
    );
  });
  assert.ok(expected.length > ROWS_PER_PAGE);
  for (const page of [0, 1, 1000000]) {
    const result = readActivityReceipts(capture, { ...query, page });
    assert.equal(result.total, expected.length);
    const offset = Math.min(page, Math.floor((expected.length - 1) / ROWS_PER_PAGE)) * ROWS_PER_PAGE;
    assert.deepEqual(result.events, expected.slice(offset, offset + ROWS_PER_PAGE));
  }
});

test("a full ledger and older portable schemas agree across filters, sorted pages and exact searches", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(eventsTable);
    const head = { first: 100, last: 500100, time: 1001000, hash: "0x11", firstHash: "0x22" } as const;
    const asset: Reserve = { id: 1, symbol: "USD", price: "100000000", decimals: 0, address: "0xaa" };
    const add = db.prepare("INSERT INTO events VALUES(?,?,x'01',?,1,?,?,NULL)");
    for (let n = 1; n <= 120; n++)
      add.run(100000000 + n, n % 3 ? "0xaa" : "0xbb", n % 2, String(n), receiptKey(String(n)));
    const query = { from: 1000, to: 1001001, kind: "supply", page: 0, sort: "asc" } as const;
    const verify = () => {
      const a = ledgerPage(db, head, query);
      const b = ledgerPage(db, head, { ...query, page: 1 });
      assert.equal(a.total, 60);
      assert.deepEqual(
        [...a.events, ...b.events].map((e) => Number(e.amount)),
        Array.from({ length: 60 }, (_, i) => (i + 1) * 2),
      );
      const selected = ledgerPage(
        db,
        head,
        { ...query, accounts: ["0xbb"], min: 90, sort: "desc" },
        undefined,
        [asset],
      );
      assert.deepEqual(
        selected.events.map((e) => Number(e.amount)),
        [120, 114, 108, 102, 96, 90],
      );
      assert.equal(
        ledgerPage(db, head, { ...query, sort: "newest", kind: "all", min: 90 }, undefined, [asset]).total,
        31,
      );
      assert.equal(ledgerPage(db, head, { ...query, sort: "newest" }).events[0].logIndex, 120);
    };
    verify();
    db.exec(eventsIndexes);
    verify();
  } finally {
    db.close();
  }
});
