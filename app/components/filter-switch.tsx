"use client";

import { useLayoutEffect, useRef } from "react";

export function FilterSwitch({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: number;
  options: { value: number; label: string }[];
  change: (value: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = track.current!;
    const active = node.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!active) return;
    function measure() {
      node.style.setProperty("--switch-x", active!.offsetLeft + "px");
      node.style.setProperty("--switch-w", active!.offsetWidth + "px");
      node.dataset.measured = "true";
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(active);
    return () => observer.disconnect();
  }, [value, options]);
  return (
    <div ref={track} className="segmented filter-switch" role="group" aria-label={label}>
      <span className="switch-selection" aria-hidden="true" />
      {options.map((option, i) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => {
            if (option.value !== value) change(option.value);
          }}
          onKeyDown={(event) => {
            const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (
              (!step && event.key !== "Home" && event.key !== "End") ||
              event.altKey ||
              event.ctrlKey ||
              event.metaKey
            )
              return;
            event.preventDefault();
            const buttons = event.currentTarget.parentElement!.querySelectorAll("button");
            const next =
              buttons[
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (i + step + buttons.length) % buttons.length
              ];
            next.focus();
            next.click();
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
