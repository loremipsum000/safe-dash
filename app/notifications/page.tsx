import { readCensus, censusPage } from "@/lib/census";
import { factorySnapshot } from "@/lib/market-history";
import { rankPositions } from "@/lib/domain";
import type { AlertRule } from "@/lib/alert-rules";
import type { Address } from "@/lib/types";
import { readCapture } from "@/lib/store";
import { pageOfNotices } from "@/lib/feed";
import { whaleReport } from "@/lib/whale-store";
import { requestAlerts, requestLabels } from "@/app/preferences";
import { noticeSource } from "@/lib/notice-source";
import { AlertSettings } from "../alerts/settings";
import { Feed } from "./feed";

export const metadata = { title: "Notifications" };
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const capture = readCapture();
  const db = await requestAlerts();
  const watchlist = new Map<Address, AlertRule[]>();
  let status;
  try {
    status = db.status();
    for (const { safe, rule } of db.watches()) {
      const current = watchlist.get(safe) ?? [];
      current.push(rule);
      watchlist.set(safe, current);
    }
  } finally {
    db.close();
  }
  const watched = [...watchlist.keys()];
  const census = readCensus();
  const suggestions = census ? censusPage({}, {}).rows : rankPositions(capture.positions);
  const addresses = [...new Set([...watched, ...suggestions.map((p) => p.address)])];
  const telegramConfigured = Boolean(
    process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID && process.env.OPTIMISM_RPC_URL,
  );
  const workerRunning = status.heartbeat > Date.now() / 1000 - 90;
  const statusLabel = !telegramConfigured
    ? "Setup required"
    : !workerRunning
      ? "Worker offline"
      : status.error
        ? "Retrying"
        : "Monitoring";
  const message = !telegramConfigured
    ? "Configure a Telegram bot and team chat to deliver watchlist alerts."
    : !workerRunning
      ? "Start the alerts worker to deliver notifications."
      : status.error;
  const report = whaleReport();
  const source = noticeSource(capture, report, census);
  const feed = pageOfNotices(source, params, watched, await requestLabels());
  return (
    <>
      <Feed
        settings={
          <AlertSettings
            watchlist={watchlist}
            addresses={addresses}
            registryBlock={census?.head.last}
            statusLabel={statusLabel}
            message={message}
          />
        }
        {...feed}
        marketSince={census?.since ?? census?.head.time}
        watched={watched}
        reserves={report?.reserves ?? capture.reserves}
        tracked={factorySnapshot()?.total ?? report?.verified ?? capture.positions.length}
        observations={report?.rows.length ?? capture.positions.length}
      />
    </>
  );
}
