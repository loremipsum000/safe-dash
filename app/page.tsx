import { EmptyState } from "./components/ui";
import { censusPage, readCensus, censusHistory } from "@/lib/census";
import { PositionsTable } from "./components/positions-table";

export default async function PositionsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const census = readCensus();
  if (census) {
    return (
      <PositionsTable
        block={census.head.last}
        census={census}
        first={censusPage({}, {})}
        reserves={census.reserves}
        initial={view === "risk" || view === "largest" ? view : "all"}
        {...censusHistory(census)}
        key="all-safes"
      />
    );
  }
  return (
    <EmptyState title="Full market snapshot unavailable">
      Run pnpm positions:all to load the Safe directory.
    </EmptyState>
  );
}
