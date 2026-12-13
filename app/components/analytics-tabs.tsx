"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  useOptimistic,
  useTransition,
  type ReactNode,
} from "react";
import { CaretLeftIcon } from "@loremipsum000/iconography/icons/CaretLeftIcon";
import { CaretRightIcon } from "@loremipsum000/iconography/icons/CaretRightIcon";
import { interpolate, tabOutline, tabShape, type Edges } from "@/lib/tab-geometry";
import { AnalyticsTableSkeleton } from "./analytics-skeleton";

const tabs = [
  ["accounts", "Accounts"],
  ["transactions", "Activity"],
  ["balances", "Trends"],
] as const;
export type AnalyticsView = (typeof tabs)[number][0];
const { stroke, radius, height, travel, scroll } = tabShape;

export function AnalyticsTabs({
  current,
  range,
  kind,
  hasAccounts = true,
  loading = false,
  children,
}: {
  current: AnalyticsView;
  range: string;
  kind: string;
  hasAccounts?: boolean;
  loading?: boolean;
  children?: ReactNode;
}) {
  const items = tabs.filter(([id]) => hasAccounts || id !== "accounts");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [selected, select] = useOptimistic(current);
  const root = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const outline = useRef<SVGPathElement>(null);
  const box = useRef<Edges | null>(null);
  const [overflow, setOverflow] = useState({ before: false, after: false });
  const scrolling = useRef(0);

  const stopScroll = useCallback(() => {
    cancelAnimationFrame(scrolling.current);
  }, []);
  const pan = useCallback(
    (destination: number) => {
      const row = strip.current!;
      const to = Math.max(0, Math.min(destination, row.scrollWidth - row.clientWidth));
      const from = row.scrollLeft;
      const time = performance.now();
      stopScroll();
      if (matchMedia("(prefers-reduced-motion: reduce)").matches || Math.abs(to - from) < 1) {
        row.scrollLeft = to;
        return;
      }
      function step(now: number) {
        row.scrollLeft = interpolate(from, to, now - time, scroll);
        if (now - time < scroll) scrolling.current = requestAnimationFrame(step);
      }
      scrolling.current = requestAnimationFrame(step);
    },
    [stopScroll],
  );

  useLayoutEffect(() => {
    const frame = root.current!,
      row = strip.current!,
      path = outline.current!;
    const links = Array.from(row.querySelectorAll("a"));
    const target = row.querySelector<HTMLAnchorElement>("[aria-current]")!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let animation = 0;
    let width = 0;
    const measure = () => {
      const rect = target.getBoundingClientRect();
      const left = rect.left - frame.getBoundingClientRect().left + row.scrollLeft;
      return { left: left + stroke / 2, right: left + rect.width - stroke / 2 };
    };
    function paint() {
      const { left, right } = box.current!;
      path.setAttribute(
        "d",
        tabOutline(width, { left: left - row.scrollLeft, right: right - row.scrollLeft }),
      );
      for (const link of links) {
        const d = Math.max(0, left - link.offsetLeft, link.offsetLeft - right);
        link.style.setProperty("--divider", String(Math.min(1, d / radius)));
      }
    }
    function onScroll() {
      const before = row.scrollLeft > 1;
      const after = row.scrollWidth - row.clientWidth - row.scrollLeft > 1;
      setOverflow((prev) => (prev.before === before && prev.after === after ? prev : { before, after }));
      paint();
    }
    function reveal(next: Edges) {
      const edge = row.scrollLeft + row.clientWidth;
      if (next.left < row.scrollLeft + height) pan(next.left - height);
      else if (next.right > edge - height) pan(next.right + height - row.clientWidth);
    }
    width = frame.getBoundingClientRect().width;
    const from = box.current,
      to = measure(),
      time = performance.now();
    let targetBox = to;
    function step(now: number) {
      const dt = now - time;
      box.current =
        from && !reduce.matches && dt < travel
          ? {
              left: interpolate(from.left, to.left, dt, travel),
              right: interpolate(from.right, to.right, dt, travel),
            }
          : to;
      paint();
      if (box.current !== to) animation = requestAnimationFrame(step);
    }
    step(time);
    reveal(to);
    onScroll();
    const observer = new ResizeObserver(() => {
      const nextWidth = frame.getBoundingClientRect().width;
      const next = measure();
      // Ignore the initial observer delivery during a selection animation.
      if (nextWidth === width && next.left === targetBox.left && next.right === targetBox.right) return;
      cancelAnimationFrame(animation);
      width = nextWidth;
      targetBox = box.current = next;
      reveal(next);
      onScroll();
    });
    observer.observe(frame);
    observer.observe(row);
    links.forEach((link) => observer.observe(link));
    row.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(animation);
      stopScroll();
      observer.disconnect();
      row.removeEventListener("scroll", onScroll);
    };
  }, [selected, items.length, pan, stopScroll]);

  const switching = pending && selected !== current;
  return (
    <>
      <nav
        ref={root}
        id="accounts"
        className="market-tabs"
        aria-label="Analytics tables"
        aria-busy={pending || loading}
        data-loading={loading}
        inert={loading}
        style={{ height: height + radius, borderRadius: radius + "px " + radius + "px 0 0" }}
      >
        <svg aria-hidden="true" width="100%" height="100%">
          <path ref={outline} strokeWidth={stroke} />
        </svg>
        <div className="tab-window" style={{ height }}>
          <div
            ref={strip}
            className="market-sections"
            onWheel={stopScroll}
            onPointerDown={stopScroll}
            onKeyDown={(event) => {
              if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
              const links = Array.from(event.currentTarget.querySelectorAll("a"));
              const i = links.indexOf(event.target as HTMLAnchorElement);
              const next = (
                {
                  ArrowLeft: (i + links.length - 1) % links.length,
                  ArrowRight: (i + 1) % links.length,
                  Home: 0,
                  End: links.length - 1,
                } as Record<string, number>
              )[event.key];
              if (next === undefined) return;
              event.preventDefault();
              links[next].focus({ preventScroll: true });
              links[next].click();
            }}
          >
            {items.map(([id, label]) => {
              const href = "/activity?" + new URLSearchParams({ view: id, range, kind });
              return (
                <Link
                  key={id}
                  href={href}
                  prefetch={false}
                  scroll={false}
                  aria-current={selected === id ? "page" : undefined}
                  onNavigate={(event) => {
                    event.preventDefault();
                    start(() => {
                      select(id);
                      router.push(href, { scroll: false });
                    });
                  }}
                >
                  <span>{label}</span>
                </Link>
              );
            })}
          </div>
          {([-1, 1] as const).map((direction) => {
            const left = direction < 0;
            const Icon = left ? CaretLeftIcon : CaretRightIcon;
            return (
              <button
                key={direction}
                className="tab-pan"
                data-side={left ? "left" : "right"}
                hidden={left ? !overflow.before : !overflow.after}
                aria-label={left ? "Scroll tabs left" : "Scroll tabs right"}
                onClick={() => {
                  const row = strip.current!;
                  pan(row.scrollLeft + direction * (row.clientWidth - height * 2));
                }}
              >
                <Icon size={16} aria-hidden="true" />
              </button>
            );
          })}
        </div>
        {loading || switching ? (
          <span className="export-safes skeleton-export" aria-hidden="true">
            <i className="loading-block" />
            <span className="loading-block" />
          </span>
        ) : (
          children
        )}
      </nav>
      {(loading || switching) && <AnalyticsTableSkeleton view={selected} />}
    </>
  );
}
