import { censusPage, readCensus } from "@/lib/census";
import { requestLabels } from "@/app/preferences";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!readCensus()) return Response.json({ error: "Positions unavailable" }, { status: 503, headers });
  return Response.json(
    censusPage(Object.fromEntries(new URL(request.url).searchParams), await requestLabels()),
    {
      headers,
    },
  );
}
