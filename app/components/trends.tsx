"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { inspectSpark, sparkGeometry, sparkWidth } from "@/lib/spark-geometry";
import { dateTimeLabel } from "@/lib/domain";

export function Spark({
  values,
  times,
  format,
}: {
  values: (number | null)[];
  times?: number[];
  format?: (value: number) => string;
}) {
  const id = "fade" + useId().replaceAll(":", "");
  const curve = sparkGeometry(values, times);
  if (!curve) return null;
  const { paths, points } = curve;
  const chart = (
    <svg viewBox="0 0 600 100" preserveAspectRatio="none" fill="none" aria-hidden="true" className="spark">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".24" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".012" />
        </linearGradient>
      </defs>
      {paths.map((path, i) => (
        <g key={i}>
          <path
            d={path.join(" ") + " V100 H" + path[0].slice(1).split(" ")[0] + "Z"}
            fill={"url(#" + id + ")"}
          />
          <path
            d={path.join(" ") + (path.length === 1 ? "h.1" : "")}
            vectorEffect="non-scaling-stroke"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ))}
    </svg>
  );
  if (!times || !format) return chart;
  return (
    <SparkInspector points={points} times={times} values={values} format={format}>
      {chart}
    </SparkInspector>
  );
}

function SparkInspector({
  points,
  times,
  values,
  format,
  children,
}: {
  points: NonNullable<ReturnType<typeof sparkGeometry>>["points"];
  times: number[];
  values: (number | null)[];
  format: (v: number) => string;
  children: ReactNode;
}) {
  const end = points.at(-1)!.x;
  const [cursor, setCursor] = useState(end);
  const [inspecting, setInspecting] = useState(false);
  const motion = useRef({ frame: 0, x: end, target: end, time: 0 });
  useEffect(() => {
    const state = motion.current;
    return () => cancelAnimationFrame(state.frame);
  }, []);
  const marker = inspectSpark(points, cursor);
  const i = marker.index;

  function move(x: number, immediate = false) {
    const state = motion.current;
    state.target = Math.min(end, Math.max(0, x));
    if (immediate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      cancelAnimationFrame(state.frame);
      state.frame = 0;
      state.x = state.target;
      setCursor(state.x);
      return;
    }
    if (state.frame) return;
    state.time = performance.now();
    function step(now: number) {
      // A short time constant smooths irregular input at both 60 and 120 Hz.
      const dt = Math.max(0, now - state.time);
      state.time = now;
      state.x += (state.target - state.x) * (1 - Math.exp(-dt / 28));
      const done = Math.abs(state.target - state.x) < 0.12;
      if (done) state.x = state.target;
      setCursor(state.x);
      state.frame = done ? 0 : requestAnimationFrame(step);
    }
    state.frame = requestAnimationFrame(step);
  }
  function follow(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    move((sparkWidth * (event.clientX - rect.left)) / rect.width, !inspecting);
    setInspecting(true);
  }
  function reset() {
    setInspecting(false);
    move(end);
  }
  const label =
    dateTimeLabel(times[i]) + " UTC · " + (values[i] === null ? "Unavailable" : format(values[i]!));
  return (
    <div
      className="spark-inspect"
      role="slider"
      aria-label="Snapshot"
      aria-valuemin={1}
      aria-valuemax={values.length}
      aria-valuenow={i + 1}
      aria-valuetext={label}
      tabIndex={0}
      onPointerEnter={follow}
      onPointerMove={follow}
      onFocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) setInspecting(true);
      }}
      onPointerLeave={reset}
      onPointerCancel={reset}
      onBlur={reset}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          reset();
          return;
        }
        const next = (
          {
            ArrowLeft: i - 1,
            ArrowDown: i - 1,
            ArrowRight: i + 1,
            ArrowUp: i + 1,
            Home: 0,
            End: values.length - 1,
          } as Record<string, number>
        )[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setInspecting(true);
        move(points[Math.max(0, Math.min(next, values.length - 1))].x, true);
      }}
    >
      {children}
      {marker.y !== null && <i style={{ left: (marker.x * 100) / sparkWidth + "%", top: marker.y + "%" }} />}
      {inspecting && <span>{label}</span>}
    </div>
  );
}
