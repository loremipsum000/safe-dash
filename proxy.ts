import { operatorAccess } from "./lib/operator";
import { snapshotMode } from "./lib/runtime";

export function proxy(request: Request) {
  if (snapshotMode || operatorAccess(request.headers)) return;
  if (!process.env.OPERATOR_TOKEN) return new Response(null, { status: 403 });
  return new Response("Operator sign-in required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Borrow Monitor", charset="UTF-8"',
      "Cache-Control": "private, no-store",
    },
  });
}
