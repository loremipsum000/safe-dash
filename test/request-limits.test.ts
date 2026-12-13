import { logMessage } from "../lib/log-message.ts";
import { collectParts } from "../lib/download.ts";
import assert from "node:assert/strict";
import { writeFileSync, rmSync, renameSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "./helpers.ts";
import test from "node:test";
import { rateLimit, sharedLookups } from "../lib/request-limits.ts";
import { snapshotCache } from "../lib/snapshot-cache.ts";
import { ExportTooLarge, ExportWindow, exportSize } from "../lib/export-window.ts";

test("the throttle refills gradually and reports how long to wait", () => {
  const limit = rateLimit(2, 10000);
  const request = new Request("http://localhost");
  assert.equal(limit(request, 0), undefined);
  assert.equal(limit(request, 0), undefined);
  const denied = limit(request, 1500);
  assert.equal(denied?.status, 429);
  assert.equal(denied?.headers.get("retry-after"), "4");
  assert.equal(limit(request, 5000), undefined);
  assert.equal(limit(request, 5000)?.status, 429);
});
test("duplicate RPC reads share a job and failures release the concurrency slot", async () => {
  const lookup = sharedLookups<number>(10000, 1, 1);
  let calls = 0;
  const read = async () => ++calls;
  const first = lookup("a", read);
  assert.equal(lookup("a", read), first);
  assert.equal(lookup("b", read), null);
  assert.equal(await first, 1);
  assert.equal(await lookup("a", read), 1);
  await assert.rejects(
    lookup("b", async () => {
      throw Error("offline");
    })!,
    /offline/,
  );
  assert.equal(await lookup("b", read), 2);
  assert.equal(await lookup("a", read), 3);
  const expired = sharedLookups<number>(0, 1, 1);
  assert.equal(await expired("a", read), 4);
  assert.equal(await expired("a", read), 5);
});
test("public results expire on same-size replacement with preserved mtime", (t) => {
  const dir = temporaryDirectory(t);
  const file = join(dir, "snapshot");
  for (const path of [file, file + ".new"]) {
    writeFileSync(path, "data");
    utimesSync(path, 1, 1);
  }
  const cached = snapshotCache<number>([file], 1);
  let calls = 0;
  const load = () => ++calls;
  assert.equal(cached("a", load), 1);
  assert.equal(cached("a", load), 1);
  renameSync(file + ".new", file);
  assert.equal(cached("a", load), 2);
  assert.equal(cached("b", load), 3);
  assert.equal(cached("a", load), 4);
  rmSync(file);
  assert.throws(() => cached("a", load), /ENOENT/);
});
test("unpaged exports never silently truncate and the last part contains the remainder", () => {
  const rows = Array.from({ length: exportSize + 1 }, (_, i) => i);
  assert.throws(() => new ExportWindow(null).slice(rows, 1), ExportTooLarge);
  const last = new ExportWindow(2);
  assert.deepEqual(last.slice(rows, 1), [exportSize]);
  assert.equal(last.parts, 2);
  assert.equal(last.count, rows.length);
});

test("a multipart CSV keeps one header and rejects mixed snapshots", async (t) => {
  const header = '\uFEFF"Safe address","Label","Value"\r\n';
  const lines = ['"0xa","Málaga",1\r\n', '"0xb","★",2\r\n'];
  let changed = false;
  t.mock.method(globalThis, "fetch", async (path: string) => {
    const part = Number(path.split("part=")[1]);
    return new Response(header + lines[part - 1], {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": 'attachment; filename="safes-positions-part-' + part + '.csv"',
        "X-Export-Parts": "2",
        "X-Export-Snapshot": changed && part === 2 ? "11" : "10",
        "X-Export-Rows": "2",
      },
    });
  });
  const collect = () => collectParts("/api/export?table=positions", new AbortController().signal, () => {});
  const result = await collect();
  assert.equal(result.filename, "safes-positions.csv");
  assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), Buffer.from(header + lines.join("")));
  changed = true;
  await assert.rejects(collect(), /Snapshot changed/);
});

test("operator logs omit provider URLs and extra diagnostic lines", () => {
  assert.equal(
    logMessage(new Error("RPC failed https://example.test/secret?token=key\nmore details")),
    "RPC failed [endpoint]",
  );
});

test("a successful HTTP response with a short or unfinished CSV never becomes a download", async (t) => {
  const header = '\uFEFF"Safe address","Label","Value"\r\n';
  const record = '"0xa","quoted ""text""\r\nnext",4\r\n';
  let body = header + record;
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(body, {
        headers: {
          "Content-Type": "text/csv",
          "X-Export-Parts": "1",
          "X-Export-Snapshot": "11",
          "X-Export-Rows": "2",
        },
      }),
  );
  const read = () => collectParts("/api/export?table=positions", new AbortController().signal, () => {});
  await assert.rejects(read(), /Incomplete CSV/);
  body += record.slice(0, -1);
  await assert.rejects(read(), /Incomplete CSV/);
  body += "\n";
  assert.equal((await read()).blob.size, Buffer.byteLength(body));
});
