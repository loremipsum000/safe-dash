import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { csvLine, csvStream } from "../lib/csv.ts";
import { inspectSpark, sparkGeometry } from "../lib/spark-geometry.ts";
import { tabGeometry, tabOutline, interpolate } from "../lib/tab-geometry.ts";
import { ledgerPage } from "../lib/market-history.ts";
import { receiptAmounts } from "../lib/domain.ts";

test("the two shoulder arcs share the available space and the crown stays circular", () => {
  for (const gap of [0, 0.5, 2, 9, 13, 23, 24, 32, 90]) {
    const edges = { left: 0.5 + gap, right: 339.5 - gap };
    const { crown, leftRadius, rightRadius } = tabGeometry(340, edges);
    assert.equal(crown, 12);
    assert.equal(leftRadius, rightRadius);
    assert.ok(leftRadius >= 0 && leftRadius <= 12);
    assert.ok(2 * leftRadius <= gap);
    assert.ok(2 * leftRadius === gap || leftRadius === 12);
    assert.doesNotMatch(tabOutline(340, edges), /NaN|Infinity/);
  }
  const clipped = tabGeometry(340, { left: -25, right: 18.5 });
  assert.equal(clipped.crown, 9);
  assert.equal(clipped.leftRadius, 0);
  assert.equal(clipped.rightRadius, 12);
  assert.equal(tabOutline(300, { left: -110, right: -1 }), tabOutline(300, { left: 305, right: 420 }));
});
test("the 200 ms motion can reverse from the current frame and stops at its target", () => {
  const middle = interpolate(105, 0, 76, 200);
  assert.equal(Math.round(middle), 25);
  assert.equal(Math.round(interpolate(105, 0, 114, 200)), 8);
  assert.equal(Math.round(interpolate(105, 0, 153, 200)), 1);
  assert.ok(Math.abs(interpolate(middle, 90, 0, 200) - middle) < 0.00001);
  assert.equal(interpolate(middle, 90, 240, 200), 90);
});
test("the cursor glides on the drawn curve while reporting the nearest snapshot", () => {
  const geometry = sparkGeometry([50, 100, 50], [1000, 1010, 1040])!;
  const { points, paths } = geometry;
  assert.equal(points[1].x, 150);
  for (const [index, p] of points.entries())
    assert.deepEqual(inspectSpark(points, p.x), { index, x: p.x, y: p.y });
  assert.equal(paths.length, 1);
  // Moving across an uneven time interval follows a monotonic curve.
  // The label changes halfway between observations, independently of height.
  let previous = points[0].y!;
  for (let x = 1; x < 150; x++) {
    const marker = inspectSpark(points, x);
    assert.ok(marker.y! <= previous && marker.y! >= points[1].y!);
    assert.equal(marker.index, x <= 75 ? 0 : 1);
    assert.equal(marker.x, x);
    previous = marker.y!;
  }
  assert.equal(inspectSpark(points, 75).y, 40.5);
  assert.equal(inspectSpark(points, 375).index, 1);
  assert.equal(inspectSpark(points, 376).index, 2);
  assert.equal(inspectSpark(points, -10).x, 0);
  assert.equal(inspectSpark(points, 602).x, 600);
  assert.equal(inspectSpark(sparkGeometry([8, 8], [0, 2])!.points, 290).y, 50);
  const gap = sparkGeometry([2, null, 4], [0, 1, 2])!;
  assert.equal(gap.paths.length, 2);
  assert.equal(inspectSpark(gap.points, 240).y, null);
  assert.equal(inspectSpark(gap.points, 430).y, null);
});
test("CSV escapes multilingual labels, quotes, line breaks and spreadsheet formulas", () => {
  assert.equal(
    csvLine(['🦐, "Test"', "x\ny", " +1", "=a", -3, null]),
    '"🦐, ""Test""","x\ny","\' +1","\'=a",-3,\r\n',
  );
});
test("formula-leading labels stay text and signed numeric cells stay numeric", () => {
  for (const label of ["@name", "-1", "\ttext", "\rtext", "  =1+1"]) {
    assert.equal(csvLine([label, -1]), `"'${label}",-1\r\n`);
  }
});
test("a missing export source fails before sending its CSV header", () => {
  function* rows() {
    yield ["Safe address"];
    throw Error("Event index unavailable");
  }
  assert.throws(() => csvStream(rows()), /Event index unavailable/);
});
test("exports preserve the header, first record and all chunk boundaries", async () => {
  for (const count of [0, 1, 511, 512, 1024]) {
    function* rows() {
      yield ["index"];
      for (let n = 0; n < count; n++) yield [n];
    }
    const actual = await new Response(csvStream(rows())).text();
    assert.equal(actual, Array.from(rows(), csvLine).join(""));
  }
});
test("cancelling an export releases its backing cursor", async () => {
  let closed = false;
  function* rows() {
    try {
      for (let i = 0; i < 2000; i++) yield [i];
    } finally {
      closed = true;
    }
  }
  const r = csvStream(rows()).getReader();
  await r.read();
  assert.ok(!closed);
  await r.cancel();
  assert.ok(closed);
});
test("long-window amount sorts agree with and without the full ledger indexes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE events(seq INTEGER PRIMARY KEY, safe TEXT, tx BLOB, kind INTEGER, reserve INTEGER,
      amount TEXT, units TEXT);
      INSERT INTO events VALUES
        (100000001, '0xa', x'01', 0, 0, '5', '0015'),
        (100000002, '0xb', x'02', 1, 0, '9', '0019'),
        (100000003, '0xc', x'03', 0, 0, '2', '0012')`);
    const head = { first: 100, last: 400100, time: 801000, hash: "0xaa", firstHash: "0xbb" } as const;
    const query = { from: 1000, to: 801001, min: 0, page: 0 };
    const amounts = (kind: "supply" | "all", sort: "asc" | "desc") =>
      ledgerPage(db, head, { ...query, kind, sort }).events.map((event) => event.amount);
    const verify = () => {
      assert.deepEqual(amounts("all", "desc"), ["9", "5", "2"]);
      assert.deepEqual(amounts("supply", "asc"), ["2", "5"]);
    };
    verify();
    db.exec(`CREATE INDEX amount_events ON events(units,seq DESC);
      CREATE INDEX kind_amount ON events(kind,units,seq DESC)`);
    verify();
  } finally {
    db.close();
  }
});

test("the USD floor uses exact per-reserve prices before paging, action filtering and amount sorting", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      "CREATE TABLE events(seq INTEGER PRIMARY KEY, safe TEXT, tx BLOB, kind INTEGER, reserve INTEGER,amount TEXT,units TEXT,extra TEXT); CREATE INDEX owner_events ON events(safe,seq)",
    );
    const assets = [
      { id: 0, decimals: 6, symbol: "A", price: "100000000", address: "0xaa" as const },
      { id: 1, decimals: 18, symbol: "B", price: "300000000000", address: "0xbb" as const },
    ];
    const key = receiptAmounts(assets);
    const insert = db.prepare("INSERT INTO events VALUES(?, '0x11',x'22',?,?,?, ?,NULL)");
    const add = (id: number, amount: string, i: number, kind = 0) => {
      const digits = key(id, amount)!.replace(/^0+/, "");
      insert.run(100000000 + i, kind, id, amount, String(digits.length).padStart(3, "0") + digits);
    };
    add(1, "333333333333333333", 1);
    add(1, "333333333333333334", 2);
    add(0, "999999999", 3);
    for (let i = 4; i < 36; i++) add(0, "1000000000", i);
    add(0, "1000000000", 36, 1);
    const head = { first: 100, last: 104, time: 1008, hash: "0x11", firstHash: "0x22" } as const;
    const query = { kind: "supply", from: 1000, to: 1009, min: 1000, page: 0, sort: "asc" } as const;
    const first = ledgerPage(db, head, query, undefined, assets);
    assert.equal(first.total, 33);
    assert.equal(ledgerPage(db, head, { ...query, accounts: ["0x11"] }, undefined, assets).total, 33);
    assert.equal(ledgerPage(db, head, { ...query, accounts: [] }, undefined, assets).total, 0);
    assert.equal(ledgerPage(db, head, { ...query, accounts: ["0x22"], min: 0 }, undefined, assets).total, 0);
    assert.equal(first.events[0].logIndex, 2);
    assert.equal(ledgerPage(db, head, { ...query, page: 1 }, undefined, assets).events.length, 3);
    assert.equal(ledgerPage(db, head, { ...query, kind: "all" }, undefined, assets).total, 34);
  } finally {
    db.close();
  }
});
