"use client";

import { snapshotMode } from "@/lib/runtime";
import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Bell, BellPlus, Pencil, Trash2, X } from "lucide-react";
import { alertRules, type AlertRule } from "@/lib/alert-rules";
import { integer, parseAddress } from "@/lib/domain";
import type { Address } from "@/lib/types";
import { ActionIcon } from "../components/action-icon";
import { SafeLink } from "../components/safe-label";
import { EmptyState } from "../components/ui";
import { removeWatch } from "./actions";
import { WatchForm } from "./watch-form";

// Only modal state changes. Keep the feed, filters, pagination and scroll position intact.
export function openWatch(target: Address | "list" | "new" | null) {
  const url = new URL(window.location.href);
  url.searchParams.delete("safe");
  url.searchParams.delete("watch");
  if (url.searchParams.get("tab") === "alerts") url.searchParams.delete("tab");
  if (target === "list" || target === "new") url.searchParams.set("watch", target === "list" ? "list" : "1");
  else if (target) url.searchParams.set("safe", target);
  window.history.replaceState(null, "", url);
}

export function AlertSettings({
  watchlist,
  addresses,
  registryBlock,
  statusLabel,
  message,
}: {
  watchlist: Map<Address, AlertRule[]>;
  addresses: Address[];
  registryBlock?: number;
  statusLabel: string;
  message: string | null;
}) {
  const params = useSearchParams();
  const selected = parseAddress(params.get("safe") || "");
  const creating = !selected && params.get("watch") === "1";
  const list = !selected && !creating;
  const open = !!selected || !!params.get("watch") || params.get("tab") === "alerts";
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (!open) {
      if (node.open) node.close();
      return;
    }
    if (!node.open) node.showModal();
    node.scrollTop = 0;
    node
      .querySelector<HTMLElement>(list ? "[data-add-watch]" : "#watch-safe")
      ?.focus({ preventScroll: true });
  }, [open, list, selected]);
  return (
    <>
      <div className="watch-controls">
        <button
          type="button"
          className="button-light"
          aria-haspopup="dialog"
          onClick={() => openWatch("list")}
        >
          <Bell size={14} /> Watchlist <span className="count">{integer(watchlist.size)}</span>
        </button>
        <button
          type="button"
          className="button-primary"
          aria-haspopup="dialog"
          onClick={() => openWatch("new")}
        >
          <BellPlus size={15} /> Watch Safe
        </button>
      </div>
      <dialog
        ref={dialog}
        className="watch-manager"
        data-list={list}
        aria-labelledby="watch-title"
        onClose={() => {
          if (open) openWatch(null);
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < box.left ||
            event.clientX > box.right ||
            event.clientY < box.top ||
            event.clientY > box.bottom
          )
            event.currentTarget.close();
        }}
      >
        {open && (
          <>
            <div className="watch-heading">
              {!list && (
                <button
                  className="icon-button"
                  aria-label="Back to watchlist"
                  onClick={() => openWatch("list")}
                >
                  <ArrowLeft size={16} />
                </button>
              )}
              <h2 id="watch-title">
                {list ? "Watchlist" : selected && watchlist.has(selected) ? "Edit watch" : "Watch a Safe"}
              </h2>
              {list && (
                <button data-add-watch className="button-primary" onClick={() => openWatch("new")}>
                  <BellPlus size={14} /> Watch Safe
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label="Close watchlist"
                onClick={() => dialog.current?.close()}
              >
                <X size={17} />
              </button>
            </div>
            {list ? (
              <WatchedSafes watchlist={watchlist} />
            ) : (
              <WatchForm
                key={selected ?? "new"}
                addresses={addresses}
                registryBlock={registryBlock}
                selected={selected}
                rules={(selected && watchlist.get(selected)) || ["liquidation"]}
              />
            )}
            <div className="watch-delivery" data-running={statusLabel === "Monitoring"}>
              {snapshotMode ? (
                <p>Saved in this browser. Telegram delivery is off for snapshots.</p>
              ) : (
                <>
                  <strong>Telegram · {statusLabel}</strong>
                  {message && <p>{message}</p>}
                </>
              )}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}

function WatchedSafes({ watchlist }: { watchlist: Map<Address, AlertRule[]> }) {
  return watchlist.size ? (
    <div className="table-scroll">
      <table className="data-table watchlist-table">
        <thead>
          <tr>
            <th scope="col">Safe</th>
            <th scope="col">Notify on</th>
            <th scope="col" className="numeric">
              Manage
            </th>
          </tr>
        </thead>
        <tbody>
          {[...watchlist].map(([address, rules]) => (
            <tr key={address}>
              <td>
                <SafeLink address={address} />
              </td>
              <td>
                <div className="watch-tags">
                  {rules.map((rule) => (
                    <span
                      key={rule}
                      className={
                        rule === "near" || rule === "below"
                          ? "risk-badge risk-" + rule
                          : "action-label kind-" + rule
                      }
                    >
                      {rule !== "near" && rule !== "below" && <ActionIcon kind={rule} />}
                      {alertRules[rule]}
                    </span>
                  ))}
                </div>
              </td>
              <td className="numeric">
                <div className="watch-actions">
                  <button
                    type="button"
                    onClick={() => openWatch(address)}
                    className="icon-button"
                    aria-label={"Edit alerts for " + address}
                  >
                    <Pencil size={14} aria-hidden="true" />
                  </button>
                  <form action={removeWatch}>
                    <input type="hidden" name="safe" value={address} />
                    <button
                      className="icon-button"
                      type="submit"
                      aria-label={"Remove " + address + " from watchlist"}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </form>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <EmptyState title="No Safes watched">Add a Safe and choose its alert events.</EmptyState>
  );
}
