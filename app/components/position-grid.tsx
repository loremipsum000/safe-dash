import Link from "next/link";
import { ArrowDown, Bell } from "lucide-react";
import {
  COLLATERAL_DECIMALS,
  DEBT_DECIMALS,
  debtToCollateral,
  formatHealthScore,
  debtRatioLabel,
  balanceUsd,
  lendingAudience,
  positionHealth,
  positionRisk,
  ROWS_PER_PAGE,
} from "@/lib/domain";
import type { Position, Address } from "@/lib/types";
import { RiskBadge } from "./ui";
import { TableAddress } from "./safe-label";

export type PositionSort = "health" | "collateral" | "debt" | "ratio";

export function PositionGrid({
  sort,
  asc,
  onSort,
  external,
  placeholders,
  visible,
  exited = [],
  audienceKnown,
}: {
  sort: PositionSort;
  asc: boolean;
  onSort: (field: PositionSort) => void;
  external: boolean;
  placeholders: boolean;
  visible: Position[];
  exited?: Address[];
  audienceKnown: boolean;
}) {
  function sortHeading(label: string, value: PositionSort) {
    return (
      <th
        className="numeric"
        scope="col"
        aria-sort={sort === value ? (asc ? "ascending" : "descending") : "none"}
      >
        <button className="table-sort" onClick={() => onSort(value)}>
          {sort === value && (
            <ArrowDown className={asc ? "sort-ascending" : ""} size={13} aria-hidden="true" />
          )}
          {label}
        </button>
      </th>
    );
  }
  return (
    <div className="table-scroll">
      <table aria-label="Positions" className="data-table positions-table">
        <thead>
          <tr>
            <th scope="col">{external ? "Account" : "Safe"}</th>
            {sortHeading("Collateral", "collateral")}
            {sortHeading("Debt", "debt")}
            {sortHeading("Debt / collateral", "ratio")}
            {sortHeading("Position health", "health")}
            <th scope="col">Status</th>
            <th scope="col" className="numeric">
              Alerts
            </th>
          </tr>
        </thead>
        <tbody>
          {placeholders &&
            Array.from({ length: ROWS_PER_PAGE }, (_, i) => (
              <tr key={i} className="position-placeholder" aria-hidden="true">
                {[80, 52, 48, 76, 62, 86, 14].map((width, column) => (
                  <td key={column} className={column === 0 || column === 5 ? undefined : "numeric"}>
                    <span style={{ width }} />
                  </td>
                ))}
              </tr>
            ))}
          {visible.map((position) => {
            const status = positionRisk(position);
            const score = positionHealth(position);
            const ratio = debtToCollateral(position.debt, position.collateral);
            return (
              <tr key={position.address}>
                <td>
                  <TableAddress address={position.address} external={external} />
                </td>
                <td className="numeric">{balanceUsd(position.collateral, COLLATERAL_DECIMALS)}</td>
                <td className="numeric">{balanceUsd(position.debt, DEBT_DECIMALS)}</td>
                <td className="numeric">
                  <span className="ratio-cell">
                    {ratio !== null && (
                      <span className="mini-track" aria-hidden="true">
                        <i style={{ width: Math.min(Number(ratio) / 100, 100) + "%" }} />
                      </span>
                    )}
                    {debtRatioLabel(position, ratio)}
                  </span>
                </td>
                <td className={"numeric health-ink " + status}>
                  {score === null ? (
                    "—"
                  ) : (
                    <>
                      {formatHealthScore(score)} <small>/ 100</small>
                    </>
                  )}
                </td>
                <td>
                  {status === "closed" || status === "none" ? (
                    <span className="muted">
                      {status === "closed" && !audienceKnown
                        ? "No balance"
                        : lendingAudience(position, exited.includes(position.address))}
                    </span>
                  ) : (
                    <RiskBadge risk={status} />
                  )}
                </td>
                <td className="numeric">
                  {external ? (
                    "—"
                  ) : (
                    <Link
                      className="icon-button watch-link"
                      href={"/notifications?safe=" + position.address}
                      prefetch={false}
                      aria-label={"Configure alerts for Safe " + position.address}
                      title="Configure alerts"
                    >
                      <Bell size={15} />
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
