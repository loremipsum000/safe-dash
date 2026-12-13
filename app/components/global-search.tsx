"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  ChartColumn,
  ChartPie,
  CornerDownLeft,
  Filter,
  History,
  Search,
  TrendingUp,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { shortAddress } from "@/lib/domain";
import type { LabelBook } from "@/lib/labels";
import { addressPattern, exactAccount, matchingLabels, type AccountMatch } from "@/lib/search";
import { LabelMark } from "./safe-label";

const categories = ["All", "Accounts", "Labels", "Pages", "Filters"] as const;
type Category = (typeof categories)[number];
type Result = {
  name: string;
  href: string;
  icon: LucideIcon;
  detail?: string;
  address?: string;
  terms?: string;
};
const pages: Result[] = [
  { name: "Positions", href: "/", icon: ChartColumn, terms: "home safes debt collateral" },
  { name: "Analytics", detail: "Accounts", href: "/activity", icon: ChartPie, terms: "volume overview" },
  {
    name: "Activity",
    detail: "Analytics",
    href: "/activity?view=transactions",
    icon: History,
    terms: "transactions events history",
  },
  {
    name: "Trends",
    detail: "Analytics",
    href: "/activity?view=balances",
    icon: TrendingUp,
    terms: "balance changes",
  },
  { name: "Notifications", href: "/notifications", icon: Bell, terms: "alerts watches" },
];
const filters: Result[] = [
  ["Borrowers", "filter=borrowers", "debt loans"],
  ["Supply only", "filter=suppliers", "suppliers deposits"],
  ["Exited", "filter=exited", "closed"],
  ["Idle", "filter=unused", "unused inactive"],
  ["Near or below threshold", "view=risk", "risk health liquidation"],
  ["Top 10 borrowers", "view=largest", "largest debt"],
  ["$1M+ positions", "min=1000000", "whales million"],
].map(([name, param, terms]) => ({ name, terms, href: "/?" + param, icon: Filter, detail: "Positions" }));
for (const [name, kind] of [
  ["Repayments", "repay"],
  ["Liquidations", "liquidation"],
  ["Borrows", "borrow"],
  ["Withdrawals", "withdraw"],
  ["Supplies", "supply"],
]) {
  filters.push({
    name,
    terms: kind,
    href: "/activity?view=transactions&kind=" + kind,
    icon: Filter,
    detail: "Activity",
  });
}

function useDirectory(query: string | null) {
  const [response, setResponse] = useState<{ query: string; rows: AccountMatch[]; error?: boolean }>();
  useEffect(() => {
    if (query === null) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const res = await fetch("/api/search?q=" + encodeURIComponent(query), {
            signal: controller.signal,
            credentials: "omit",
          });
          if (!res.ok) throw new Error();
          const rows: AccountMatch[] = await res.json();
          if (!controller.signal.aborted) setResponse({ query, rows });
        } catch {
          if (!controller.signal.aborted) setResponse({ query, rows: [], error: true });
        }
      },
      query ? 145 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  return query !== null && response?.query === query ? response : null;
}

export function GlobalSearch({ book }: { book: LabelBook }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [mac, setMac] = useState(true);
  // The native close event can arrive after a second Ctrl/⌘F. Clear the
  // current search at dismissal so a queued event cannot remove the next one.
  function dismiss() {
    dialog.current?.close();
    setOpen(false);
  }
  function show() {
    if (dialog.current?.open) {
      input.current?.select();
    } else if (!document.querySelector("dialog[open]")) {
      dialog.current?.showModal();
      setOpen(true);
    }
  }
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    function shortcut(e: globalThis.KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        if (!dialog.current?.open && document.querySelector("dialog[open]")) return;
        e.preventDefault();
        show();
      }
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  }, []);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  return (
    <>
      <button
        className="global-search"
        onClick={show}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+f Control+f"
        aria-label="Global search"
      >
        <Search size={15} />
        <span>Search accounts, labels…</span>
        <kbd>{mac ? "⌘ F" : "Ctrl F"}</kbd>
      </button>
      <dialog
        aria-label="Global search"
        className="search-dialog"
        ref={dialog}
        onCancel={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dismiss();
        }}
      >
        {open && <SearchContents book={book} input={input} close={dismiss} />}
      </dialog>
    </>
  );
}

