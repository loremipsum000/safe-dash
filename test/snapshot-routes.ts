import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import next from "next";
import { sumActivity } from "../lib/activity.ts";
import { readCensus } from "../lib/census.ts";
import { marketHistory } from "../lib/market-history.ts";
import { apiSnapshots, pageSnapshots, snapshotFiles } from "../lib/snapshot-files.mjs";

const root = process.cwd();

test("each built route traces only the snapshot files it uses", () => {
  const routes = { ...pageSnapshots, ...apiSnapshots };
  const manifest = JSON.parse(readFileSync(join(root, ".next/app-path-routes-manifest.json"), "utf8"));
  assert.deepEqual(Object.values(manifest).sort(), Object.keys(routes).sort());
  for (const [route, expected] of Object.entries(routes)) {
    const trace = join(
      root,
      ".next/server/app",
      route,
      route.startsWith("/api/") ? "route.js.nft.json" : "page.js.nft.json",
    );
    const { files }: { files: string[] } = JSON.parse(readFileSync(trace, "utf8"));
    const assets = files
      .map((path) => relative(root, resolve(dirname(trace), path)))
      .filter((file) => file.startsWith("data/"));
    assert.deepEqual(assets.sort(), expected.map((file) => "data/" + file).sort(), route);
  }
});

test("snapshot routes handle filters, an unavailable ledger and recovery", async (t) => {
  const census = readCensus();
  const report = marketHistory();
  assert(census && report);
  // Use an isolated data directory. Never rename or write to the real snapshots.
  const dir = mkdtempSync(join(tmpdir(), "safe-routes-"));
  t.after(() => {
    process.chdir(root);
    rmSync(dir, { recursive: true, force: true });
  });
  for (const name of [".next", "node_modules", "next.config.mjs", "lib", "package.json"])
    symlinkSync(join(root, name), join(dir, name));
  mkdirSync(join(dir, "data"));
  const expose = (file: string) => symlinkSync(join(root, "data", file), join(dir, "data", file));
  for (const file of snapshotFiles)
    if (file !== "recent-events.db" && file !== "whale-actions.db") expose(file);
  process.chdir(dir);
  process.env.SNAPSHOT_MODE = "1";
  const app = next({ dev: false, dir, hostname: "127.0.0.1" });
  await app.prepare();
  t.after(() => app.close());
  const get = await routeClient(t, app);
  assert.deepEqual(await (await get("/api/block")).json(), { block: census.head.last, snapshot: true });
  const start = await get("/api/block", {
    method: "POST",
    headers: { "X-Dashboard": "start" },
  });
  assert.equal(start.status, 405);
  assert.equal((await get("/api/safes/invalid")).status, 400);
  assert.equal((await get("/api/search?q=a")).status, 400);
  assert.equal((await get("/api/positions?q=" + "a".repeat(1025))).status, 400);
  assert.equal((await get("/api/activity/receipts?from=2&to=1")).status, 400);
  assert.equal((await get("/api/activity/receipts?source=market&from=1&to=2&block=0")).status, 409);
  assert.equal((await get("/api/export?table=positions&part=0")).status, 400);
  const unavailable = await get("/api/export?table=transactions");
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("content-disposition"), null);
  assert.equal(await unavailable.text(), "Snapshot unavailable");
  expose("recent-events.db");
  const query = "?filter=borrowers&min=100000";
  const html = await (await get("/" + query)).text();
  const body = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/)?.[1];
  assert(body && body.includes("position-placeholder"));
  assert.doesNotMatch(body, /href="\/safes\//);
  const page = await (await get("/api/positions" + query)).json();
  assert(page.rows.length > 0);
  for (const row of page.rows) {
    assert(BigInt(row.debt) > 0n);
    assert(BigInt(row.debt) >= 100000n * 10n ** 53n || BigInt(row.collateral) >= 100000n * 10n ** 26n);
  }
  const matches = await (await get("/api/search?q=" + page.rows[0].address)).json();
  assert.equal(matches[0].address, page.rows[0].address);
  const safe = page.rows[0].address;
  expose("whale-actions.db");
  const profile = await get("/safes/" + safe);
  assert.equal(profile.status, 200);
  const snapshot = await profile.text();
  assert.ok(snapshot.includes('<h1 title="' + safe + '">'));
  assert.ok(snapshot.includes('aria-label="Refresh Safe"'));
  for (const [path, target] of [
    ["/alerts?safe=" + safe, "/notifications?safe=" + safe],
    ["/whales?days=30&q=treasury", "/activity?view=balances&q=treasury&days=30#accounts"],
  ]) {
    const redirect = await get(path, { redirect: "manual" });
    assert.equal(redirect.status, 307, path);
    assert.equal(redirect.headers.get("location"), target);
  }
  const main = await (await get("/")).text();
  const positions = main.match(/<table aria-label="Positions"[^>]*>[\s\S]*?<\/table>/)?.[0];
  assert.ok(positions);
  assert.equal(positions.match(/<tr>/g)?.length, 31);
  assert.ok(!positions.includes("position-placeholder"));
  const to = report.head.time + 1;
  const receipts = await get(
    "/api/activity/receipts?source=market&block=" +
      report.head.last +
      "&from=" +
      (to - 86400) +
      "&to=" +
      to +
      "&min=0",
  );
  assert.equal((await receipts.json()).total, sumActivity(report.hourlySlices).events);
  for (const table of ["transactions", "accounts", "positions", "balances", "notifications"]) {
    const csv = await get("/api/export?table=" + table + "&min=30000&q=" + page.rows[0].address);
    assert.equal(csv.status, 200, table);
    assert.match(csv.headers.get("content-type") ?? "", /^text\/csv/);
    const text = await csv.text();
    assert.match(text, /^"Safe address","Label",/);
    if (table === "positions" || table === "accounts") assert(text.includes(page.rows[0].address));
  }
  for (const [view, name] of [
    ["accounts", "Accounts"],
    ["transactions", "Lending events"],
    ["balances", "Balance trends"],
  ]) {
    const response = await get("/activity?view=" + view + "&range=24h&kind=borrow");
    assert.equal(response.status, 200, view);
    const html = await response.text();
    // The streamed loading skeleton contains its own aria-hidden table.
    const table = html.match(/<table[^>]*aria-label="[^"]+"[^>]*>[\s\S]*?<\/table>/)?.[0];
    assert.ok(table, "Missing " + name);
    assert.ok(table.includes('aria-label="' + name + '"'), name);
    assert.ok(table.includes('<th scope="col"'), name);
    assert.ok(table.includes("<tbody><tr"), name + " requires a first page");
    assert.ok(!table.includes("<th>"), name + " header without scope");
    if (view === "transactions") {
      assert.ok(table.includes("Action · 24h"));
      assert.ok(table.includes("Token amount"));
    }
  }
  const all = "/api/export?table=positions";
  const personal = all + "&q=" + page.rows[0].address;
  const label = "Browser A only";
  const data = Buffer.from(JSON.stringify([[page.rows[0].address, label, "", 0]])).toString("base64url");
  const labeled = await get(personal, { headers: { cookie: "monitor-labels=" + data } });
  assert.equal(labeled.status, 200);
  assert.match(labeled.headers.get("cache-control") ?? "", /no-store/);
  assert.ok((await labeled.text()).includes(label));
  for (const cookie of ["", "monitor-labels=broken"]) {
    const visitor = await get(personal, { headers: { cookie } });
    assert.equal(visitor.status, 200);
    const csv = await visitor.text();
    assert.ok(csv.includes(page.rows[0].address));
    assert.ok(!csv.includes(label));
  }
  for (const path of [all, "/api/export?table=accounts&scope=deployed"]) {
    const broad = await get(path);
    assert.equal(broad.status, 413);
    assert.equal(broad.headers.get("content-disposition"), null);
  }
  const parts = Math.ceil(census.total / 50000);
  for (const part of [1, parts]) {
    const response = await get(all + "&part=" + part);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Export-Parts"), String(parts));
    assert.equal(response.headers.get("X-Export-Snapshot"), String(census.head.time));
    assert.match(response.headers.get("Content-Disposition") ?? "", /T\d{6}Z-part-\d+\.csv/);
    assert.equal(response.headers.get("X-Export-Rows"), String(census.total));
    const lines = (await response.text()).trimEnd().split("\r\n").slice(1);
    assert.equal(lines.length, Math.min(50000, census.total - (part - 1) * 50000));
    assert.equal(new Set(lines.map((row) => row.slice(0, 44))).size, lines.length);
  }
  assert.equal((await get(all + "&part=" + (parts + 1))).status, 400);
  const notices = await (await get("/notifications")).text();
  assert.match(notices, /<table[^>]*aria-label="Latest events"/);
  assert.equal(notices.match(/<th scope="col"/g)?.length, 6);
  for (let n = 0; n < 20; n++) {
    const response = await get(all + "&q=" + page.rows[0].address);
    if (response.status === 429) {
      assert(Number(response.headers.get("Retry-After")) > 0);
      return;
    }
    await response.text();
  }
  assert.fail("Repeated CSV requests should hit the per-client limit");
});

