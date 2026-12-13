import { timingSafeEqual } from "node:crypto";

type RequestHeaders = Pick<Headers, "get">;
export function isLoopback(host: string | null) {
  return !!host && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
}

// Without a password this is a single-user server bound to the loopback
// interface. The Host check is additional protection, not a network boundary.
export function operatorAccess(headers: RequestHeaders, token = process.env.OPERATOR_TOKEN) {
  if (!token) return isLoopback(headers.get("host"));
  const value = headers.get("authorization");
  if (!value || !/^Basic /i.test(value)) return false;
  const supplied = Buffer.from(value.slice(6), "base64");
  const expected = Buffer.from("operator:" + token);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function canStartJobs(request: Request) {
  const { headers } = request;
  const origin = headers.get("origin");
  const host = headers.get("host");
  return (
    request.method === "POST" &&
    isLoopback(host) &&
    (origin === "http://" + host || origin === "https://" + host) &&
    headers.get("x-dashboard") === "start" &&
    operatorAccess(headers)
  );
}
