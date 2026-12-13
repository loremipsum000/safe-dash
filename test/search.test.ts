import assert from "node:assert/strict";
import test from "node:test";
import { addressPattern, exactAccount, matchingLabels } from "../lib/search.ts";
const safe = "0x6794662db6a212b607ecfc07360941b5ddfd4b6b";
const second = "0x1111111111111111111111111111111111111111";
const book = {
  labels: { [safe]: "Whale 03", [second]: "Whale 02" },
  groups: { [safe]: "Watch List" },
  pins: [second],
};
test("address search accepts pasted and shortened addresses and rejects wildcards", () => {
  assert.equal(addressPattern(""), "");
  assert.equal(exactAccount(safe.toUpperCase()), safe);
  assert.equal(exactAccount(safe.slice(2)), safe);
  assert.equal(addressPattern(safe.slice(2)), safe + "%");
  assert.equal(addressPattern(safe), safe + "%");
  assert.equal(addressPattern("0x6794…4B6B"), "0x6794%4b6b");
  assert.equal(addressPattern("0x6794...4B6B"), "0x6794%4b6b");
  assert.equal(addressPattern("4B6B"), "%4b6b%");
  assert.equal(addressPattern("0x6794"), "0x6794%");
  for (const q of ["0x", "0x67", "%f_f", "0x67%94", "whale", "f".repeat(41)])
    assert.equal(addressPattern(q), null);
});
test("labels match tags, text and abbreviated addresses, with pins first", () => {
  assert.deepEqual(matchingLabels(book, "whale"), [second, safe]);
  for (const q of ["#watch list", "whale 03", "0x6794…4b6b", "0x6794...4b6b", "WHALE #WATCH", safe])
    assert.deepEqual(matchingLabels(book, q), [safe]);
  assert.deepEqual(matchingLabels(book, "#whale"), []);
});
