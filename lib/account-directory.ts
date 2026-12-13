import { addressFilter } from "./address-filter.ts";
import { DatabaseSync } from "node:sqlite";
import type { ExportWindow } from "./export-window.ts";
import { ROWS_PER_PAGE } from "./domain.ts";
import { activityKinds, type ActivityReceiptQuery, type Address } from "./types.ts";
import type { ActivityRange } from "./activity.ts";
import { factorySnapshot, factoryFile, reportFile } from "./ledger-store.ts";

export type DirectoryRow = {
  address: Address;
  verified: number;
  first: number;
  last: number;
  events: number;
  volume: number;
  supply: number;
  borrow: number;
  repay: number;
  withdraw: number;
  liquidation: number;
};
function directorySelection(
  db: DatabaseSync,
  period: ActivityRange,
  kind: ActivityReceiptQuery["kind"],
  params: Record<string, string | undefined>,
  labels: Record<string, string>,
  registry: string,
  download: boolean,
  batch?: ExportWindow,
  timestamp = 0,
) {
  const size = ROWS_PER_PAGE;
  const query = typeof params.q === "string" ? params.q.slice(0, 80).toLowerCase().trim() : "";
  const factory = factorySnapshot(registry);
  const deployed = params.scope === "deployed" && kind === "all" && !!factory;
  const metrics = ["first", "last", "events", "volume", ...activityKinds];
  const sort =
    metrics.find((k) => params.sort === k) ?? (deployed ? "ordinal" : kind === "all" ? "volume" : kind);
  const asc = params.dir === "asc" && sort !== "ordinal";
  const direction = asc ? " ASC" : " DESC";
  const { sql: search, args: searchArgs } = query ? addressFilter(query, labels) : { sql: "", args: [] };
  function pagination(count: number) {
    const page = Math.min(
      Math.max(0, Math.floor(Number(params.page) || 0)),
      Math.max(0, Math.ceil(count / size) - 1),
    );
    return { page, count, size, sort, asc, factory, deployed };
  }
  if (deployed) {
    db.exec("PRAGMA busy_timeout=2000");
    db.prepare("ATTACH DATABASE ? AS deployed").run(registry);
    // Keep dormant Safes out of the lending aggregates. Only join the requested
    // page unless a value from the lending ledger determines the order.
    // An append between the snapshot read and this query belongs to the next page refresh.
    const source = " FROM deployed.safes WHERE ordinal < ?" + (query ? " AND " + search : "");
    const registryArgs = [factory.total, ...searchArgs];
    const paging = pagination(
      query ? Number(db.prepare("SELECT count(*) AS n" + source).get(...registryArgs)?.n) : factory.total,
    );
    const byDeployment = sort === "ordinal";
    const limit = download && !batch ? "" : " LIMIT ? OFFSET ?";
    const slice = "SELECT ordinal,address" + source + (byDeployment ? " ORDER BY ordinal DESC" + limit : "");
    const fields = metrics.map((key) => "coalesce(d." + key + ",0) AS " + key).join(",");
    const order = byDeployment ? "f.ordinal DESC" : sort + direction + ",f.ordinal DESC" + limit;
    const bounds = download ? (batch?.bounds(paging.count, timestamp) ?? []) : [size, paging.page * size];
    return {
      paging,
      stmt: db.prepare(
        "SELECT f.address,1 AS verified," +
          fields +
          " FROM (" +
          slice +
          ") AS f LEFT JOIN directory d ON d.period=? AND d.address=f.address ORDER BY " +
          order,
      ),
      args: [...registryArgs, ...(byDeployment ? [...bounds, period] : [period, ...bounds])],
    };
  }
  const condition = ["period=?"];
  const args = [period] as string[];
  if (kind !== "all") condition.push("n_" + kind + ">0");
  if (download || params.scope === "verified" || params.scope === "deployed") condition.push("verified=1");
  if (params.scope === "large") condition.push("max(supply,withdraw,borrow,repay)>=100000");
  if (query) {
    condition.push(search);
    args.push(...searchArgs);
  }
  const where = " FROM directory WHERE " + condition.join(" AND ");
  const count = Number(db.prepare("SELECT count(*) AS n" + where).get(...args)?.n);
  const paging = pagination(count);
  return {
    paging,
    stmt: db.prepare(
      "SELECT address,verified,first,last,events,volume,supply,withdraw,borrow,repay,liquidation" +
        where +
        " ORDER BY " +
        sort +
        direction +
        ",address" +
        (download && !batch ? "" : " LIMIT ? OFFSET ?"),
    ),
    args: download
      ? [...args, ...(batch?.bounds(count, timestamp) ?? [])]
      : [...args, size, paging.page * size],
  };
}
export function directoryPage(
  period: ActivityRange,
  kind: ActivityReceiptQuery["kind"],
  params: Record<string, string | undefined>,
  labels: Record<string, string>,
  path = reportFile,
  registry = factoryFile,
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const { paging, stmt, args } = directorySelection(db, period, kind, params, labels, registry, false);
    return { ...paging, rows: stmt.all(...args).map((r) => ({ ...r }) as DirectoryRow) };
  } finally {
    db.close();
  }
}
export function* matchingAccounts(
  period: ActivityRange,
  kind: ActivityReceiptQuery["kind"],
  params: Record<string, string | undefined>,
  labels: Record<string, string>,
  path = reportFile,
  registry = factoryFile,
  batch?: ExportWindow,
  timestamp = 0,
) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const { stmt, args } = directorySelection(
      db,
      period,
      kind,
      params,
      labels,
      registry,
      true,
      batch,
      timestamp,
    );
    for (const row of stmt.iterate(...args)) yield row as DirectoryRow;
  } finally {
    db.close();
  }
}
