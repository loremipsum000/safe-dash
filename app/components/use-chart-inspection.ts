import { useEffect, useRef, useId, useState } from "react";

export function useChartInspection(timestamp: number, kind: string) {
  const tooltipId = useId();
  const [pinned, setPinned] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const chart = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tip = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (!chart.current?.contains(e.target as Node)) resetChartSelection();
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") resetChartSelection();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      clearTimeout(closeTimer.current);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => {
    resetChartSelection();
  }, [timestamp, kind]);
  const tooltipBar = pinned ?? hovered;
  // Let the pointer cross thin bars on its way down to an explorer link.
  // Horizontal scrubbing stays immediate. Pausing on any other bar selects it.
  function inspect(start: number, x: number, y: number) {
    if (pinned !== null) return;
    clearTimeout(closeTimer.current);
    const origin = anchor.current;
    const show = () => {
      anchor.current = { x, y };
      if (start !== hovered) setHovered(start);
    };
    if (hovered !== null && start !== hovered && origin && y > origin.y && tip.current) {
      const bounds = tip.current.getBoundingClientRect();
      const depth = Math.max(1, bounds.top - origin.y);
      const target = origin.x + ((x - origin.x) * depth) / (y - origin.y);
      if (target >= bounds.left - 12 && target <= bounds.right + 12) {
        closeTimer.current = setTimeout(show, 170);
        return;
      }
    }
    show();
  }
  function resetChartSelection() {
    anchor.current = null;
    clearTimeout(closeTimer.current);
    setPinned(null);
    setHovered(null);
  }

  function hold() {
    clearTimeout(closeTimer.current);
  }
  function leave() {
    hold();
    closeTimer.current = setTimeout(() => setHovered(null), 280);
  }
  function focusBar(start: number) {
    resetChartSelection();
    setHovered(start);
  }
  function togglePin(start: number) {
    resetChartSelection();
    if (pinned !== start) setPinned(start);
  }
  return {
    chart,
    tip,
    tooltipId,
    tooltipBar,
    pinned,
    resetChartSelection,
    hold,
    leave,
    focusBar,
    togglePin,
    inspect,
  };
}
