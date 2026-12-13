// Process-local budgets also work without a hosted rate-limit service.
// Only use the hosting platform's client IP when running on Vercel.
export function rateLimit(capacity: number, windowMs = 60_000) {
  const clients = new Map<string, { tokens: number; at: number }>();
  const interval = windowMs / capacity;
  return (request: Request, now = Date.now()) => {
    const key =
      process.env.VERCEL === "1"
        ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() || "shared"
        : "shared";
    const previous = clients.get(key);
    const available = previous
      ? Math.min(capacity, previous.tokens + Math.max(0, now - previous.at) / interval)
      : capacity;
    if (available < 1) {
      return Response.json(
        { error: "Too many requests. Please retry shortly." },
        {
          status: 429,
          headers: {
            "Retry-After": String(Math.ceil(((1 - available) * interval) / 1000)),
            "Cache-Control": "no-store",
          },
        },
      );
    }
    clients.delete(key);
    if (clients.size >= 4096) clients.delete(clients.keys().next().value!);
    clients.set(key, { tokens: available - 1, at: now });
  };
}

// A single in-flight read per key. Never retain failed reads or evict an active job.
export function sharedLookups<T>(ttl: number, capacity: number, concurrency: number) {
  const pending = new Map<string, Promise<T>>();
  const recent = new Map<string, { value: T; expires: number }>();
  return (key: string, load: () => Promise<T>) => {
    const hit = recent.get(key);
    if (hit && hit.expires > Date.now()) return Promise.resolve(hit.value);
    const running = pending.get(key);
    if (running) return running;
    if (pending.size >= concurrency) return null;
    const job = Promise.resolve()
      .then(load)
      .then((value) => {
        recent.delete(key);
        if (recent.size >= capacity) recent.delete(recent.keys().next().value!);
        recent.set(key, { value, expires: Date.now() + ttl });
        return value;
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  };
}
