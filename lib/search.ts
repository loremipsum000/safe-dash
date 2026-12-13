import type { LabelBook } from "./labels.ts";
import { parseAddress } from "./domain.ts";

export type AccountMatch = { address: string; verified: boolean };

// Only address fragments are sent to the public directory. Label and tag
// searches run against the current user's book in the browser.
export function addressPattern(input: string) {
  const q = input.trim().toLowerCase().replace("...", "…");
  if (!q) return "";
  const parts = q.replace(/^0x/, "").split("…");
  const length = parts.join("").length;
  if (length < 3 || length > 40 || parts.length > 2 || parts.some((p) => !/^[a-f0-9]+$/.test(p))) return null;
  if (length === 40) return "0x" + parts.join("") + "%";
  if (parts.length === 2) return "0x" + parts.join("%");
  return q.startsWith("0x") ? q + "%" : "%" + q + "%";
}

export function exactAccount(input: string) {
  const q = input.trim();
  return parseAddress(q.length === 40 ? "0x" + q : q);
}

export function matchingLabels(book: LabelBook, input: string) {
  const terms = input.trim().toLowerCase().split(/\s+/);
  const pattern = addressPattern(input);
  const [start, end] = pattern?.split("%") ?? [];
  return Object.keys(book.labels)
    .filter((address) => {
      const group = book.groups[address]?.toLowerCase() ?? "";
      const text = [book.labels[address].toLowerCase(), group, address].join(" ");
      return (
        terms.every((t) => (t.startsWith("#") ? group && group.includes(t.slice(1)) : text.includes(t))) ||
        (start && end && address.startsWith(start) && address.endsWith(end))
      );
    })
    .sort((a, b) => Number(book.pins.includes(b)) - Number(book.pins.includes(a)));
}
