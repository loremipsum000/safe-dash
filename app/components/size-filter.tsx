"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useTransition, useOptimistic } from "react";
import { CaretDownIcon } from "@loremipsum000/iconography/icons/CaretDownIcon";
import { tiers, sizeBand } from "@/lib/exposure";
import { FilterSwitch } from "./filter-switch";

const sizes = tiers.map((value) => ({ value, label: value ? sizeBand(value)!.label : "Any size" }));

export function SizeFilter({
  value,
  label,
  change,
}: {
  value: number;
  label: string;
  change: (n: number) => void;
}) {
  return (
    <label className="position-size size-dropdown" title={label}>
      <select aria-label={label} value={value} onChange={(event) => change(Number(event.target.value))}>
        {sizes.map((size) => (
          <option key={size.value} value={size.value}>
            {size.label}
          </option>
        ))}
      </select>
      <CaretDownIcon size={14} aria-hidden="true" />
    </label>
  );
}
export function EventFilter({ value }: { value: number }) {
  const params = useSearchParams();
  const router = useRouter();
  const [display, setDisplay] = useOptimistic(value);
  const [pending, start] = useTransition();
  const label = "Minimum event size in USD";
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const main = controls.current?.closest("main");
    return () => {
      main?.style.removeProperty("min-height");
    };
  }, []);
  function change(n: number) {
    // When just a few events remain, keep the page tall enough to retain
    // the current scroll offset and leave the switch under the pointer.
    const main = controls.current?.closest("main");
    if (main) {
      main.style.minHeight = window.scrollY
        ? Math.ceil(window.innerHeight - main.getBoundingClientRect().top) + "px"
        : "";
    }
    const next = new URLSearchParams(params.toString());
    if (n) next.set("min", String(n));
    else next.delete("min");
    next.delete("page");
    start(() => {
      setDisplay(n);
      router.replace("/activity?" + next, { scroll: false });
    });
  }
  return (
    <div ref={controls} className="event-sizes" aria-busy={pending}>
      <FilterSwitch label={label} value={display} options={sizes} change={change} />
      <SizeFilter label={label} value={display} change={change} />
    </div>
  );
}
