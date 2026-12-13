"use client";

import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SearchMagnifyingGlassIcon } from "@loremipsum000/iconography/icons/SearchMagnifyingGlassIcon";
import { CloseMdIcon } from "@loremipsum000/iconography/icons/CloseMdIcon";
import { CaretDownIcon } from "@loremipsum000/iconography/icons/CaretDownIcon";
import { integer } from "@/lib/domain";
import { PageControls } from "./page-controls";

export function useTableFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const [pending, start] = useTransition();
  const change = useCallback(
    (fields: Record<string, string>) => {
      const next = new URLSearchParams(params.toString());
      next.delete("page");
      for (const [k, v] of Object.entries(fields))
        if (v) next.set(k, v);
        else next.delete(k);
      start(() => router.replace("/activity?" + next, { scroll: false }));
    },
    [params, router],
  );
  return { params, pending, change };
}

export function AnalyticsSelect({
  label,
  value,
  change,
  children,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="position-size" title={label}>
      <select aria-label={label} value={value} onChange={(event) => change(event.target.value)}>
        {children}
      </select>
      <CaretDownIcon size={14} aria-hidden="true" />
    </label>
  );
}

export function AnalyticsToolbar({
  title,
  label,
  count,
  size,
  page,
  onPage,
  children,
  searchable = true,
  loading = false,
}: {
  title: string;
  label: string;
  count: number;
  size: number;
  page: number;
  onPage: (page: number) => void;
  children: ReactNode;
  searchable?: boolean;
  loading?: boolean;
}) {
  const { params, change, pending } = useTableFilters();
  const query = searchable ? params.get("q") || "" : "";
  const [text, setText] = useState(query);
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const submitted = useRef<string | null>(null);
  const expanded = editing || !!text;
  const summary = title + " · " + integer(count);

  function closeSearch() {
    setText("");
    setEditing(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    // A previous search can finish after the next edit or Escape.
    if (submitted.current !== query) setText(query);
    submitted.current = null;
  }, [query]);
  useEffect(() => {
    if (text === query) return;
    const id = setTimeout(
      () => {
        submitted.current = text;
        change({ q: text });
      },
      text ? 260 : 0,
    );
    return () => clearTimeout(id);
  }, [text, query, change]);
  return (
    <div
      className="panel-heading analytics-toolbar"
      aria-busy={pending || loading || text !== query}
      onBlur={(e) => {
        // Keep the row stable when focus moves from the search field to another control.
        if (!e.currentTarget.contains(e.relatedTarget)) setEditing(false);
      }}
    >
      <h2 className="analytics-summary" aria-live="polite">
        {summary}
      </h2>
      {searchable && (
        <div
          className="analytics-search"
          data-expanded={expanded}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !expanded || e.nativeEvent.isComposing) return;
            e.preventDefault();
            closeSearch();
          }}
        >
          <button
            ref={trigger}
            type="button"
            className="icon-button search-trigger"
            aria-label={"Search " + label}
            title="Search by address or label"
            aria-expanded={expanded}
            tabIndex={expanded ? -1 : 0}
            onClick={() => {
              if (expanded) input.current?.focus();
              else setEditing(true);
            }}
          >
            <SearchMagnifyingGlassIcon size={16} aria-hidden="true" />
          </button>
          {expanded && (
            <>
              <input
                ref={input}
                autoFocus={editing}
                type="search"
                aria-label={"Search " + label}
                value={text}
                placeholder="Address or label"
                maxLength={80}
                onFocus={() => setEditing(true)}
                onChange={(e) => setText(e.target.value)}
              />
              <button
                type="button"
                className="icon-button search-clear"
                aria-label={text ? "Clear search" : "Close search"}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (!text) return closeSearch();
                  input.current?.focus();
                  setText("");
                }}
              >
                <CloseMdIcon size={14} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      )}
      <div className="analytics-filters">{children}</div>
      <PageControls
        label={label}
        title={summary}
        jump
        persistent
        size={size}
        count={count}
        page={page}
        change={onPage}
        disabled={loading}
      />
    </div>
  );
}
