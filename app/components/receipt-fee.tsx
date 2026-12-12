"use client";

import { Info } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FeeBreakdown } from "./fees";
import type { liquidationFees } from "@/lib/liquidation";

export function ReceiptFee({ fees }: { fees: ReturnType<typeof liquidationFees> }) {
  const ref = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [point, setPoint] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!point) return;
    const close = () => setPoint(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [point]);
  function open() {
    const rect = ref.current!.getBoundingClientRect();
    setPoint({
      left: Math.max(8, Math.min(innerWidth - 262, rect.left - 116)),
      top: rect.top > 175 ? rect.top - 152 : rect.bottom + 6,
    });
  }
  return (
    <button
      type="button"
      ref={ref}
      aria-label="Liquidation fee breakdown"
      aria-describedby={point ? id : undefined}
      className="fee-button"
      onFocus={open}
      onPointerEnter={open}
      onClick={open}
      onBlur={() => setPoint(null)}
      onPointerLeave={() => setPoint(null)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setPoint(null);
      }}
    >
      <Info size={13} />
      {point &&
        createPortal(
          <div role="tooltip" className="fee-float" id={id} style={point}>
            <FeeBreakdown fees={fees} />
          </div>,
          document.body,
        )}
    </button>
  );
}
