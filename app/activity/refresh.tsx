"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export function AnalyticsRefresh({
  market,
  trends,
  factory,
}: {
  market: number;
  trends?: number;
  factory?: number;
}) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    function check(event: Event) {
      const data = (event as CustomEvent).detail;
      setFailed(data.failed);
      if (
        data.market > market ||
        (factory !== undefined && data.factory > factory) ||
        (trends !== undefined && data.trends > trends)
      )
        router.refresh();
    }
    window.addEventListener("analytics-update", check);
    return () => window.removeEventListener("analytics-update", check);
  }, [market, trends, factory, router]);
  return failed ? (
    <span className="snapshot-delayed" role="status" title="Last update failed. Retrying automatically.">
      Update delayed
    </span>
  ) : null;
}
