import test from "node:test";
import assert from "node:assert/strict";
import { pinLabel, readLabelBook, storeLabel } from "../lib/labels.ts";
import {
  browserLabels,
  browserWatches,
  encodeLabels,
  encodeWatches,
  preferenceLimit,
} from "../lib/snapshot-preferences.ts";
import type { Address } from "../lib/types.ts";

const safe = ("0x" + "1".repeat(40)) as Address;
const other = ("0x" + "2".repeat(40)) as Address;

test("snapshot preferences round-trip groups, pins and label edits without sharing state", () => {
  const local = browserLabels();
  const visitor = browserLabels();
  try {
    storeLabel(safe, "Izlaz", local, "Team");
    storeLabel(other, "Čuvar", local, "Team");
    pinLabel(other, true, local);
    const book = readLabelBook(local);
    const restored = browserLabels(encodeLabels(book));
    try {
      assert.deepEqual(readLabelBook(restored), book);
      storeLabel(other, "", restored);
      assert.deepEqual(readLabelBook(restored).pins, []);
      assert.deepEqual(readLabelBook(local), book);
      assert.deepEqual(readLabelBook(visitor).labels, {});
    } finally {
      restored.close();
    }
  } finally {
    local.close();
    visitor.close();
  }
});

test("snapshot watch selections remain per visitor and removal persists", () => {
  const db = browserWatches();
  const visitor = browserWatches();
  try {
    db.replaceRules(safe, ["near", "borrow"], 123);
    db.replaceRules(other, ["withdraw"], 124);
    const restored = browserWatches(encodeWatches(db));
    try {
      assert.deepEqual(restored.watches(), db.watches());
      restored.replaceRules(safe, [], 125);
      assert.deepEqual(
        restored.watches().map((item) => item.safe),
        [other],
      );
      assert.deepEqual(visitor.watches(), []);
    } finally {
      restored.close();
    }
  } finally {
    db.close();
    visitor.close();
  }
});

test("invalid and oversized preferences never become labels or watches", () => {
  for (const data of [
    "%%",
    "A".repeat(preferenceLimit + 1),
    Buffer.from(
      JSON.stringify([
        ["__proto__", "bad", "", 0],
        [safe, "\n", "", 0],
      ]),
    ).toString("base64url"),
  ]) {
    const labels = browserLabels(data);
    const watches = browserWatches(data);
    try {
      assert.deepEqual(readLabelBook(labels).labels, {});
      assert.deepEqual(watches.watches(), []);
    } finally {
      labels.close();
      watches.close();
    }
  }
});
