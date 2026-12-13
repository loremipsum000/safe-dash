import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import seed from "../data/seed.json" with { type: "json" };
import { parseCapture, parseCensus, parseMarket } from "../lib/snapshot-data.ts";

function report(file: string) {
  const db = new DatabaseSync("data/" + file + ".db", { readOnly: true });
  try {
    return JSON.parse(String(db.prepare("SELECT body FROM report").get()?.body));
  } finally {
    db.close();
  }
}

test("snapshot readers reject incomplete releases before caching them", () => {
  for (const parse of [parseCapture, parseCensus, parseMarket]) {
    for (const body of [undefined, "{", "null", "{}"]) assert.throws(() => parse(body));
  }
  const census = report("positions");
  assert.equal(parseCensus(JSON.stringify(census)).head.hash, census.head.hash);
  for (const change of [
    { point: null },
    { reserves: [{}] },
    { total: -1 },
    { head: { last: 1 } },
    { exposure: {} },
  ])
    assert.throws(() => parseCensus(JSON.stringify({ ...census, ...change })));
  assert.throws(() => parseCapture(JSON.stringify({ ...seed, windows: [null] })));
  assert.throws(() => parseCapture(JSON.stringify({ ...seed, mode: "incomplete" })));
});

test("legacy and current market reports expose address counts separately from receipt totals", () => {
  const { counts, addressCounts, ...rest } = report("market-history");
  const values = addressCounts ?? counts;
  for (const field of ["counts", "addressCounts"]) {
    const market = parseMarket(JSON.stringify({ ...rest, [field]: values }));
    assert.equal(market.addressCounts.All, market.addresses);
    assert.ok(market.total >= market.addresses);
  }
  assert.throws(() => parseMarket(JSON.stringify(rest)));
  assert.throws(() => parseMarket(JSON.stringify({ ...rest, counts: values, hourlySlices: null })));
});
