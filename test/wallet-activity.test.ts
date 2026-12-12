import assert from "node:assert/strict";
import { test } from "node:test";
import { readWalletActivity } from "../lib/wallet-activity.ts";

const safe = "0x1111111111111111111111111111111111111111";
const other = "0x2222222222222222222222222222222222222222";
const hash = `0x${"a".repeat(64)}`;

test("groups an explorer transaction and counts its root ETH transfer once", async context => {
  const call = {
    timestamp: "2026-12-01T10:00:00Z", block_number: 160000000,
    from: { hash: safe }, to: { hash: other }, value: "1000000000000000000",
  };
  context.mock.method(globalThis, "fetch", async (input: string) => {
    if (input.endsWith("/transactions")) return Response.json({ items: [{ ...call, hash, status: "ok" }] });
    if (input.endsWith("/internal-transactions")) return Response.json({ items: [
      { ...call, transaction_hash: hash, index: 0, success: true },
      { ...call, from: call.to, to: call.from, value: "1000", transaction_hash: hash, index: 1, success: true },
    ] });
    return Response.json({ items: [
      { ...call, transaction_hash: hash, token_type: "ERC-20", token: { symbol: "USDC", address_hash: other }, total: { decimals: "6", value: "42000000" } },
      { ...call, transaction_hash: hash, token_type: "ERC-1155", token: { symbol: "NFT" }, total: { decimals: "0", value: "1" } },
    ] });
  });

  const result = await readWalletActivity(safe);
  assert.equal(result.partial, false);
  assert.equal(result.transactions.length, 1);
  assert.deepEqual(result.transactions[0].movements.map(({ direction, symbol }) => [direction, symbol]), [
    ["out", "ETH"], ["in", "ETH"], ["out", "USDC"],
  ]);
});

test("distinguishes an unavailable explorer feed from empty wallet history", async context => {
  context.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  assert.deepEqual(await readWalletActivity(safe), { transactions: [], unavailable: true, partial: true });
});
