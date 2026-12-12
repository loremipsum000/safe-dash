import { localActivity } from "@/lib/discovery";
import { ledgerSafe } from "@/lib/market-history";
import { parseAddress } from "@/lib/domain";
import { readCapture } from "@/lib/store";
import { liveProfile, lookupSafe } from "@/lib/live-safe";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ address: string }> }) {
  const address = parseAddress((await params).address);
  if (!address) return Response.json({ error: "Invalid Safe address" }, { status: 400, headers });
  const capture = readCapture();
  try {
    if (new URL(request.url).searchParams.get("summary") === "1") {
      const match = await lookupSafe(address, capture, true);
      return Response.json(
        match && {
          verified: match.verified,
          position: match.position,
          block: match.block,
          timestamp: match.timestamp,
        },
        { headers },
      );
    }
    const recentIndex = (ledgerSafe(address, true) ?? localActivity(address, true))?.head;
    const result = await liveProfile(address, capture, recentIndex);
    return Response.json({ ...result, base: Math.max(capture.block, recentIndex?.last ?? 0) }, { headers });
  } catch {
    return Response.json({ error: "Optimism unavailable" }, { status: 503, headers });
  }
}
