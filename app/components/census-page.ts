"use client";
import { useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Labels } from "./safe-label";
import type { CensusPage } from "@/lib/census";

export function useCensusPage(
  first: CensusPage | undefined,
  key: string,
  defaultFilters: boolean,
  block = first?.block,
  pageIndex = 0,
) {
  const router = useRouter();
  const labels = useContext(Labels);
  const searchLabels = new URLSearchParams(key).get("q") ? labels : null;
  const [fetched, setFetched] = useState<{
    key: string;
    pageIndex: number;
    block: number;
    searchLabels: typeof searchLabels;
    page?: CensusPage;
  }>();
  const matching =
    fetched?.key === key && fetched.block === block && fetched.searchLabels === searchLabels ? fetched : null;
  const current = matching?.pageIndex === pageIndex ? matching : null;
  const local = (defaultFilters && !pageIndex) || !block;
  useEffect(() => {
    if (local || block === undefined) return;
    const ctrl = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const r = await fetch("/api/positions?" + key + "&page=" + pageIndex, {
            cache: "no-store",
            signal: ctrl.signal,
          });
          if (!r.ok) throw Error();
          const page: CensusPage = await r.json();
          if (ctrl.signal.aborted) return;
          if (page.block !== block) {
            router.refresh();
            return;
          }
          setFetched({ key, pageIndex, block, searchLabels, page });
        } catch {
          if (!ctrl.signal.aborted) setFetched({ key, pageIndex, block, searchLabels });
        }
      },
      searchLabels ? 210 : 0,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [key, pageIndex, block, local, router, searchLabels]);
  const result = local ? first : current?.page;
  return {
    result,
    // The total is shared across pages of the same query. Never reuse their rows.
    count: result?.count ?? matching?.page?.count ?? (defaultFilters ? first?.count : undefined),
    pending: !local && !current,
    failed: !local && current && !current.page,
  };
}
