import { alertCycle } from "../lib/alert-poll.ts";
import type { Client } from "../lib/chain.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { openAlerts } from "../lib/alerts-store.ts";

const safe = "0x1234" as const;
const head = { block: 107, hash: "0xaaa" } as const;
const anchor = { block: 103, hash: "0xbbb", timestamp: 206 } as const;

test("rewinding discards orphaned crossings and restores the last valid health observation", () => {
  const db = openAlerts(":memory:");
  try {
    db.replaceRules(safe, ["below"], 1);
    db.advance(head, []);
    db.observeHealth(safe, 102, "1100000000000000000", 204, "baseline");
    db.observeHealth(safe, 107, "980000000000000000", 214, "orphan");
    db.rewind(head, anchor);
    assert.equal(db.claim(220), null);
    db.observeHealth(safe, 107, "970000000000000000", 214, "replacement");
    const alert = db.claim(221);
    assert.match(alert!.text, /replacement/);
    db.delivered(alert!.id, 222);
    db.observeHealth(safe, 108, "960000000000000000", 216, "still below");
    assert.equal(db.claim(300), null);
  } finally {
    db.close();
  }
});

test("rewind preserves canonical events, delivered IDs and the original watch baseline", () => {
  const db = openAlerts(":memory:");
  try {
    db.replaceRules(safe, ["repay", "below"], 1);
    db.observeHealth(safe, 102, "980000000000000000", 204, "already below");
    assert.equal(db.claim(210), null);
    const event = (id: string, block: number) => ({
      id,
      block,
      safe,
      rule: "repay" as const,
      observedAt: block * 2,
      text: id,
    });
    const delivered = event("sent", 106);
    db.advance(head, [event("keep", 103), delivered, event("discard", 107)]);
    db.delivered(delivered.id, 220);
    db.rewind({ ...head, hash: "0xccc" }, anchor);
    assert.deepEqual(db.status().checkpoint, head);
    db.rewind(head, anchor);
    db.advance({ ...head, hash: "0xddd" }, [delivered]);
    assert.equal(db.claim(230)?.id, "keep");
    db.delivered("keep", 231);
    assert.equal(db.claim(300), null);
  } finally {
    db.close();
  }
});

test("legacy queues migrate without losing pending alerts from the canonical chain", () => {
  const dir = mkdtempSync(join(tmpdir(), "alert-upgrade-"));
  const file = join(dir, "alerts.sqlite");
  try {
    const legacy = new DatabaseSync(file);
    legacy.exec(`CREATE TABLE alert_messages (
      id TEXT PRIMARY KEY, safe TEXT, rule TEXT, observed_at INTEGER, since INTEGER, text TEXT,
      attempts INTEGER DEFAULT 0, next_attempt INTEGER DEFAULT 0, delivered_at INTEGER
    ); INSERT INTO alert_messages(id,safe,rule,observed_at,since,text) VALUES
      ('before','0x1234','borrow',206,1,'keep'), ('after','0x1234','borrow',212,1,'orphan')`);
    legacy.close();
    const db = openAlerts(file);
    try {
      db.replaceRules(safe, ["borrow"], 1);
      db.advance(head, []);
      db.rewind(head, anchor);
      assert.equal(db.claim(220)?.id, "before");
      assert.equal(db.claim(220), null);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pending Telegram messages wait for a verified checkpoint after provider failures", async () => {
  const db = openAlerts(":memory:");
  try {
    db.replaceRules(safe, ["repay"], 1);
    db.advance(head, [{ id: "pending", safe, rule: "repay", block: 107, observedAt: 214, text: "Pending" }]);
    let calls = 0;
    async function deliver() {
      calls++;
      assert.equal(db.claim(250)?.id, "pending");
      return null;
    }
    const client = (number: number, offline = false) =>
      ({
        async getBlock({ blockNumber }: { blockNumber?: bigint }) {
          if (offline) throw Error("offline");
          return { number: blockNumber ?? BigInt(number), hash: head.hash };
        },
      }) as unknown as Client;
    assert.ok(await alertCycle(client(113, true), db, deliver));
    assert.ok(await alertCycle(client(112), db, deliver));
    assert.equal(calls, 0);
    assert.equal(await alertCycle(client(113), db, deliver), null);
    assert.equal(calls, 1);
  } finally {
    db.close();
  }
});
