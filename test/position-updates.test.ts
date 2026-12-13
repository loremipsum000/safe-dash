import { captureKey } from "../lib/capture-key.ts";
import assert from "node:assert/strict";
import { temporaryDirectory } from "./helpers.ts";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import seed from "../data/seed.json" with { type: "json" };
import { collectPositions, comparisonTimes, type PositionSnapshot } from "../lib/collect-positions.ts";
import {
  POSITION_INTERVAL,
  positionStatus,
  refreshPositions,
  savedPositions,
} from "../lib/position-updates.ts";
import type { Client } from "../lib/chain.ts";
import type { Capture } from "../lib/types.ts";

const base = seed as Capture;
const start = base.timestamp * 1000;

function database(t: TestContext) {
  const dir = temporaryDirectory(t);
  return join(dir, "test.sqlite");
}

function nextSnapshot(prior: PositionSnapshot | null): PositionSnapshot {
  const { block, timestamp } = prior ?? base;
  return {
    block: block + 150,
    timestamp: timestamp + 300,
    blockHash: base.blockHash,
    positions: base.positions,
    reserves: base.reserves,
    history: [],
    hourly: [],
  };
}

test("multiple tabs share one Positions read per five-minute interval", async (t) => {
  const file = database(t);
  let calls = 0;
  const read = async (_base: Capture, prior: PositionSnapshot | null) => {
    calls++;
    return nextSnapshot(prior);
  };
  const run = (now: number) => refreshPositions(base, file, read, now);
  assert.equal(savedPositions(base, file), null);
  const due = start + 300_000;
  assert.deepEqual(await Promise.all([run(start), run(start)]), [due, due]);
  assert.equal(await run(due - 1), due);
  assert.equal(calls, 1);
  assert.equal(savedPositions(base, file)?.block, base.block + 150);
  await run(due);
  assert.equal(calls, 2);
  assert.equal(savedPositions(base, file)?.block, base.block + 300);
  assert.equal(savedPositions({ ...base, positions: base.positions.slice(1) }, file), null);
});

test("failed, partial and stale refreshes keep the last complete snapshot until recovery", async (t) => {
  const file = database(t);
  const first = nextSnapshot(null);
  const second = nextSnapshot(first);
  await refreshPositions(base, file, async () => first, start);
  const failures = [
    async () => {
      throw Error("offline");
    },
    async () => ({ ...second, positions: second.positions.slice(1) }),
    async () => first,
  ];
  let now = start;
  for (const read of failures) {
    now += POSITION_INTERVAL;
    await assert.rejects(refreshPositions(base, file, read, now));
    await refreshPositions(base, file, async () => second, now + 1);
    assert.deepEqual(savedPositions(base, file), first);
  }
  await refreshPositions(base, file, async () => second, now + POSITION_INTERVAL);
  assert.deepEqual(savedPositions(base, file), second);
});

test("period comparisons roll forward exactly while interior observations are reused", () => {
  const end = base.timestamp + 29 * 3600 + 100;
  for (const hourly of [false, true]) {
    const length = hourly ? 24 : 90;
    const step = hourly ? 3600 : 86400;
    const cutoffs = hourly ? [24] : [7, 30, 90];
    const times = comparisonTimes(base.timestamp, end, length, hourly);
    const later = comparisonTimes(base.timestamp, end + 300, length, hourly);
    assert.equal(times.length, length);
    for (let i = 0; i < length; i++) {
      assert.ok(times[i] < (times[i + 1] ?? end));
      if (cutoffs.includes(length - i)) {
        assert.equal(times[i], end - (length - i) * step);
        assert.equal(later[i], times[i] + 300);
      } else {
        assert.equal(times[i], later[i]);
      }
    }
  }
});

test("a stale head or wrong network is rejected before fetching any balances", async () => {
  for (const chain of [1, 10]) {
    const age = chain === 10 ? 600 : 0;
    const gap = Math.floor((Date.now() / 1000 - age - base.timestamp) / 2);
    const client = {
      getChainId: async () => chain,
      getBlock: async () => ({
        number: BigInt(base.block + gap),
        timestamp: BigInt(base.timestamp + gap * 2),
      }),
    } as unknown as Client;
    await assert.rejects(collectPositions(base, null, client), /Unexpected or stale/);
  }
});

test("reading a missing or stale portfolio never starts a refresh", async (t) => {
  const file = database(t);
  const state = globalThis as typeof globalThis & {
    portfolioTimer?: NodeJS.Timeout;
    refreshingPortfolio?: boolean;
  };
  assert.deepEqual(positionStatus(file), { block: null, delayed: true });
  await refreshPositions(base, file, async () => nextSnapshot(null), 1);
  assert.equal(positionStatus(file).started, 1);
  assert.equal(state.portfolioTimer, undefined);
  assert.ok(!state.refreshingPortfolio);
});

test("capture keys invalidate only the stores that depend on each discovery change", () => {
  const reversed = { ...base, positions: [...base.positions].reverse() };
  const missing = { ...base, missingPositions: [...base.missingPositions, base.positions[0].address] };
  const history = { ...base, windows: base.windows.slice(1) };
  for (const scope of ["positions", "signals"] as const) {
    assert.equal(captureKey(reversed, scope), captureKey(base, scope));
    assert.notEqual(captureKey({ ...base, blockHash: "0x11" }, scope), captureKey(base, scope));
  }
  assert.equal(captureKey(base, "positions"), captureKey(history, "positions"));
  assert.notEqual(captureKey(base, "signals"), captureKey(history, "signals"));
  assert.equal(captureKey(base, "signals"), captureKey(missing, "signals"));
  assert.notEqual(captureKey(base, "positions"), captureKey(missing, "positions"));
});
