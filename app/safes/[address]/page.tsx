import Link from "next/link";
import type { Metadata } from "next";
import { parseAddress } from "@/lib/domain";
import { readCapture } from "@/lib/store";
import { safeReceipts } from "@/lib/activity-receipts";
import { localActivity } from "@/lib/discovery";
import { ledgerSafe, origin, marketHistory, indexedAccount } from "@/lib/market-history";
import { readCensus, censusPage } from "@/lib/census";
import { whaleReport } from "@/lib/whale-store";
import { activityKinds } from "@/lib/types";
import { mergeLending } from "@/lib/safe-readings";
import { safeSeries } from "@/lib/position-history";
import { EmptyState } from "../../components/ui";
import { SafeProfile } from "../../components/safe-profile";

export const metadata: Metadata = { title: "Lending position" };

export default async function SafePage({ params }: { params: Promise<{ address: string }> }) {
  const address = parseAddress((await params).address);
  const capture = readCapture();
  if (!address)
    return (
      <EmptyState title="Invalid Safe address">
        <Link href="/">Search positions</Link>
      </EmptyState>
    );
  const tracked = capture.positions.find((p) => p.address === address);
  const report = whaleReport();
  const whale =
    report && (!tracked || report.head.last >= capture.block)
      ? report.rows.find((r) => r.address === address)
      : undefined;
  const census = readCensus();
  const published =
    census &&
    census.head.time >= (whale?.position && report ? report.head.time : tracked ? capture.timestamp : 0)
      ? censusPage({ q: address }, {})
      : null;
  const fallback =
    census && published?.block === census.head.last && published.rows[0]?.address === address
      ? published.rows[0]
      : undefined;
  const position = fallback ?? whale?.position ?? tracked;
  const ledger = ledgerSafe(address);
  const stored = ledger ?? localActivity(address);
  const since = ledger ? origin(ledger.head) : undefined;
  const windows = tracked ? [...capture.windows] : [];
  if (stored) {
    const { head } = stored;
    windows.push({
      fromBlock: head.first,
      toBlock: head.last,
      from: head.time - (head.last - head.first) * 2 - 1,
      to: head.time,
      kinds: [...activityKinds],
    });
  }
  const timestamp =
    fallback && census ? census.head.time : whale?.position && report ? report.head.time : capture.timestamp;
  const events = mergeLending(
    tracked ? safeReceipts(capture, address) : [],
    stored?.events ?? [],
    Math.max(timestamp, stored?.head.time ?? 0),
    since,
  );
  const history =
    whale && report
      ? whale.series.map(([, debt, health], i) => ({
          timestamp: report.head.time - (report.days - i) * 86400,
          debt,
          health,
        }))
      : tracked
        ? safeSeries(capture, address)
        : [];
  const base = Math.max(capture.block, stored?.head.last ?? 0);

  return (
    <>
      <SafeProfile
        key={address}
        address={address}
        snapshot={{
          verified: fallback || tracked || whale ? true : indexedAccount(address),
          since,
          activityEnd: ledger?.head.time,
          activityReserves: ledger ? marketHistory()?.reserves : undefined,
          position,
          events,
          history,
          base,
          block:
            fallback && census
              ? census.head.last
              : whale?.position && report
                ? report.head.last
                : capture.block,
          timestamp,
          windows,
          reserves:
            fallback && census
              ? census.reserves
              : whale?.position && report
                ? report.reserves
                : capture.reserves,
        }}
      />
    </>
  );
}
