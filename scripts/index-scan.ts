import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { cachePath, indexFile, groupsFor, type Manifest, type CompactAction } from "../lib/discovery.ts";
import type { Address } from "../lib/types.ts";

const follow = process.argv.includes("--follow");
const name = follow ? Number(process.env.SCAN_END) + ".json" : "complete.json";
const m = JSON.parse(readFileSync(join(cachePath, name), "utf8")) as Manifest;
const groups = groupsFor(m);
const db = new DatabaseSync(indexFile);
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA busy_timeout=5000;
PRAGMA synchronous=NORMAL;
CREATE TABLE IF NOT EXISTS by_user (safe TEXT, slice TEXT, body TEXT, PRIMARY KEY(safe,slice)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ready (slice TEXT PRIMARY KEY, logs INTEGER);
CREATE TABLE IF NOT EXISTS active (id INTEGER PRIMARY KEY,body TEXT);
`);
const insert = db.prepare("INSERT INTO by_user VALUES (?,?,?)");
const mark = db.prepare("INSERT INTO ready VALUES (?,?)");
const has = db.prepare("SELECT logs FROM ready WHERE slice=?");
let total = 0;
try {
  for (const { key, ranges } of groups) {
    const old = has.get(key);
    if (old) {
      total += Number(old.logs);
      continue;
    }
    const byOwner = new Map<Address, CompactAction[]>();
    let count = 0;
    for (const { a, b, file } of ranges) {
      if (follow) for (let wait = 0; !existsSync(file) && wait < 120; wait++) await pause(2500);
      const rows = JSON.parse(gunzipSync(readFileSync(file)).toString()) as CompactAction[];
      const seen = new Set<string>();
      for (const item of rows) {
        const [owner, block, i] = item;
        const id = block + ":" + i;
        if (block < a || block > b || seen.has(id)) throw Error("Invalid or duplicate event in " + file);
        seen.add(id);
        let list = byOwner.get(owner);
        if (!list) {
          list = [];
          byOwner.set(owner, list);
        }
        list.push(item);
      }
      count += rows.length;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const [owner, list] of byOwner) insert.run(owner, key, JSON.stringify(list));
      mark.run(key, count);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    total += count;
    console.log(key, total, "indexed");
  }
  const { ranges, ...head } = m;
  db.prepare("INSERT OR REPLACE INTO active VALUES (1,?)").run(
    JSON.stringify({ ...head, keys: groups.map((g) => g.key) }),
  );
  console.log("Indexed", total, "actions", m.first, m.last);
} finally {
  db.close();
}