// CI exercises a real loopback server. A restricted workspace can also send the
// same requests directly to the production handler without opening a socket.
async function routeClient(t: TestContext, app: ReturnType<typeof next>) {
  const handle = app.getRequestHandler();
  if (process.env.ROUTE_TEST_IN_PROCESS === "1") {
    const { createRequestResponseMocks } = await import("next/dist/server/lib/mock-request.js");
    const { Socket } = await import("node:net");
    return async (url: string, options: RequestInit = {}) => {
      const chunks: Buffer[] = [];
      const { req, res } = createRequestResponseMocks({
        url,
        method: options.method ?? "GET",
        headers: { host: "127.0.0.1", ...Object.fromEntries(new Headers(options.headers)) },
        socket: new Socket(),
        resWriter(chunk) {
          chunks.push(Buffer.from(chunk));
          return true;
        },
      });
      await Promise.all([once(res, "finish"), handle(req, res)]);
      const headers = new Headers();
      for (const [key, value] of Object.entries(res.getHeaders())) {
        if (value !== undefined) headers.set(key, String(value));
      }
      return new Response(chunks.length ? new Uint8Array(Buffer.concat(chunks)) : null, {
        headers,
        status: res.statusCode,
      });
    };
  }
  const server = createServer(handle);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  const address = server.address();
  assert(address && typeof address === "object");
  return (path: string, options: RequestInit = {}) =>
    fetch("http://127.0.0.1:" + address.port + path, { ...options, signal: AbortSignal.timeout(30000) });
}
