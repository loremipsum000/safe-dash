import { fileRevision } from "./snapshot-cache.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { WhaleReport } from "./whales.ts";
const file = join(process.cwd(), "data", "whales.json.gz");
let cached: { version: string; report: WhaleReport } | undefined;
export function whaleReport() {
  if (!existsSync(file)) return null;
  const version = fileRevision(file);
  if (cached?.version !== version)
    cached = { version, report: JSON.parse(gunzipSync(readFileSync(file)).toString()) };
  return cached.report;
}
