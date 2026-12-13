"use client";

import { useState, useRef, useEffect, useMemo } from "react";
import { ArrowUpRight, ChartColumn, Rows3 } from "lucide-react";
import {
  COLLATERAL_DECIMALS,
  DEBT_DECIMALS,
  debtRatioLabel,
  formatTokens,
  usdValue,
  activityLabels,
  balanceUsd,
  integer,
} from "@/lib/domain";
import { tokenMarket } from "@/lib/token-markets";
import { borrowingPower } from "@/lib/exposure";
import { pct } from "@/lib/format";
import {
  activityKinds,
  type ActivityKind,
  type MarketEvent,
  type Position,
  type Reserve,
  type Coverage,
  type ReceiptSort,
} from "@/lib/types";
import { EventTable } from "./event-table";
import { ActionIcon } from "./action-icon";
import { AssetIcon } from "./ui";
import { HealthCard, type Reading } from "./health-card";
import { PageControls } from "./page-controls";
import { ActivityBoard } from "./activity-board";
import { rollingActivity, sortByAmount } from "@/lib/activity";

function AssetList({ children, label }: { children: React.ReactNode; label: string }) {
  const scroll = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  useEffect(() => {
    const node = scroll.current!;
    function measure() {
      const top = node.scrollTop > 1;
      const bottom = node.scrollHeight - node.clientHeight - node.scrollTop > 1;
      setEdges((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(node.firstElementChild!);
    node.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", measure);
    };
  }, []);
  return (
    <div className="asset-list" data-top={edges.top} data-bottom={edges.bottom}>
      <div
        ref={scroll}
        role="region"
        aria-label={label}
        tabIndex={edges.top || edges.bottom ? 0 : undefined}
        className="asset-scroll"
      >
        <div>{children}</div>
      </div>
    </div>
  );
}

function Token({ reserve, amount }: { reserve?: Reserve; amount: string }) {
  if (!reserve) return <span>{formatTokens(amount, reserve)}</span>;
  const market = tokenMarket(reserve);
  const text = formatTokens(amount, reserve);
  return (
    <a
      className="token-link"
      href={market.href}
      title={formatTokens(amount, reserve, reserve.decimals) + " · " + market.title}
      target="_blank"
      rel="noreferrer"
      aria-label={text + " · " + market.title}
    >
      <AssetIcon reserve={reserve} />
      <span>{text}</span>
      <ArrowUpRight size={12} />
    </a>
  );
}

function BorrowMeter({ position, reserves }: { position: Position; reserves: Reserve[] }) {
  const power = borrowingPower(position, reserves);
  const fmt = (amount: bigint) => balanceUsd(amount, DEBT_DECIMALS);
  if (!power || power.limit === null)
    return (
      <div className="borrow-meter unavailable">
        <strong>Borrowing power unavailable</strong>
        {!power && <span>Missing collateral balances</span>}
        {!!power?.missingRates.length && <span>Missing product LTV · {power.missingRates.join(", ")}</span>}
        {!!power?.missingPrices.length && <span>Missing price · {power.missingPrices.join(", ")}</span>}
      </div>
    );
  const { limit, left, over, used, breakdown } = power;
  const percent =
    used === null
      ? null
      : used === 0 && BigInt(position.debt) > 0n
        ? "<0.1%"
        : used === 100 && left
          ? ">99.9%"
          : used.toLocaleString("en-US", { maximumFractionDigits: 1 }) + "%";
  const fill = over ? 100 : Math.min(100, used ?? 0);
  const note =
    "Estimated from ether.fi product limits" +
    (breakdown.length ? " · " + breakdown.join(" · ") : "") +
    ". Account limits, health requirements and liquidity may reduce the amount available. Exceeding this limit does not mean liquidation.";
  return (
    <div
      className="borrow-meter"
      data-tone={over || (!left && limit) ? "full" : fill >= 80 ? "high" : "normal"}
    >
      <div>
        <a
          href="https://etherfi.gitbook.io/etherfi/products/borrow/borrowing-power-and-liquidation"
          target="_blank"
          rel="noreferrer"
          title={note}
        >
          Est. borrowing power
        </a>
        <strong>{percent ? percent + " used" : over ? "Over limit" : "No capacity"}</strong>
      </div>
      <div
        className="borrow-track"
        role="meter"
        aria-label="Estimated borrowing power used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fill}
        aria-valuetext={fmt(BigInt(position.debt)) + " debt against an estimated " + fmt(limit) + " limit"}
      >
        <i style={{ width: fill + "%" }} />
      </div>
      <div>
        <span>{fmt(limit)} limit</span>
        <b>{over ? fmt(over) + " over limit" : fmt(left) + " left"}</b>
      </div>
    </div>
  );
}

function Holdings({
  position,
  reserves,
  side,
}: {
  position: Position;
  reserves: Reserve[];
  side: "collateral" | "debt";
}) {
  const collateral = side === "collateral";
  const amounts = (position.balances ?? [])
    .flatMap((balance) => {
      const amount = collateral ? balance.supplied : balance.debt;
      if (!BigInt(amount)) return [];
      const reserve = reserves.find((asset) => asset.id === balance.reserveId);
      const value = reserve ? usdValue(amount, reserve) : null;
      return [{ amount, reserve, id: balance.reserveId, value, inactive: collateral && !balance.collateral }];
    })
    .sort((a, b) => Number(a.inactive) - Number(b.inactive) || Number(b.value ?? 0n) - Number(a.value ?? 0n));
  const total = Number(position[side]) / (collateral ? 1e26 : 1e53);
  const hasSupplyOnly = amounts.some((a) => a.inactive);
  const supplied = amounts.every((a) => a.value !== null)
    ? amounts.reduce((sum, a) => sum + a.value!, 0n)
    : null;
  const singleDebt = !collateral && amounts.length === 1;
  return (
    <section className={"panel holding " + side}>
      <div className="holding-summary">
        <h2>
          {hasSupplyOnly ? "Supplied" : collateral ? "Collateral" : "Outstanding debt"}
          {position.balances && !singleDebt && <span className="count">{amounts.length}</span>}
        </h2>
        <strong>
          {hasSupplyOnly
            ? supplied === null
              ? "—"
              : balanceUsd(supplied, COLLATERAL_DECIMALS)
            : balanceUsd(position[side], collateral ? COLLATERAL_DECIMALS : DEBT_DECIMALS)}
        </strong>
        {hasSupplyOnly && (
          <small className="collateral-note">
            {balanceUsd(position.collateral, COLLATERAL_DECIMALS)} enabled as collateral
          </small>
        )}
        {!collateral && BigInt(position.collateral) > 0n && (
          <small>{debtRatioLabel(position)} of collateral</small>
        )}
      </div>
      {amounts.length > 0 ? (
        <AssetList label={collateral ? "Supplied assets" : "Borrowed assets"}>
          {amounts.map(({ amount, reserve, id, value, inactive }) => {
            const usd = value === null ? null : Number(value) / 1e26;
            const share = usd !== null && total > 0 && !inactive ? (usd / total) * 100 : 0;
            return (
              <div className="holding-row" key={id}>
                <Token amount={amount} reserve={reserve} />
                {collateral &&
                  (inactive ? (
                    <small>Supply only</small>
                  ) : (
                    <div className="asset-weight">
                      <div className="mini-track" aria-hidden="true">
                        <i style={{ width: Math.min(share, 100) + "%" }} />
                      </div>
                      <span>{usd === null ? "—" : pct(share)}</span>
                    </div>
                  ))}
                {!singleDebt && <b>{value === null ? "—" : balanceUsd(value, COLLATERAL_DECIMALS)}</b>}
              </div>
            );
          })}
        </AssetList>
      ) : (
        <p>
          {!position.balances
            ? "Reserve details unavailable"
            : collateral
              ? "No supplied assets"
              : "No outstanding debt"}
        </p>
      )}
      {collateral === (BigInt(position.debt) === 0n) && (!collateral || BigInt(position.collateral) > 0n) && (
        <BorrowMeter position={position} reserves={reserves} />
      )}
    </section>
  );
}

export function SafeBalances({
  position,
  reserves,
  history,
  lastEvent,
}: {
  lastEvent?: MarketEvent;
  position: Position;
  reserves: Reserve[];
  history: Reading[];
}) {
  const free = BigInt(position.debt) === 0n;
  return (
    <div className={free ? "balances debt-free" : "balances"}>
      <Holdings position={position} reserves={reserves} side="collateral" />
      {!free && <Holdings position={position} reserves={reserves} side="debt" />}
      <HealthCard position={position} history={history} lastEvent={lastEvent} reserves={reserves} />
    </div>
  );
}

const pageSize = 10;
export function LendingHistory({
  since,
  events,
  reserves,
  block,
  timestamp,
  windows,
}: {
  events: MarketEvent[];
  reserves: Reserve[];
  block: number;
  timestamp: number;
  windows: Coverage[];
  since?: number;
}) {
  const [kind, setKind] = useState<ActivityKind | "all">("all");
  const [sort, setSort] = useState<ReceiptSort>("newest");
  const [requestedPage, setPage] = useState(0);
  const [chart, setChart] = useState(false);
  const filtered = useMemo(
    () => sortByAmount(kind === "all" ? events : events.filter((e) => e.kind === kind), reserves, sort),
    [events, reserves, sort, kind],
  );
  const page = Math.max(0, Math.min(requestedPage, Math.ceil(filtered.length / pageSize) - 1));
  const series = useMemo(
    () =>
      chart
        ? rollingActivity(
            events,
            reserves,
            since ?? Math.min(...windows.map((w) => w.from), timestamp),
            timestamp,
            since !== undefined,
          )
        : null,
    [chart, events, reserves, timestamp, windows, since],
  );
  return (
    <section className="panel receipt-panel safe-events" aria-label="Lending activity">
      <div className="panel-heading">
        <h2>Lending activity</h2>
        <div className="activity-filters" role="group" aria-label="Lending actions">
          {(["all", ...activityKinds] as const).map((type) => {
            const count = type === "all" ? events.length : events.filter((e) => e.kind === type).length;
            if (!count && type !== "all" && type !== kind) return null;
            return (
              <button
                key={type}
                className={"kind-" + type}
                aria-pressed={kind === type}
                onClick={() => {
                  setKind(type);
                  setPage(0);
                }}
              >
                {type === "all" ? (
                  "All"
                ) : (
                  <>
                    <ActionIcon kind={type} />
                    {activityLabels[type]}
                  </>
                )}
                {!chart && " " + integer(count)}
              </button>
            );
          })}
        </div>
        {!chart && (
          <PageControls
            label="receipts"
            count={filtered.length}
            size={pageSize}
            page={page}
            change={setPage}
          />
        )}
        <div className="segmented lending-view" role="group" aria-label="Lending view">
          <button aria-pressed={!chart} onClick={() => setChart(false)} title="Table" aria-label="Table">
            <Rows3 size={14} />
          </button>
          <button aria-pressed={chart} onClick={() => setChart(true)} title="Chart" aria-label="Chart">
            <ChartColumn size={15} />
          </button>
        </div>
      </div>
      {series ? (
        <ActivityBoard
          chartOnly
          trackedSafeCount={null}
          initialKind={kind}
          since={since}
          initialRange={
            since !== undefined ? "All" : windows.some((w) => w.to - w.from >= 7 * 86400) ? "90D" : "24h"
          }
          capture={{ block, timestamp, windows, reserves, ...series }}
        />
      ) : (
        <EventTable
          events={filtered.slice(page * pageSize, (page + 1) * pageSize)}
          reserves={reserves}
          showSafe={false}
          pageSize={pageSize}
          pagination={{
            page,
            total: filtered.length,
            kind,
            sort,
            onSort: (s) => {
              setPage(0);
              setSort(s);
            },
            loading: false,
          }}
          empty={windows.length ? "See OP Etherscan for older events." : "Lending history is unavailable."}
        />
      )}
    </section>
  );
}
