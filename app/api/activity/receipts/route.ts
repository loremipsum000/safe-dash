import { rateLimit } from "@/lib/request-limits";
import { snapshotMode } from "@/lib/runtime";
import { tiers } from "@/lib/exposure";
import { readActivityReceipts } from "@/lib/activity-receipts";
import { readCapture } from "@/lib/store";
import { requestLabels } from "@/app/preferences";
import {
  receiptAccounts,
  ledgerPage,
  marketHistory,
  marketCount,
  openActivityLedger,
} from "@/lib/market-history";
import { activityKinds, type ActivityKind } from "@/lib/types";

const throttle = rateLimit(120);
const headers = { "Cache-Control": "no-store" };

function wholeNumber(value: string | null) {
  if (!value || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export async function GET(request: Request) {
  const limited = throttle(request);
  if (limited) return limited;
  const search = new URL(request.url).searchParams;
  const min = tiers.find((n) => n === Number(search.get("min")));
  const from = wholeNumber(search.get("from"));
  const to = wholeNumber(search.get("to"));
  const page = wholeNumber(search.get("page") ?? "0");
  const kind = search.get("kind") ?? "all";
  const sort = search.get("sort") ?? "newest";
  const block = search.get("block");
  if (
    min === undefined ||
    from === null ||
    to === null ||
    to <= from ||
    page === null ||
    (sort !== "newest" && sort !== "asc" && sort !== "desc") ||
    (block !== null && wholeNumber(block) === null) ||
    (kind !== "all" && !activityKinds.includes(kind as ActivityKind))
  ) {
    return Response.json({ error: "Invalid receipt filters." }, { status: 400, headers });
  }

  try {
    if (search.get("source") === "market") {
      const report = marketHistory();
      if (!report || wholeNumber(block) !== report.head.last)
        return Response.json({ error: "History changed." }, { status: 409, headers });
      const db = openActivityLedger(report.head);
      if (!db) return Response.json({ error: "Local receipts unavailable." }, { status: 503, headers });
      try {
        const query = {
          from: snapshotMode ? Math.max(from, report.head.time + 1 - 86400) : from,
          to: Math.min(to, report.head.time + 1),
          page,
          sort,
          min,
          accounts: receiptAccounts(search.get("q") ?? "", await requestLabels()),
          kind: kind as ActivityKind | "all",
        } as const;
        const receipts = ledgerPage(
          db,
          report.head,
          query,
          snapshotMode ? undefined : marketCount(report, query),
          report.reserves,
        );
        return Response.json(receipts, { headers });
      } finally {
        db.close();
      }
    }
    const capture = readCapture();
    if (block !== null && wholeNumber(block) !== capture.block) {
      return Response.json(
        { error: "The snapshot changed. Refresh to see its receipts." },
        { status: 409, headers },
      );
    }
    const receipts = readActivityReceipts(capture, {
      from,
      min,
      to,
      page,
      sort,
      kind: kind as ActivityKind | "all",
    });
    return Response.json(receipts, { headers });
  } catch {
    return Response.json({ error: "Receipts are temporarily unavailable." }, { status: 503, headers });
  }
}
