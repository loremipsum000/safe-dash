import { ArrowUp, ArrowDown } from "lucide-react";
import { EmptyState } from "./ui";

type Change = (fields: Record<string, string>) => void;

export function SortableColumn({
  field,
  label,
  sort,
  asc,
  change,
}: {
  field: string;
  label: string;
  sort: string;
  asc: boolean;
  change: Change;
}) {
  const selected = field === sort;
  const Icon = asc ? ArrowUp : ArrowDown;
  return (
    <th scope="col" className="numeric" aria-sort={selected ? (asc ? "ascending" : "descending") : "none"}>
      <button
        className="table-sort"
        onClick={() => change({ sort: field, dir: selected && !asc ? "asc" : "desc" })}
      >
        {selected && <Icon aria-hidden="true" size={13} />}
        {label}
      </button>
    </th>
  );
}
export function NoResults({ title, change }: { title: string; change: Change }) {
  return (
    <EmptyState title={title}>
      <button className="text-button" onClick={() => change({ scope: "", q: "" })}>
        Clear filters
      </button>
    </EmptyState>
  );
}
