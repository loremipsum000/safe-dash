import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { WhaleReport } from "./whales.ts";
const file = join(process.cwd(), "data", "whales.json.gz");
let cached: { mtime: number; report: WhaleReport } | undefined;
export function whaleReport() {
  if (!existsSync(file)) return null;
  const mtime = statSync(file).mtimeMs;
  if (cached?.mtime !== mtime)
    cached = { mtime, report: JSON.parse(gunzipSync(readFileSync(file)).toString()) };
  return cached.report;
}
