"use client";
import { useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Labels } from "./safe-label";
import type { CensusPage } from "@/lib/census";

export function useCensusPage(
  first: CensusPage | undefined,
  key: string,
  defaultPage: boolean,
  block = first?.block,
) {
  const router = useRouter();
  const labels = useContext(Labels);
  const searchLabels = new URLSearchParams(key).get("q") ? labels : null;
  const [fetched, setFetched] = useState<{
    key: string;
    block: number;
    searchLabels: typeof searchLabels;
    page?: CensusPage;
  }>();
  const current =
    fetched?.key === key && fetched.block === block && fetched.searchLabels === searchLabels ? fetched : null;
  const local = defaultPage || !block;
  useEffect(() => {
    if (local || block === undefined) return;
    const ctrl = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const r = await fetch("/api/positions?" + key, { cache: "no-store", signal: ctrl.signal });
          if (!r.ok) throw Error();
          const page: CensusPage = await r.json();
          if (ctrl.signal.aborted) return;
          if (page.block !== block) {
            router.refresh();
            return;
          }
          setFetched({ key, block, searchLabels, page });
        } catch {
          if (!ctrl.signal.aborted) setFetched({ key, block, searchLabels });
        }
      },
      searchLabels ? 210 : 0,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [key, block, local, router, searchLabels]);
  return {
    result: local ? first : current ? current.page : (fetched?.page ?? first),
    pending: !local && !current,
    failed: !local && current && !current.page,
  };
}
