import { sizeBand } from "@/lib/exposure";
import { formatUsd, COLLATERAL_DECIMALS } from "@/lib/domain";

const icons = ["", "🦐", "🐟", "🐬", "🦈", "🐋", "🐳"] as const;
export function EventSize({ value }: { value: bigint | number | null }) {
  const size = sizeBand(value);
  if (!size?.tier || value === null) return null;
  const amount =
    typeof value === "bigint"
      ? formatUsd(value, COLLATERAL_DECIMALS, 2)
      : value.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const description = amount + " · " + size.range + " at snapshot prices";
  return (
    <span
      role="img"
      className="event-size"
      data-tier={size.tier}
      title={description}
      aria-label={description}
    >
      {icons[size.tier]}
    </span>
  );
}
