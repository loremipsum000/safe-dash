"use client";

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
  return (
    <div className="segmented filter-switch" role="group" aria-label={label}>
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
            if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            const buttons = event.currentTarget.parentElement!.querySelectorAll("button");
            const next = buttons[(i + step + buttons.length) % buttons.length];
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
