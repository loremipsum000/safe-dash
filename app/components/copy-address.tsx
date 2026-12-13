"use client";

import { useState, useEffect } from "react";
import { Check, Copy } from "lucide-react";

export function CopyAddress({ address }: { address: string }) {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 1800);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <>
      <button
        type="button"
        className="copy-address"
        aria-label="Copy address"
        title={message || "Copy address"}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(address);
            setMessage("Copied");
          } catch {
            setMessage("Copy unavailable");
          }
        }}
      >
        {message === "Copied" ? (
          <Check size={16} aria-hidden="true" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        )}
      </button>
      <span className="copy-address-status" role="status">
        {message}
      </span>
    </>
  );
}
