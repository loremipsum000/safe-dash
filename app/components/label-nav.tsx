"use client";

import { useContext, useEffect, useRef, useState, useId } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bookmark, Pin, X } from "lucide-react";
import { FoldersIcon } from "@loremipsum000/iconography/icons/FoldersIcon";
import { CaretRightIcon } from "@loremipsum000/iconography/icons/CaretRightIcon";
import { shortAddress } from "@/lib/domain";
import type { LabelBook } from "@/lib/labels";
import { LabelMark, PublishLabels } from "./safe-label";
import { setPin, setLabelGroup } from "../labels";

export function LabelNav({
  book,
  dismiss,
  compact,
}: {
  book: LabelBook;
  dismiss: () => void;
  compact: boolean;
}) {
  const { labels, pins, groups } = book;
  const path = usePathname();
  const publish = useContext(PublishLabels);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const entries = Object.keys(labels);
  const names = [...new Set(Object.values(groups))].sort();
  const buckets = [...names, ""]
    .map((group) => ({ group, items: entries.filter((a) => (groups[a] ?? "") === group) }))
    .filter((b) => b.items.length);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("monitor-label-folds") ?? "[]");
      if (Array.isArray(saved)) setCollapsed(saved.filter((key) => typeof key === "string"));
    } catch {
      // Keep groups expanded if storage is blocked or unreadable.
    }
    setReady(true);
  }, []);
  function toggle(key: string) {
    const next = collapsed.includes(key) ? collapsed.filter((k) => k !== key) : [...collapsed, key];
    setCollapsed(next);
    try {
      localStorage.setItem("monitor-label-folds", JSON.stringify(next));
    } catch {
      // In-memory folding still works without browser storage.
    }
  }
  const open = !collapsed.includes("all");
  if (!entries.length) return null;
  async function save(change: Promise<LabelBook | string>) {
    setError("");
    setPending(true);
    try {
      const result = await change;
      if (typeof result === "string") setError(result);
      else {
        publish(result);
        dialog.current?.close();
      }
    } catch {
      setError("Could not save changes. Please try again.");
    } finally {
      setPending(false);
    }
  }
  function item(address: string, shortcut = false) {
    const pinned = pins.includes(address);
    const label = labels[address];
    const href = "/safes/" + address;
    return (
      <div key={address} className="label-item" data-pin={pinned}>
        <Link
          href={href}
          prefetch={false}
          aria-current={path === href ? "page" : undefined}
          aria-label={label}
          title={[groups[address], label, shortAddress(address, 4)].filter(Boolean).join(" · ")}
          onClick={dismiss}
        >
          <LabelMark address={address} label={label} />
          <span>{label}</span>
        </Link>
        {!shortcut && (
          <button
            type="button"
            className="pin-label"
            disabled={pending}
            title={pinned ? "Unpin" : "Pin to top"}
            aria-label={(pinned ? "Unpin " : "Pin ") + label}
            aria-pressed={pinned}
            onClick={() => void save(setPin(address, !pinned))}
          >
            <Pin size={13} fill={pinned ? "currentColor" : "none"} />
          </button>
        )}
      </div>
    );
  }
  function caret(expanded: boolean) {
    return <CaretRightIcon size={13} className={expanded ? "caret-open" : ""} aria-hidden="true" />;
  }
  const pinned = pins.filter((a) => !!labels[a]);
  return (
    <section className="label-nav" aria-label="Labels">
      <div className="label-nav-title">
        <button aria-expanded={open} onClick={() => toggle("all")}>
          <Bookmark size={17} /> Labels <small>{entries.length}</small>
          {caret(open)}
        </button>
        <button
          aria-label="Group labels"
          title="Group labels"
          onClick={() => {
            setName("");
            setError("");
            setSelected([]);
            dialog.current?.showModal();
          }}
        >
          <FoldersIcon size={17} theme="dark" />
        </button>
      </div>
      {ready && compact ? (
        <div className="label-shortcuts">{pinned.slice(0, 5).map((a) => item(a, true))}</div>
      ) : (
        <div className="label-rows">
          {!open ? (
            pinned.slice(0, 5).map((a) => item(a))
          ) : (
            <>
              {pinned.length > 0 && (
                <div className="label-section pinned-group">
                  <button
                    className="label-group"
                    aria-expanded={!collapsed.includes("pins")}
                    onClick={() => toggle("pins")}
                  >
                    <Pin size={13} fill="currentColor" /> Pinned <small>{pinned.length}</small>
                    {caret(!collapsed.includes("pins"))}
                  </button>
                  {!collapsed.includes("pins") && pinned.map((a) => item(a))}
                </div>
              )}
              {buckets.map(({ group, items }) => {
                const list = items.filter((a) => !pinned.includes(a));
                if (!list.length) return null;
                const key = "group-" + group;
                const heading = Boolean(group);
                const show = !heading || !collapsed.includes(key);
                return (
                  <div key={key} className="label-section">
                    {heading && (
                      <button className="label-group" aria-expanded={show} onClick={() => toggle(key)}>
                        {caret(show)}
                        <span>{group}</span>
                        <small>{list.length}</small>
                      </button>
                    )}
                    {show && list.map((a) => item(a))}
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}
      {error && !dialog.current?.open && <p role="alert">{error}</p>}
      <dialog
        ref={dialog}
        className="label-dialog group-dialog"
        aria-label="Group labels"
        onClose={() => setError("")}
      >
        <div className="panel-heading">
          <h2>Group labels</h2>
          <button className="icon-button" aria-label="Close" onClick={() => dialog.current?.close()}>
            <X size={15} />
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(setLabelGroup(selected, name));
          }}
        >
          <label>
            Group name
            <input
              list={id}
              placeholder="New or existing group"
              maxLength={32}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <datalist id={id}>
            {names.map((n) => (
              <option key={n} value={n} />
            ))}
          </datalist>
          <div className="group-options">
            {entries.map((a) => (
              <label key={a}>
                <input
                  type="checkbox"
                  checked={selected.includes(a)}
                  onChange={(e) =>
                    setSelected(e.target.checked ? [...selected, a] : selected.filter((s) => s !== a))
                  }
                />
                <LabelMark label={labels[a]} address={a} />
                <span>{labels[a]}</span>
                <small>{groups[a] || shortAddress(a, 4)}</small>
              </label>
            ))}
          </div>
          {error && <div role="alert">{error}</div>}
          <div className="edit-buttons">
            <p>{selected.length} selected</p>
            <button className="button-primary" disabled={pending || !selected.length}>
              {name.trim() ? "Save group" : "Move to ungrouped"}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
