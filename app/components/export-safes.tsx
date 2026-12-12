"use client";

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
  const hint = "Export matching Safes · CSV";
  return (
    <a
      className="export-safes"
      download
      aria-label={hint}
      data-hint={hint}
      aria-disabled={disabled}
      onClick={(event) => {
        // Prevent keyboard activation while the next table is replacing the visible results.
        if (
          event.currentTarget.matches(
            ".market-tabs[aria-busy=true] *, .market-tabs:has(+ .analytics-panel[aria-busy=true], + .analytics-panel .analytics-toolbar[aria-busy=true], + .analytics-panel .event-sizes[aria-busy=true]) *",
          )
        )
          event.preventDefault();
      }}
      href={disabled ? undefined : "/api/export?" + query}
    >
      <DownloadIcon size={16} aria-hidden="true" />
      <span>Export</span>
    </a>
  );
}
