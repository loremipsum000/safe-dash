import assert from "node:assert/strict";
import test from "node:test";
import { alertMessages } from "../lib/alert-messages.ts";
import seed from "../data/seed.json" with { type: "json" };
import { captureReceipts } from "../lib/activity-receipts.ts";
import type { Capture, MarketEvent, Reserve } from "../lib/types.ts";

const assets = new Map<number, Reserve>([
  [0, { id: 0, address: "0x1", symbol: "USDC", price: null, decimals: 6 }],
  [2, { id: 2, address: "0x2", symbol: "USDT", price: null, decimals: 6 }],
]);
const event: MarketEvent = {
  kind: "repay",
  transaction: "0xaa",
  safe: "0xbb",
  block: 3,
  timestamp: 1000,
  logIndex: 0,
  reserveId: 0,
  amount: "1500000",
};

test("Telegram groups the same transaction, Safe and action without dropping small events", () => {
  const events: MarketEvent[] = [
    event,
    { ...event, logIndex: 1 },
    { ...event, logIndex: 2, reserveId: 2 },
    { ...event, logIndex: 3, kind: "supply" },
    { ...event, logIndex: 4, safe: "0xcc" },
    { ...event, transaction: "0x01" },
  ];
  const messages = alertMessages(events, assets);
  assert.equal(messages.length, 4);
  assert.equal(new Set(messages.map((x) => x.id)).size, 4);
  assert.match(messages[0].text, /3 USDC \+ 1.5 USDT/);
  assert.equal(alertMessages(events.slice(0, 3).reverse(), assets)[0].id, messages[0].id);
});
test("liquidation messages keep debt and seized collateral separate", () => {
  const row: MarketEvent = { ...event, kind: "liquidation", collateral: { reserveId: 2, amount: "2000000" } };
  const [result] = alertMessages([row, { ...row, logIndex: 1 }], assets);
  assert.match(result.text, /3 USDC debt repaid\n4 USDT collateral removed/);
});

test("every multi-log action in the bundled capture emits just one Telegram message", () => {
  const capture = seed as Capture;
  const events = captureReceipts(capture);
  const identity = (event: MarketEvent) => JSON.stringify([event.safe, event.kind, event.transaction]);
  const counts = new Map<string, number>();
  for (const event of events) {
    const key = identity(event);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const multiple = events.filter((event) => counts.get(identity(event))! > 1);
  const expected = [...counts.values()].filter((n) => n > 1).length;
  assert.ok(expected > 0);
  const actual = alertMessages(multiple, new Map(capture.reserves.map((asset) => [asset.id, asset])));
  assert.equal(actual.length, expected);
  assert.equal(new Set(actual.map((m) => m.id)).size, expected);
});
