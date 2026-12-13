import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { alertCycle } from "../lib/alert-poll.ts";
import { openAlerts } from "../lib/alerts-store.ts";
import { optimismClient } from "../lib/chain.ts";

if (existsSync(".env.local")) loadEnvFile(".env.local");
const token = process.env.TELEGRAM_BOT_TOKEN;
const chat = process.env.TELEGRAM_CHAT_ID;
if (
  !token ||
  !/^\d+:[A-Za-z0-9_-]+$/.test(token) ||
  !chat ||
  !/^(-?\d+|@[A-Za-z0-9_]+)$/.test(chat) ||
  !process.env.OPTIMISM_RPC_URL
) {
  console.error("Set OPTIMISM_RPC_URL, TELEGRAM_BOT_TOKEN, and TELEGRAM_CHAT_ID in .env.local.");
  process.exit(1);
}

const POLL_MS = 12_000;
const now = () => Math.floor(Date.now() / 1000);
type AlertStore = ReturnType<typeof openAlerts>;

async function deliver(db: AlertStore, botToken: string, chatId: string): Promise<string | null> {
  const message = db.claim(now());
  if (!message) return null;
  let wait = Math.min(900, 2 ** Math.min(message.attempts, 9) * 10);
  try {
    const response = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message.text,
        link_preview_options: { is_disabled: true },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const result = (await response.json()) as { ok?: boolean; parameters?: { retry_after?: number } };
    if (response.ok && result.ok) {
      db.delivered(message.id, now());
      return null;
    }
    if (response.status === 429 && result.parameters?.retry_after)
      wait = Math.max(wait, result.parameters.retry_after);
  } catch {
    // Transport failures are retried without logging the bot URL.
  }
  db.retry(message.id, now() + wait);
  return "Telegram delivery failed. Pending alerts will retry.";
}

async function main(botToken: string, chatId: string) {
  const client = optimismClient();
  if ((await client.getChainId()) !== 10) {
    console.error("Configure an OP Mainnet RPC with chain ID 10.");
    process.exitCode = 1;
    return;
  }
  const db = openAlerts();
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  console.log("Watching Optimism and delivering alerts to the configured Telegram chat.");
  try {
    while (!stopping) {
      const error = await alertCycle(client, db, async () =>
        stopping ? null : deliver(db, botToken, chatId),
      );
      if (!stopping) {
        db.heartbeat(now(), error);
        await delay(POLL_MS);
      }
    }
  } finally {
    db.close();
  }
}

main(token, chat).catch(() => {
  console.error("The alerts worker could not start. Check the RPC and Telegram settings.");
  process.exitCode = 1;
});