function SearchContents({
  book,
  input,
  close,
}: {
  book: LabelBook;
  input: React.RefObject<HTMLInputElement | null>;
  close: () => void;
}) {
  const router = useRouter();
  const [category, setCategory] = useState<Category>("All");
  const [value, setValue] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const q = value.trim().toLowerCase();
  const includes = (name: Category) => category === "All" || category === name;
  const exact = exactAccount(q);
  const lookup = includes("Accounts") && !exact && addressPattern(q) !== null ? q : null;
  const response = useDirectory(lookup);
  const pending = lookup !== null && !response;
  const sections: { title: string; items: Result[] }[] = [];
  function add(title: string, items: Result[]) {
    if (items.length) sections.push({ title, items });
  }
  function link(address: string, detail?: string) {
    const label = book.labels[address];
    return {
      name: label || address,
      address,
      href: "/safes/" + address,
      icon: Wallet,
      detail: label ? book.groups[address] : detail,
    };
  }
  const labeled = matchingLabels(book, value);
  if (includes("Labels") || (category === "Accounts" && q)) {
    add(
      "Labels",
      labeled.slice(0, q ? undefined : category === "All" ? 3 : 12).map((a) => link(a)),
    );
  }
  const matches = (r: Result) =>
    q.split(/\s+/).every((t) => [r.name, r.terms, r.detail].join(" ").toLowerCase().includes(t));
  if (includes("Pages")) add("Pages", pages.filter(matches));
  const accounts = exact
    ? [link(exact, "Account")]
    : (response?.rows ?? []).map((row) => link(row.address, row.verified ? "Safe" : "Wallet"));
  if (includes("Accounts"))
    add(
      q ? "Accounts" : "Top accounts",
      accounts.filter((r) => !sections.some((s) => s.items.some((item) => item.href === r.href))),
    );
  if (includes("Filters")) add("Filters", filters.filter(matches));
  const results = sections.flatMap((s) => s.items);
  const indices = new Map(results.map((item, i) => [item, i]));
  // Incoming account matches can insert rows above the highlighted result.
  const selected = results.length
    ? Math.max(
        0,
        results.findIndex((item) => item.href === active),
      )
    : -1;
  function reset() {
    setActive(null);
    list.current?.scrollTo(0, 0);
    input.current?.focus();
  }
  function visit(item: Result) {
    close();
    router.push(item.href);
  }
  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !results.length) return;
    if (e.key === "Enter") {
      e.preventDefault();
      visit(results[selected]);
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (selected + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
      setActive(results[next].href);
      document.getElementById("match-" + next)?.scrollIntoView({ block: "nearest" });
    }
  }
  const groups = [...new Set(Object.values(book.groups))].filter(Boolean);
  return (
    <div className="search-inner">
      <div className="search-input">
        <Search size={20} />
        <input
          ref={input}
          role="combobox"
          aria-label="Search dashboard"
          aria-controls="search-results"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={selected >= 0 ? "match-" + selected : undefined}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            reset();
          }}
          onKeyDown={keys}
          placeholder="Search addresses, labels, pages…"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={100}
        />
        {value && (
          <button
            className="icon-button"
            aria-label="Clear search"
            onClick={() => {
              setValue("");
              reset();
            }}
          >
            <X size={15} />
          </button>
        )}
        <button className="search-esc" aria-label="Close search" onClick={close}>
          Esc
        </button>
      </div>
      <div className="search-categories" role="group" aria-label="Search in">
        {categories.map((c) => (
          <button
            key={c}
            aria-pressed={category === c}
            onClick={() => {
              setCategory(c);
              reset();
            }}
          >
            {c}
          </button>
        ))}
      </div>
      {category === "Labels" && groups.length > 0 && (
        <div className="search-tags">
          {groups.map((group) => (
            <button
              key={group}
              aria-pressed={value === "#" + group}
              onClick={() => {
                setValue(value === "#" + group ? "" : "#" + group);
                reset();
              }}
            >
              #{group}
            </button>
          ))}
        </div>
      )}
      <div id="search-results" role="listbox" aria-label="Search results" aria-busy={pending} ref={list}>
        {sections.map((section) => (
          <div key={section.title} role="group" aria-label={section.title}>
            <h3>{section.title}</h3>
            {section.items.map((item) => {
              const i = indices.get(item)!;
              const label = item.address && book.labels[item.address];
              return (
                <div
                  key={item.href}
                  role="option"
                  aria-selected={selected === i}
                  id={"match-" + i}
                  className="search-option"
                  onMouseMove={() => setActive(item.href)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => visit(item)}
                >
                  {label && item.address ? (
                    <LabelMark label={label} address={item.address} />
                  ) : (
                    <item.icon size={16} />
                  )}
                  <span className="search-name">
                    {!label && item.address ? (
                      <>
                        <span className="search-full">{item.address}</span>
                        <span className="search-small">{shortAddress(item.address)}</span>
                      </>
                    ) : (
                      item.name
                    )}
                  </span>
                  {label && item.address && (
                    <span className="search-address">{shortAddress(item.address, 4)}</span>
                  )}
                  {item.detail && (
                    <span className="search-detail">
                      {label ? "#" : ""}
                      {item.detail}
                    </span>
                  )}
                  <CornerDownLeft size={14} className="search-return" />
                </div>
              );
            })}
          </div>
        ))}
        {!results.length && (
          <p role="status">
            {pending
              ? "Searching accounts…"
              : response?.error
                ? "Account search unavailable"
                : category === "Labels" && !Object.keys(book.labels).length
                  ? "No saved labels"
                  : "No matches"}
          </p>
        )}
      </div>
      <footer>
        <kbd>
          <ArrowUp size={12} />
        </kbd>
        <kbd>
          <ArrowDown size={12} />
        </kbd>{" "}
        Navigate{" "}
        <kbd>
          <CornerDownLeft size={12} />
        </kbd>{" "}
        Open
      </footer>
    </div>
  );
}
