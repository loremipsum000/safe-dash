"use client";

import { snapshotMode } from "@/lib/runtime";
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Bookmark, Pencil, Tag, X, Wallet } from "lucide-react";
import { shortAddress } from "@/lib/domain";
import { saveLabel } from "../labels";
import type { LabelBook } from "@/lib/labels";

export const Labels = createContext<Record<string, string>>({});
export const PublishLabels = createContext<(next: LabelBook) => void>(() => {});
export const Groups = createContext<Record<string, string>>({});

export function LabelMark({ address, label }: { address: string; label: string }) {
  const hue = parseInt(address.slice(-6), 16) % 360;
  const number = label.match(/(\d+)$/)?.[1];
  const initial = Array.from(label)[0]?.toUpperCase();
  const mark = number ? number.replace(/^0+(?=\d)/, "").slice(-2) : initial;
  const monogram = number && mark.length === 1 && initial !== mark ? initial + mark : mark;
  return (
    <i
      className="label-mark"
      aria-hidden="true"
      data-pair={Array.from(monogram).length > 1}
      style={{ color: "hsl(" + hue + " 58% 76%)", backgroundColor: "hsl(" + hue + " 32% 21%)" }}
    >
      {monogram}
    </i>
  );
}

export function SafeLink({
  address,
  external = false,
  compact = false,
}: {
  address: string;
  external?: boolean;
  compact?: boolean;
}) {
  const label = useContext(Labels)[address];
  return (
    <Link
      className="safe-link"
      aria-label={compact && label ? shortAddress(address, 4) + " · " + label : undefined}
      href={"/safes/" + address}
      prefetch={false}
      title={external ? "External account · " + address : label ? label + " · " + address : address}
    >
      <span>{shortAddress(address, 4)}</span>
      {external && <Wallet className="muted" size={13} aria-label="External account" />}
      {label &&
        (compact ? (
          <LabelMark label={label} address={address} />
        ) : (
          <span className="label-tag">{label}</span>
        ))}
    </Link>
  );
}

export function TableAddress({ address, external = false }: { address: string; external?: boolean }) {
  if (external) return <SafeLink compact address={address} external />;
  return (
    <div className="bookmark-address">
      <LabelEditor bookmark address={address} />
      <SafeLink compact address={address} />
    </div>
  );
}

export function LabelEditor({ address, bookmark = false }: { address: string; bookmark?: boolean }) {
  const saved = useContext(Labels)[address] ?? "";
  const [open, setOpen] = useState(false);
  const title = saved ? "Edit label" : "Add label";
  return (
    <>
      <button
        type="button"
        className={bookmark ? "safe-bookmark" : "label-trigger" + (saved ? " labelled" : "")}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={
          bookmark ? title + " for " + shortAddress(address, 4) : saved ? "Edit label " + saved : title
        }
        title={bookmark ? title : undefined}
      >
        {bookmark ? (
          <Bookmark size={15} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
        ) : (
          <>
            <Tag size={13} />
            <span>{saved || title}</span>
            {saved && <Pencil size={12} />}
          </>
        )}
      </button>
      {open && <LabelDialog address={address} saved={saved} onClose={() => setOpen(false)} />}
    </>
  );
}

function LabelDialog({ address, saved, onClose }: { address: string; saved: string; onClose: () => void }) {
  const id = useId();
  const publish = useContext(PublishLabels);
  const groups = useContext(Groups);
  const [group, setGroup] = useState(groups[address] ?? "");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    modal.querySelector("input")?.focus({ preventScroll: true });
  }, []);
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(value: string) {
    setPending(true);
    try {
      const result = await saveLabel(address, value, group);
      if (typeof result === "string") setError(result);
      else {
        publish(result);
        dialog.current?.close();
      }
    } catch {
      setError("Couldn’t save changes. Try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <dialog className="label-dialog safe-label-dialog" ref={dialog} onClose={onClose} aria-labelledby={id}>
      <div className="panel-heading">
        <h2 id={id}>{saved ? "Edit Safe label" : "Label this Safe"}</h2>
        <button className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X size={16} />
        </button>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(draft);
        }}
      >
        <label>
          Label for {shortAddress(address, 4)}
          <input
            value={draft}
            maxLength={32}
            placeholder="e.g. Treasury"
            required
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
        <label>
          Group
          <input
            list={id + "-groups"}
            placeholder="Ungrouped"
            value={group}
            maxLength={32}
            onChange={(e) => setGroup(e.target.value)}
          />
          <datalist id={id + "-groups"}>
            {[...new Set(Object.values(groups))].map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </label>
        <p>{snapshotMode ? "Saved in this browser." : "Visible to everyone using this monitor."}</p>
        {error && <div role="alert">{error}</div>}
        <div className="edit-buttons">
          {saved && (
            <button
              className="text-button danger"
              type="button"
              disabled={pending}
              onClick={() => submit("")}
            >
              Remove label
            </button>
          )}
          <button className="button-primary" disabled={pending || !draft.trim()}>
            {pending ? "Saving…" : "Save label"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
