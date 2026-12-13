import { useState } from "react";
import Link from "next/link";
import { UsersIcon } from "@loremipsum000/iconography/icons/UsersIcon";
import { ArrowUpRight } from "lucide-react";
import { RefreshRing } from "./block-height";
import { activityPeriods, type ActivityPeriod } from "@/lib/activity";
import { dateTimeLabel, integer, timeLabel } from "@/lib/domain";
import type { Census } from "@/lib/census";
import { RiskOverview, type Daily, type Segment } from "./risk-overview";

export function PositionOverview({
  census,
  block,
  history,
  hourly,
  segment,
  apply,
}: {
  census: Census;
  block: number;
  history: Daily[];
  hourly: Daily[];
  segment: Segment | null;
  apply: (next: Segment | null) => void;
}) {
  const [range, setRange] = useState<ActivityPeriod>("24h");
  const series = range === "24h" ? hourly : history.slice(-activityPeriods[range].count - 1);
  const times = series.length < 2 ? [census.point] : series;
  const startTime = times[0].timestamp,
    endTime = times.at(-1)!.timestamp;
  const sameDate = Math.floor(startTime / 86400) === Math.floor(endTime / 86400);
  const available = (option: ActivityPeriod) => {
    const days = activityPeriods[option].count;
    return (
      option === "24h" ||
      (history.length > days &&
        history.at(-1)!.timestamp - history.at(-1 - days)!.timestamp < (days + 1) * 86400)
    );
  };
  return (
    <>
      <RefreshRing block={block} timestamp={history.at(-1)!.timestamp} />
      <div className="page-heading positions-heading">
        <h1>Positions</h1>
        {times.length > 1 && (
          <span className="market-period" title={times.length + " finalized readings"}>
            {dateTimeLabel(startTime)} – {sameDate ? timeLabel(endTime) : dateTimeLabel(endTime)} UTC
          </span>
        )}
        <span className="census-scope">
          <Link
            href="/activity?view=accounts&scope=deployed&range=All#accounts"
            prefetch={false}
            title="Open the factory directory"
          >
            <UsersIcon size={16} aria-hidden="true" />
            {integer(census.total)} Safes <ArrowUpRight size={12} />
          </Link>
          <span>·</span>
          {integer(census.open)} with balances
        </span>
        {available("7D") && (
          <div className="segmented" role="group" aria-label="Portfolio comparison period">
            {(Object.keys(activityPeriods) as ActivityPeriod[]).map((option) => (
              <button
                key={option}
                aria-pressed={range === option}
                disabled={!available(option)}
                onClick={() => setRange(option)}
              >
                {option}
              </button>
            ))}
          </div>
        )}
      </div>
      <RiskOverview census={census} history={times} segment={segment} apply={apply} />
    </>
  );
}
