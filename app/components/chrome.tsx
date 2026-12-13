"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, Menu, PanelLeft, X } from "lucide-react";
import { ChartBarVertical01Icon } from "@loremipsum000/iconography/icons/ChartBarVertical01Icon";
import { ArrowUpRightMdIcon } from "@loremipsum000/iconography/icons/ArrowUpRightMdIcon";
import { BellIcon } from "@loremipsum000/iconography/icons/BellIcon";
import { ChartPieIcon } from "@loremipsum000/iconography/icons/ChartPieIcon";
import { CodeIcon } from "@loremipsum000/iconography/icons/CodeIcon";
import { BlockHeight } from "./block-height";
import { GlobalSearch } from "./global-search";
import { LabelNav } from "./label-nav";
import type { LabelBook } from "@/lib/labels";
import { Groups, Labels, PublishLabels } from "./safe-label";

import { EXPLORER } from "@/lib/domain";

const SPOKE_LINK = EXPLORER + "/address/0xdffcc3536d932eb51df51a7f5fa407c4270d5308";

const primary = [
  { href: "/", name: "Positions", icon: ChartBarVertical01Icon },
  { href: "/activity", name: "Analytics", icon: ChartPieIcon },
  { href: "/notifications", name: "Notifications", icon: BellIcon },
];

export function Chrome({
  block,
  labels: initialLabels,
  preference,
  children,
}: {
  block: number;
  labels: LabelBook;
  preference: "rail" | "open" | "auto";
  children: ReactNode;
}) {
  const path = usePathname();
  const [book, setLabels] = useState(initialLabels);
  const { labels } = book;
  useEffect(() => setLabels(initialLabels), [initialLabels]);
  const [layout, setLayout] = useState(preference);
  const [preview, setPreview] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const safe = path.startsWith("/safes/");
  const active = primary.find((p) => p.href === path) ?? primary[0];
  const rail = layout === "rail" || (layout === "auto" && narrow);
  useEffect(() => {
    const query = matchMedia("(max-width: 1150px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => {
      clearTimeout(timer.current);
      query.removeEventListener("change", update);
    };
  }, []);
  useEffect(() => {
    if (mobile) drawer.current?.showModal();
  }, [mobile]);
  const dismiss = () => {
    clearTimeout(timer.current);
    setPreview(false);
    drawer.current?.close();
  };
  function toggle() {
    const next = rail ? "open" : "rail";
    dismiss();
    setLayout(next);
    document.cookie = "monitor-sidebar=" + next + ";path=/;max-age=31536000;SameSite=Lax";
  }
  function menu(isMobile = false) {
    return (
      <>
        <div className="brand-row">
          <Link className="brand" href="/" onClick={dismiss} aria-label="Borrow Monitor home">
            <img src="/brand/etherfi-icon.svg" width="28" height="28" alt="" />
            <span>Borrow Monitor</span>
          </Link>
          {isMobile && (
            <button onClick={dismiss} aria-label="Close menu" className="icon-button">
              <X size={17} />
            </button>
          )}
        </div>
        <nav aria-label="Main navigation">
          {primary.map(({ href, name, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={dismiss}
              aria-label={name}
              aria-current={active.href === href ? "page" : undefined}
            >
              <Icon size={17} />
              <span>{name}</span>
            </Link>
          ))}
          <LabelNav book={book} compact={!isMobile && rail && !preview} dismiss={dismiss} />
        </nav>
        <div className="nav-base">
          <a href={SPOKE_LINK} aria-label="Spoke contract" target="_blank" rel="noreferrer">
            <CodeIcon size={17} />
            <span>Spoke contract</span>
            <ArrowUpRightMdIcon size={16} />
          </a>
        </div>
      </>
    );
  }
  return (
    <PublishLabels.Provider value={setLabels}>
      <Groups.Provider value={book.groups}>
        <Labels.Provider value={labels}>
          <div className="workspace" data-layout={layout}>
            <aside
              className="sidebar"
              data-preview={preview}
              onPointerEnter={(event) => {
                if (rail && event.pointerType === "mouse")
                  timer.current = setTimeout(() => setPreview(true), 130);
              }}
              onPointerLeave={(e) => {
                if (e.currentTarget.querySelector("dialog[open]")) return;
                clearTimeout(timer.current);
                setPreview(false);
              }}
              onFocus={(e) => {
                if (rail && e.target.matches(":focus-visible")) setPreview(true);
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setPreview(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") dismiss();
              }}
            >
              {menu()}
            </aside>
            {mobile && (
              <dialog
                ref={drawer}
                className="nav-drawer"
                aria-label="Navigation"
                onClose={() => setMobile(false)}
                onClick={(e) => {
                  if (e.target === drawer.current && e.clientX > e.currentTarget.offsetWidth) dismiss();
                }}
              >
                {menu(true)}
              </dialog>
            )}
            <div className="workspace-body">
              <header className="topbar">
                <button
                  className="icon-button open-mobile"
                  onClick={() => setMobile(true)}
                  aria-label="Open menu"
                >
                  <Menu size={18} />
                </button>
                <button
                  className="icon-button toggle-sidebar"
                  onClick={toggle}
                  aria-label="Toggle sidebar"
                  aria-expanded={!rail}
                >
                  <PanelLeft size={17} />
                </button>
                <GlobalSearch book={book} />
                {safe && (
                  <>
                    <span className="separator" />
                    <nav className="crumbs" aria-label="Breadcrumb">
                      <Link href="/">Positions</Link>
                      <ChevronRight size={13} />
                      <span aria-current="page">
                        {labels[path.slice(7).toLowerCase()] || "Account details"}
                      </span>
                    </nav>
                  </>
                )}
                <BlockHeight block={block} />
              </header>
              {children}
            </div>
          </div>
        </Labels.Provider>
      </Groups.Provider>
    </PublishLabels.Provider>
  );
}
