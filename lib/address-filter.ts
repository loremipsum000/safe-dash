import { exactAccount } from "./search.ts";

// Address columns contain lowercase hex. Full addresses and label-only queries
// can use the address key even when searching the entire deployment registry.
export function addressFilter(query: string, labels: Record<string, string>, preferFullAddress = false) {
  const address = exactAccount(query);
  if (address && preferFullAddress && query.startsWith("0x")) return { sql: "address=?", args: [address] };
  const matches = Object.keys(labels).filter((a) => labels[a].toLowerCase().includes(query));
  const membership = "address IN (SELECT value FROM json_each(?))";
  if (address || !/^[0-9a-fx]+$/.test(query)) {
    if (address) matches.push(address);
    if (!matches.length) return { sql: "0", args: [] };
    if (matches.length === 1) return { sql: "address=?", args: matches };
    return { sql: membership, args: [JSON.stringify(matches)] };
  }
  if (!matches.length) return { sql: "instr(address,?)>0", args: [query] };
  return { sql: "(instr(address,?)>0 OR " + membership + ")", args: [query, JSON.stringify(matches)] };
}
