"use client";

import { useEffect, useRef, useState } from "react";
import { snapshotMode } from "@/lib/runtime";
import { downloadParts } from "@/lib/download";
import { useSearchParams } from "next/navigation";
import { DownloadIcon } from "@loremipsum000/iconography/icons/DownloadIcon";

export function ExportSafes({
  table,
  filters,
  disabled = false,
}: {
  table: "positions" | "accounts" | "transactions" | "balances" | "notifications";
  filters?: string;
  disabled?: boolean;
}) {
  const params = useSearchParams();
  const query = new URLSearchParams(filters ?? params.toString());
  query.delete("page");
  query.set("table", table);
  query.delete("part");
  const path = "/api/export?" + query;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  useEffect(() => {
    if (!message || busy) return;
    const timeout = setTimeout(() => setMessage(""), 5000);
    return () => clearTimeout(timeout);
  }, [message, busy]);
  const hint = message || "Export matching Safes · CSV";
  return (
    <a
      className="export-safes"
      download
      aria-label={hint}
      data-hint={hint}
      aria-disabled={disabled || busy}
      aria-busy={busy}
      aria-live="polite"
      tabIndex={0}
      data-feedback={!!message}
      onClick={async (event) => {
        // Prevent keyboard activation while the next table is replacing the visible results.
        if (
          disabled ||
          task.current ||
          event.currentTarget.matches(
            ".market-tabs[aria-busy=true] *, .market-tabs:has(+ .analytics-panel[aria-busy=true], + .analytics-panel .analytics-toolbar[aria-busy=true], + .analytics-panel .event-sizes[aria-busy=true]) *",
          )
        ) {
          event.preventDefault();
          return;
        }
        if (!snapshotMode) return;
        event.preventDefault();
        const controller = new AbortController();
        task.current = controller;
        setBusy(true);
        setMessage("Preparing CSV…");
        try {
          await downloadParts(path, controller.signal, setMessage);
          setMessage("");
        } catch (error) {
          if (!controller.signal.aborted)
            setMessage(error instanceof Error ? error.message : "Export failed.");
        } finally {
          task.current = null;
          setBusy(false);
        }
      }}
      href={disabled ? undefined : path}
    >
      <DownloadIcon size={16} aria-hidden="true" />
      <span>Export</span>
    </a>
  );
}
