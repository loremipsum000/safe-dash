import { searchAccounts } from "@/lib/account-search";
import { addressPattern } from "@/lib/search";
import { rateLimit } from "@/lib/request-limits";

const throttle = rateLimit(120);
export function GET(request: Request) {
  const limited = throttle(request);
  if (limited) return limited;
  const pattern = addressPattern(new URL(request.url).searchParams.get("q") ?? "");
  if (pattern === null) return Response.json([], { status: 400 });
  try {
    return Response.json(searchAccounts(pattern), {
      headers: { "Cache-Control": "public, max-age=60, s-maxage=300" },
    });
  } catch {
    return Response.json(
      { error: "Search unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
