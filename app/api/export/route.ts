import { snapshotMode } from "@/lib/runtime";
import { requestAlerts, requestLabels } from "@/app/preferences";
import { csvStream } from "@/lib/csv";
import { records, sources } from "@/lib/export-records";
import { ExportTooLarge, ExportWindow } from "@/lib/export-window";
import { rateLimit } from "@/lib/request-limits";
import type { Address } from "@/lib/types";

export const maxDuration = 30;
const throttle = rateLimit(18);
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const { table, part } = params;
  if (!sources.includes(table) || (part !== undefined && !/^[1-9]\d{0,3}$/.test(part)))
    return new Response("Invalid export", { status: 400, headers });
  const limited = throttle(request);
  if (limited) return limited;

  const batch = snapshotMode ? new ExportWindow(part ? Number(part) : null) : undefined;
  try {
    const labels = await requestLabels();
    let watched: Address[] = [];
    if (table === "notifications") {
      const db = await requestAlerts();
      try {
        watched = [...new Set(db.watches().map((w) => w.safe))];
      } finally {
        db.close();
      }
    }
    const stream = csvStream(records(table, params, labels, watched, batch), request.signal);
    if (batch?.part && batch.part > batch.parts) {
      await stream.cancel();
      return new Response("Export part out of range", { status: 400, headers });
    }
    const date =
      new Date(batch ? batch.timestamp * 1000 : Date.now()).toISOString().slice(0, 19).replaceAll(":", "") +
      "Z";
    const suffix = batch && batch.parts > 1 ? "-part-" + batch.part : "";
    const file = "safes-" + table + "-" + date + suffix + ".csv";
    return new Response(stream, {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="' + file + '"',
        "X-Content-Type-Options": "nosniff",
        ...(batch && {
          "X-Export-Parts": String(batch.parts),
          "X-Export-Snapshot": String(batch.timestamp),
          "X-Export-Rows": String(batch.count),
        }),
      },
    });
  } catch (error) {
    if (error instanceof ExportTooLarge)
      return new Response(
        "Over 50,000 rows. Narrow the filters or request a numbered part starting at part=1.",
        { status: 413, headers },
      );
    return new Response("Snapshot unavailable", { status: 503, headers });
  }
}
