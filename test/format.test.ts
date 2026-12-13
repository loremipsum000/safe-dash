import assert from "node:assert/strict";
import test from "node:test";
import { balanceUsd, formatUsd, formatPercentage, formatTokens, compact, money, pct } from "../lib/format.ts";
import { usdValue } from "../lib/units.ts";
import { feeUsd } from "../lib/liquidation.ts";

for (const decimals of [26, 53]) {
  test("USD rendering at " + decimals + " decimals preserves dust, cents and signs", () => {
    const dollar = 10n ** BigInt(decimals);
    const cent = dollar / 100n;
    for (const [amount, summary, balance] of [
      [0n, "$0.00", "$0.00"],
      [1n, "<$0.01", "<$0.01"],
      [-1n, "−<$0.01", "−<$0.01"],
      [cent - 1n, "<$0.01", "<$0.01"],
      [cent, "$0.01", "$0.01"],
      [-cent, "−$0.01", "−$0.01"],
      [10n * dollar, "$10", "$10.00"],
      [9999n * cent, "$100", "$99.99"],
      [100n * dollar, "$100", "$100"],
      [-12345n * cent, "−$123", "−$123"],
      [1000000n * dollar, "$1,000,000", "$1,000,000"],
    ] as const) {
      assert.equal(formatUsd(amount, decimals), summary);
      assert.equal(balanceUsd(String(amount), decimals), balance);
    }
    assert.equal(formatUsd(-12345n * cent, decimals, 2), "−$123.45");
  });
}

test("fees and chart labels show signed values below a cent", () => {
  for (const sign of [-1, 1]) {
    const expected = (sign < 0 ? "−" : "") + "<$0.01";
    assert.equal(feeUsd(BigInt(sign)), expected);
    assert.equal(money(sign * 0.001), expected);
    assert.equal(compact(sign * 0.001), expected);
  }
  assert.equal(money(-0.02), "−$0.02");
  assert.equal(pct(-0.001), "−<0.1%");
  assert.equal(formatPercentage(9999n), "99.99%");
});

test("eight-decimal units and absent prices stay distinct from zero", () => {
  const token = { id: 1, decimals: 8, symbol: "ASSET", address: "0x12", price: "0" } as const;
  assert.equal(formatTokens("1", token, 8), "0.00000001 ASSET");
  assert.equal(formatTokens("1", token), "<0.01 ASSET");
  assert.equal(usdValue("1", token), null);
  assert.equal(usdValue("0", { ...token, price: "100000000" }), 0n);
});
