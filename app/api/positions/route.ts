import { censusFile, censusPage, readCensus, type CensusPage } from "@/lib/census";
import { factoryFile } from "@/lib/market-history";
import { requestLabels } from "@/app/preferences";
import { snapshotCache } from "@/lib/snapshot-cache";
import { rateLimit } from "@/lib/request-limits";

const pages = snapshotCache<CensusPage>([censusFile, factoryFile], 32);
const throttle = rateLimit(120);
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const limited = throttle(request);
  if (limited) return limited;
  const url = new URL(request.url);
  if (url.search.length > 1024) return new Response("Query too long", { status: 400 });
  const params = Object.fromEntries(url.searchParams);
  try {
    if (!readCensus()) throw Error("Missing positions");
    // Search results can depend on the visitor's private labels.
    const result = params.q
      ? censusPage(params, await requestLabels())
      : pages(url.search, () => censusPage(params, {}));
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: "Positions unavailable" }, { status: 503, headers });
  }
}
