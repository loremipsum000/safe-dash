import { localActivity } from "@/lib/discovery";
import { ledgerSafe } from "@/lib/market-history";
import { parseAddress } from "@/lib/domain";
import { readCapture } from "@/lib/store";
import { liveProfile, lookupSafe } from "@/lib/live-safe";
import { rateLimit, sharedLookups } from "@/lib/request-limits";
import type { Address, Capture } from "@/lib/types";

export const maxDuration = 20;
const headers = { "Cache-Control": "private, no-store" };
const throttle = rateLimit(15);

async function readProfile(address: Address, capture: Capture, summary: boolean) {
  const signal = AbortSignal.timeout(15_000);
  if (summary) {
    const match = await lookupSafe(address, capture, true, undefined, signal);
    return (
      match && {
        verified: match.verified,
        position: match.position,
        block: match.block,
        timestamp: match.timestamp,
      }
    );
  }
  const recentIndex = (ledgerSafe(address, true) ?? localActivity(address, true))?.head;
  const result = await liveProfile(address, capture, recentIndex, signal);
  return { ...result, base: Math.max(capture.block, recentIndex?.last ?? 0) };
}

const cached = sharedLookups<Awaited<ReturnType<typeof readProfile>>>(15_000, 128, 8);
export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  const address = parseAddress((await params).address);
  if (!address) return Response.json({ error: "Invalid Safe address" }, { status: 400, headers });
  const limited = throttle(request);
  if (limited) return limited;
  try {
    const capture = readCapture();
    const summary = new URL(request.url).searchParams.get("summary") === "1";
    const job = cached([address, capture.block, summary].join(":"), () =>
      readProfile(address, capture, summary),
    );
    if (!job)
      return Response.json(
        { error: "Lookups busy" },
        { status: 503, headers: { ...headers, "Retry-After": "2" } },
      );
    return Response.json(await job, { headers });
  } catch {
    return Response.json({ error: "Optimism unavailable" }, { status: 503, headers });
  }
}
