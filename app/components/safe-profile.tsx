"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw, ArrowUpRight, Bell } from "lucide-react";
import { CopyAddress } from "./copy-address";
import { LabelEditor } from "./safe-label";
import { useRouter } from "next/navigation";
import { dateTimeLabel, integer, EXPLORER, shortAddress } from "@/lib/domain";
import type { Address, Capture, MarketEvent, Position } from "@/lib/types";
import type { LiveProfile } from "@/lib/live-safe";
import { mergeLending, reading } from "@/lib/safe-readings";
import { SafeBalances, LendingHistory } from "./safe-details";
import type { Reading } from "./health-card";
import { WalletActivityLoading } from "./wallet-activity";
import { WalletTable } from "./wallet-table";
import { EmptyState } from "./ui";

type Snapshot = Pick<Capture, "timestamp" | "block" | "reserves" | "windows"> & {
  base: number;
  verified?: boolean;
  position?: Position;
  events: MarketEvent[];
  history: Reading[];
  since?: number;
  activityEnd?: number;
  activityReserves?: Capture["reserves"];
};

export function SafeProfile({ address, snapshot }: { address: Address; snapshot: Snapshot }) {
  const router = useRouter();
  const [result, setResult] = useState<LiveProfile>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const refresh = useRef(() => {});
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;
    async function read() {
      clearTimeout(timer);
      if (document.hidden || controller) return;
      const request = new AbortController();
      controller = request;
      setLoading(true);
      try {
        const response = await fetch("/api/safes/" + address, {
          cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(32000)]),
        });
        if (!response.ok) throw new Error();
        const data: LiveProfile & { base: number } = await response.json();
        if (data.base > snapshot.base && !request.signal.aborted) {
          router.refresh();
          return;
        }
        if (data.base !== snapshot.base || (data.status === "ok" && data.position.address !== address))
          throw new Error();
        if (request.signal.aborted) return;
        setFailed(data.status === "unavailable");
        setResult((prev) =>
          data.status === "unavailable" && prev?.status === "ok" ? { ...prev, wallet: data.wallet } : data,
        );
      } catch {
        if (!request.signal.aborted) setFailed(true);
      } finally {
        if (!request.signal.aborted) {
          setLoading(false);
          controller = undefined;
          timer = setTimeout(read, 60000);
        }
      }
    }
    refresh.current = read;
    void read();
    document.addEventListener("visibilitychange", read);
    return () => {
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", read);
    };
  }, [address, snapshot.base, router]);

  const live = result?.status === "ok" ? result : null;
  const position = live?.position ?? snapshot.position;
  const head = live ?? snapshot;
  const reserves = live?.reserves ?? snapshot.reserves;
  const events = live
    ? mergeLending(snapshot.events, live.events, live.timestamp, snapshot.since)
    : snapshot.events;
  const windows = live ? [...snapshot.windows, ...live.windows] : snapshot.windows;
  const history = live
    ? [
        ...(snapshot.history.length ? snapshot.history : live.samples).filter(
          (r) => r.timestamp < live.timestamp && r.timestamp >= live.timestamp - 90 * 86400,
        ),
        reading(live.position, live.timestamp),
      ]
    : snapshot.history;
  const initial = !result && loading;
  const wallet = result?.wallet;
  const verified = live?.verified ?? snapshot.verified;
  const external = verified === false;
  const canManage = verified === true && result?.status !== "unknown";
  const refreshLabel = canManage ? "Refresh Safe" : "Refresh account";
  return (
    <>
      <div className="page-heading safe-heading">
        <div className="safe-address-heading">
          <h1 title={address}>{shortAddress(address, 4)}</h1>
          <CopyAddress address={address} />
          {canManage && <LabelEditor address={address} />}
          {external && (
            <span
              className="external-account"
              title="This address participates directly in the lending market and is outside the ether.fi Safe registry."
            >
              External account
            </span>
          )}
          {(position || initial) && (
            <span
              className="safe-source"
              title={position ? "Optimism block " + integer(head.block) : undefined}
            >
              {position && (
                <>
                  {live ? (failed ? "Last checked" : "On-chain") : "Snapshot"} ·{" "}
                  {dateTimeLabel(head.timestamp)} UTC
                </>
              )}
              {initial && (position ? " · Updating…" : "Checking Optimism…")}
              {failed && position && " · Refresh failed"}
              {live && !live.reserves && " · Using snapshot prices"}
            </span>
          )}
        </div>
        <div className="safe-actions">
          <button
            type="button"
            className="icon-button"
            disabled={loading}
            onClick={() => refresh.current()}
            aria-label={refreshLabel}
            title={refreshLabel}
          >
            <RefreshCw size={15} />
          </button>
          <a
            className="button-light"
            target="_blank"
            rel="noreferrer"
            href={EXPLORER + "/address/" + address}
          >
            Etherscan <ArrowUpRight size={14} />
          </a>
          {canManage && (
            <Link className="button-primary" href={"/notifications?safe=" + address}>
              <Bell size={14} /> Watch Safe
            </Link>
          )}
        </div>
      </div>
      {position ? (
        <>
          <SafeBalances
            lastEvent={events.find(
              (e) => e.kind === "repay" || e.kind === "liquidation" || e.kind === "borrow",
            )}
            position={position}
            reserves={reserves}
            history={history}
          />
          {live?.partial && (
            <p className="receipt-coverage">
              {live.recentFailed
                ? "Some recent lending events may be missing."
                : "Some lending activity outside the latest 24 hours may be missing."}
            </p>
          )}
        </>
      ) : initial ? (
        <section className="panel safe-checking" aria-busy="true">
          <div />
          <div />
        </section>
      ) : (
        <section className="panel">
          <EmptyState
            title={
              result?.status === "unknown"
                ? "No lending position found"
                : "Couldn’t load the position from Optimism"
            }
          >
            {result?.status === "unknown" ? (
              "This address has no known lending activity or Safe registration on Optimism."
            ) : (
              <button className="text-button" disabled={loading} onClick={() => refresh.current()}>
                Try again
              </button>
            )}
          </EmptyState>
        </section>
      )}
      {(position || (snapshot.since !== undefined && events.length > 0)) && (
        <>
          {!live && snapshot.activityEnd && (
            <p className="receipt-coverage">
              Lending history through {dateTimeLabel(snapshot.activityEnd)} UTC
            </p>
          )}
          <LendingHistory
            events={events}
            since={snapshot.since}
            reserves={live?.reserves ?? snapshot.activityReserves ?? reserves}
            timestamp={live?.timestamp ?? snapshot.activityEnd ?? head.timestamp}
            block={live?.block ?? snapshot.base}
            windows={windows}
          />
        </>
      )}
      {wallet ? (
        <WalletTable {...wallet} safe={address} reserves={reserves} events={events} />
      ) : initial ? (
        <WalletActivityLoading />
      ) : (
        <section className="panel wallet">
          <EmptyState title="Wallet history unavailable" />
        </section>
      )}
    </>
  );
}
