import test from "node:test";
import assert from "node:assert/strict";
import { pinLabel, readLabelBook, storeLabel } from "../lib/labels.ts";
import {
  browserLabels,
  browserWatches,
  encodeLabels,
  encodeWatches,
  preferenceLimit,
  publishedLabels,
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

test("public label groups and pins survive personal edits, removals and a fresh visit", () => {
  const initial = {
    labels: { [safe]: "One", [other]: "Two" },
    groups: { [safe]: "Team" },
    pins: [other, safe],
  };
  const defaults = publishedLabels(encodeLabels(initial));
  assert.deepEqual(defaults, initial);
  assert.equal(encodeLabels(initial, defaults), encodeLabels({ labels: {}, groups: {}, pins: [] }));
  const local = browserLabels(undefined, defaults);
  try {
    assert.deepEqual(readLabelBook(local), initial);
    storeLabel(other, "", local);
    storeLabel(safe, "New name", local, "Personal");
    const current = readLabelBook(local);
    const restored = browserLabels(encodeLabels(current, defaults), defaults);
    const fresh = browserLabels("invalid cookie", defaults);
    try {
      assert.deepEqual(readLabelBook(restored), current);
      assert.deepEqual(current.pins, [safe]);
      assert.deepEqual(readLabelBook(fresh), initial);
      assert.deepEqual(defaults, initial);
    } finally {
      restored.close();
      fresh.close();
    }
  } finally {
    local.close();
  }
});

test("existing label cookies take precedence and keep unrelated public labels", () => {
  const mine = ("0x" + "3".repeat(40)) as Address;
  const defaults = {
    labels: { [safe]: "Default", [other]: "Shared", [mine]: "Mine" },
    groups: { [safe]: "Public" },
    pins: [safe, other],
  };
  const personal = { labels: { [safe]: "Mine" }, groups: {}, pins: [safe] };
  const merged = browserLabels(encodeLabels(personal), defaults);
  try {
    const book = readLabelBook(merged);
    assert.deepEqual(book, {
      labels: { [safe]: "Mine", [other]: "Shared" },
      groups: {},
      pins: [safe, other],
    });
    pinLabel(safe, false, merged);
    const updated = readLabelBook(merged);
    const restored = browserLabels(encodeLabels(updated, defaults), defaults);
    try {
      assert.deepEqual(readLabelBook(restored), updated);
      assert.deepEqual(updated.pins, [other]);
    } finally {
      restored.close();
    }
  } finally {
    merged.close();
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

test("fixed label and watch cookies from the previous schema still decode", () => {
  const labels = browserLabels(
    "W1siMHgxMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExIiwixIx1dmFyIiwiRGVzayIsMV1d",
  );
  const watches = browserWatches(
    "W1siMHgxMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExIiwicmVwYXkiLDEyMF1d",
  );
  try {
    assert.deepEqual(readLabelBook(labels), {
      labels: { [safe]: "Čuvar" },
      groups: { [safe]: "Desk" },
      pins: [safe],
    });
    assert.deepEqual(watches.watches(), [{ safe, rule: "repay", since: 120 }]);
  } finally {
    labels.close();
    watches.close();
  }
});
