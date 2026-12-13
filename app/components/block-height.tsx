"use client";

import { snapshotMode } from "@/lib/runtime";
import { usePathname, useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { useState, useEffect } from "react";
import { integer, snapshotLabel } from "@/lib/domain";

export function HeaderStatus({ children }: { children: React.ReactNode }) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => setNode(document.getElementById("view-status")), []);
  return node ? createPortal(children, node) : null;
}
type Status = { started?: number; block?: number; delayed?: boolean; running?: boolean };
export function RefreshRing({ block, timestamp }: { block: number; timestamp: number }) {
  const [now, setNow] = useState(0);
  const [status, setStatus] = useState<Status>({});
  const router = useRouter();
  useEffect(() => {
    if (snapshotMode) return;
    const update = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const check = (e: Event) => {
      const data = (e as CustomEvent).detail;
      const current = data.census;
      if (!current) return;
      setStatus(current);
      if (current.block > block) router.refresh();
    };
    window.addEventListener("positions-update", check);
    const timer = setInterval(update, 1000);
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("positions-update", check);
      document.removeEventListener("visibilitychange", update);
    };
  }, [block, router]);
  if (snapshotMode) return null;
  const elapsed = Math.max(0, Math.min(300, Math.floor((now - (status.started ?? timestamp * 1000)) / 1000)));
  const left = 300 - elapsed;
  const timing =
    (status.delayed ? "Update delayed · " : "") +
    (status.running
      ? "Updating positions…"
      : left
        ? "Next check in " + Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
        : "Checking for updates…");
  const stamp = now ? snapshotLabel(timestamp, now / 1000).local : "";
  const caption = "Finalized · " + stamp;
  return (
    <HeaderStatus>
      <span
        className="refresh-ring"
        role="img"
        tabIndex={0}
        aria-label={caption + " · " + timing}
        data-state={status.delayed ? "delayed" : status.running ? "running" : "waiting"}
      >
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" strokeWidth="2.5" aria-hidden="true">
          <circle cx="10" cy="10" r="7.5" stroke="#35363c" />
          <circle
            className="sweep"
            cx="10"
            cy="10"
            r="7.5"
            stroke="currentColor"
            pathLength="300"
            strokeDasharray={elapsed + " 300"}
            strokeLinecap="round"
          />
        </svg>
        <span className="ring-tip">
          <b>{timing}</b>
          {caption}
          <br />
          Optimism block {integer(block)}
        </span>
      </span>
    </HeaderStatus>
  );
}

export function BlockHeight({ block }: { block: number }) {
  const path = usePathname();
  const portfolioPage = path === "/";
  const [height, setHeight] = useState<number | null>();
  useEffect(() => {
    if (snapshotMode) return;
    let timer: ReturnType<typeof setTimeout>;
    let misses = 0;
    let started = false;
    let controller: AbortController | undefined;
    async function refresh() {
      clearTimeout(timer);
      controller?.abort();
      if (document.hidden) return;
      const request = new AbortController();
      controller = request;
      if (!started) {
        void fetch("/api/block", {
          method: "POST",
          headers: { "X-Dashboard": "start" },
          signal: request.signal,
        })
          .then((response) => {
            started = response.ok || response.status === 403;
          })
          .catch(() => {
            /* Retry on the next poll. */
          });
      }
      let next: number | null = null;
      try {
        const response = await fetch(
          portfolioPage
            ? "/api/block?positions=1"
            : path === "/activity"
              ? "/api/block?analytics=1"
              : "/api/block",
          {
            cache: "no-store",
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(8500)]),
          },
        );
        const result = await response.json();
        if (request.signal.aborted) return;
        if (response.ok && Number.isSafeInteger(result.block) && result.block >= block) next = result.block;
        if (result.analytics)
          window.dispatchEvent(new CustomEvent("analytics-update", { detail: result.analytics }));
        if (portfolioPage) window.dispatchEvent(new CustomEvent("positions-update", { detail: result }));
      } catch {
        /* Show the known snapshot until RPC service recovers. */
      }
      if (request.signal.aborted) return;
      misses = next ? 0 : misses + 1;
      if (next || misses > 1) setHeight(next);
      timer = setTimeout(refresh, misses < 2 ? 6000 : 30000);
    }
    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller?.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [block, portfolioPage, path]);
  return (
    <div className="snapshot-stamp">
      <div id="view-status" className="view-status" />
      <img src="/tokens/op.svg" width="16" height="16" alt="Optimism" />
      <span title={height ? "Live OP Mainnet height" : undefined}>
        {snapshotMode
          ? "Market snapshot"
          : height
            ? "Network block " + integer(height)
            : height === undefined
              ? "Optimism"
              : "Network unavailable"}
      </span>
      {height && <i aria-label="Live network height" />}
    </div>
  );
}
