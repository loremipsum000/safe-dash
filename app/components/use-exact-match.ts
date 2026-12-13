import { useState, useEffect } from "react";
import type { Address, Position } from "@/lib/types";

export function useExactMatch(address: Address | null, portfolioTime: number) {
  type Match = { verified: boolean; position: Position; timestamp: number };
  const [lookup, setLookup] = useState<{ address: Address; result: Match | null | "error" }>();
  useEffect(() => {
    if (!address) {
      setLookup(undefined);
      return;
    }
    const request = new AbortController();
    async function read() {
      if (!address) return;
      try {
        const r = await fetch("/api/safes/" + address + "?summary=1", {
          cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(24000)]),
        });
        if (!r.ok) throw new Error();
        const result: Match | null = await r.json();
        if (result && result.position.address !== address) throw new Error();
        if (!request.signal.aborted) setLookup({ address, result });
      } catch {
        if (!request.signal.aborted) setLookup({ address, result: "error" });
      }
    }
    void read();
    return () => request.abort();
  }, [address, portfolioTime]);
  return lookup?.address === address ? lookup?.result : undefined;
}
