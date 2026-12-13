import assert from "node:assert/strict";
import test from "node:test";
import { formatTokens, formatUsd } from "../lib/domain.ts";
import type { MarketEvent, Reserve } from "../lib/types.ts";
import type { WalletTransaction } from "../lib/wallet-activity.ts";
import { walletRepayment } from "../lib/wallet-value.ts";

const safe = "0x6794662db6a212b607ecfc07360941b5ddfd4b6b";
const hash = "0x41f660a67c7302ec234c37241494cf2eed312c8e177d96f391a68e150aa9b053";
const counterparty = "0x01f8cdfb1694ea8fe4ed6c38a0fd78d1188e03f4";
const reserve: Reserve = {
  id: 0,
  address: "0x0b2c639c533813f4aa9d7837caf62653d097ff85",
  symbol: "USDC",
  price: "100000000",
  decimals: 6,
};
const amount = "25489829157";
const move = { token: reserve.address, symbol: "USDC", decimals: 6, counterparty, amount } as const;
const tx: WalletTransaction = {
  hash,
  counterparty,
  timestamp: Date.parse("2026-12-10T05:03Z") / 1000,
  direction: "out",
  method: "repay",
  failed: false,
  movements: [
    { ...move, direction: "in" },
    { ...move, direction: "out" },
  ],
};
const repay: MarketEvent = {
  kind: "repay",
  block: 160640112,
  transaction: hash,
  safe,
  reserveId: 0,
  logIndex: 194,
  amount,
  timestamp: tx.timestamp,
};
test("a withdrawal-funded repayment shows the gross repayment once with zero wallet change", () => {
  const result = walletRepayment(
    { ...tx, method: null },
    safe,
    [{ ...repay, kind: "withdraw", logIndex: 185 }, repay],
    [reserve],
  );
  assert.ok(result && result.value);
  assert.equal(result.net, 0n);
  assert.equal(result.amount, amount);
  assert.equal(formatTokens(result.amount, result.asset), "25,489.83 USDC");
  assert.equal(formatUsd(result.value, 26, 2), "$25,489.83");
});
test("use the Safe's actual repayment receipt and the reserve's quoted price", () => {
  const result = walletRepayment(
    tx,
    safe,
    [
      { ...repay, safe: counterparty },
      { ...repay, transaction: "0x11" },
      { ...repay, amount: "1000000" },
    ],
    [{ ...reserve, price: "99800000" }],
  );
  assert.equal(result?.amount, "1000000"); // Only this one-USDC receipt matches both Safe and transaction.
  assert.equal(result?.value, 99800000n * 10n ** 18n);
  const quoted = walletRepayment(tx, safe, [repay], [{ ...reserve, price: "99987000" }]);
  assert.ok(quoted?.value);
  assert.equal(formatUsd(quoted.value, 26, 2), "$25,486.52");
  assert.equal(walletRepayment(tx, safe, [repay], [{ ...reserve, price: null }])?.value, null);
});
test("without lending events only infer simple repayments with unambiguous transfers", () => {
  assert.equal(walletRepayment(tx, safe, [], [reserve])?.amount, amount);
  assert.equal(
    walletRepayment({ ...tx, movements: [tx.movements[1]] }, safe, [], [reserve])?.net,
    -BigInt(amount),
  );
  assert.equal(walletRepayment({ ...tx, method: "transfer" }, safe, [], [reserve]), null);
  assert.equal(walletRepayment({ ...tx, failed: true }, safe, [repay], [reserve]), null);
  assert.equal(
    walletRepayment(
      { ...tx, movements: [{ ...tx.movements[0], amount: "1" }, tx.movements[1]] },
      safe,
      [],
      [reserve],
    ),
    null,
  );
});
