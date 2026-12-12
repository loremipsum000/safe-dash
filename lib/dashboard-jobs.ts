import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { cachePath } from "./discovery.ts";
import { factorySnapshot, ledgerFile, marketHistory } from "./market-history.ts";
import { readCensus } from "./census.ts";
import { trendReport } from "./live-trends.ts";

const execute = promisify(execFile);
const state = join(process.cwd(), "data", "jobs.sqlite");
const history = join(cachePath, "history.json");
const intervals = { market: 300000, monitor: 60000 };
type Job = keyof typeof intervals;

// A short lease survives server restarts and prevents duplicate indexers across tabs or processes.
export function claimJob(job: Job, now: number, path = state) {
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "PRAGMA busy_timeout=2000; CREATE TABLE IF NOT EXISTS jobs(name TEXT PRIMARY KEY,started INTEGER,lease INTEGER,failed INTEGER DEFAULT 0)",
    );
    return !!db
      .prepare(
        `INSERT INTO jobs(name,started,lease) VALUES(?,?,?)
    ON CONFLICT(name) DO UPDATE SET started=excluded.started,lease=excluded.lease
    WHERE started<=? AND lease<=?`,
      )
      .run(job, now, now + 120000, now - intervals[job], now).changes;
  } finally {
    db.close();
  }
}
export function updateJob(job: Job, started: number, failed: boolean | null, path = state) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout=2000");
    db.prepare("UPDATE jobs SET lease=?,failed=coalesce(?,failed) WHERE name=? AND started=?").run(
      failed === null ? Date.now() + 120000 : 0,
      failed === null ? null : Number(failed),
      job,
      started,
    );
  } finally {
    db.close();
  }
}

async function run(name: string, ...flags: string[]) {
  await execute(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", join(process.cwd(), "scripts", name + ".ts"), ...flags],
    { timeout: name === "positions-all" ? 600000 : 240000, maxBuffer: 2 ** 20 },
  );
}
async function refreshMarket() {
  // A portable installation needs the one-time full receipt index before following the chain.
  if (!existsSync(ledgerFile) || !existsSync(history)) return;
  await run("scan", "--history", "--incremental");
  const manifest = JSON.parse(readFileSync(history, "utf8"));
  const published = marketHistory();
  if (!published || manifest.last > published.head.last) {
    await run("index-history");
    await run("verify-history", "--incremental");
    await run("price-liquidations");
    await run("market-report", "--incremental");
  }
  if ((factorySnapshot()?.block ?? Infinity) < manifest.last) {
    try {
      await run("factory", "--incremental");
    } catch {
      console.warn("Factory update failed. Keeping the last complete directory.");
    }
  }
  const refreshTrends = (trendReport()?.head.last ?? Infinity) < manifest.last;
  const refreshPositions =
    (readCensus()?.head.last ?? Infinity) < manifest.last && factorySnapshot()?.block === manifest.last;
  const updates = await Promise.allSettled([
    refreshTrends && run("refresh-trends"),
    refreshPositions && run("positions-all", "--incremental"),
  ]);
  if (updates.some((r) => r.status === "rejected"))
    throw Error("One or more derived reports could not refresh");
}

const runtime = globalThis as typeof globalThis & { dashboardJobs?: Partial<Record<Job, NodeJS.Timeout>> };
async function tick(job: Job) {
  const started = Date.now();
  let heartbeat: NodeJS.Timeout | undefined;
  let claimed = false;
  let failed = false;
  try {
    claimed = claimJob(job, started);
    if (!claimed) return;
    heartbeat = setInterval(() => {
      try {
        updateJob(job, started, null);
      } catch {
        console.warn("Could not extend dashboard lease. Retrying in 30 seconds.");
      }
    }, 30000).unref();
    if (job === "monitor") await run("monitor", "--once");
    else await refreshMarket();
  } catch {
    failed = true;
    console.warn(job + " update failed. Keeping the last complete report until the next cycle.");
  } finally {
    clearInterval(heartbeat);
    if (claimed) {
      try {
        updateJob(job, started, failed);
      } catch {
        console.warn("Could not release dashboard lease");
      }
    }
    const wait = claimed ? Math.max(1000, started + intervals[job] - Date.now()) : 10000;
    runtime.dashboardJobs![job] = setTimeout(() => void tick(job), wait).unref();
  }
}
export function startDashboardJobs() {
  if (runtime.dashboardJobs) return;
  runtime.dashboardJobs = {};
  void tick("monitor");
  void tick("market");
}

export function censusStatus() {
  const report = readCensus();
  if (!report) return;
  const block = report.head.last;
  if (!existsSync(state)) return { block };
  const db = new DatabaseSync(state, { readOnly: true });
  try {
    const row = db.prepare("SELECT started,lease,failed FROM jobs WHERE name='market'").get();
    return {
      block,
      started: Number(row?.started) || undefined,
      running: Number(row?.lease) > Date.now(),
      delayed: !!row?.failed || !existsSync(ledgerFile) || !existsSync(history),
    };
  } finally {
    db.close();
  }
}
export function analyticsStatus() {
  const market = marketHistory()?.head.last;
  const trends = trendReport()?.head.last;
  let failed = false;
  if (existsSync(state)) {
    const db = new DatabaseSync(state, { readOnly: true });
    try {
      failed = !!db.prepare("SELECT failed FROM jobs WHERE name='market'").get()?.failed;
    } finally {
      db.close();
    }
  }
  return { market, trends, factory: factorySnapshot()?.block, failed };
}
