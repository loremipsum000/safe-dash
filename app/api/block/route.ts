import { snapshotMode } from "@/lib/runtime";
import { readCensus } from "@/lib/census";
import { optimismClient } from "@/lib/chain";
import { canStartJobs } from "@/lib/operator";
import { positionStatus, startPositionUpdates } from "@/lib/position-updates";
import { startDashboardJobs, analyticsStatus, censusStatus } from "@/lib/dashboard-jobs";

const client = optimismClient();
let last: { block: number; readAt: number } | undefined;
let reading: Promise<number> | undefined;
async function readHeight() {
  const block = await client.getBlockNumber({ cacheTime: 0 });
  if ((await client.getChainId()) !== 10 || block <= 0n) throw new Error("OP Mainnet unavailable");
  last = { block: Number(block), readAt: Date.now() };
  return last.block;
}

export async function GET(request: Request) {
  if (snapshotMode) {
    try {
      const census = readCensus();
      if (census) return Response.json({ block: census.head.last, snapshot: true });
    } catch {
      // Invalid and absent snapshots both need a republish.
    }
    return Response.json(
      { block: null, snapshot: true },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  const search = new URL(request.url).searchParams;
  const portfolio = search.has("positions") ? positionStatus() : undefined;
  const census = portfolio ? censusStatus() : undefined;
  const analytics = search.has("analytics") ? analyticsStatus() : undefined;
  const headers = { "Cache-Control": "no-store" };
  try {
    const block =
      last && Date.now() - last.readAt < 4000
        ? last.block
        : await (reading ??= readHeight().finally(() => {
            reading = undefined;
          }));
    return Response.json({ block, portfolio, analytics, census }, { headers });
  } catch {
    return Response.json({ block: null, portfolio, analytics, census }, { status: 503, headers });
  }
}

// Starting the local indexers changes state. A link preview or GET poll
// must never start background processes.
export function POST(request: Request) {
  if (snapshotMode) return new Response(null, { status: 405, headers: { Allow: "GET" } });
  if (!canStartJobs(request)) return new Response(null, { status: 403 });
  startPositionUpdates();
  startDashboardJobs();
  return new Response(null, { status: 204 });
}
