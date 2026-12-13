import { operatorAccess, isLoopback } from "@/lib/operator";
import { cookies, headers } from "next/headers";
import type { DatabaseSync } from "node:sqlite";
import { openAlerts } from "@/lib/alerts-store";
import { LabelError, readLabelBook } from "@/lib/labels";
import { snapshotMode } from "@/lib/runtime";
import {
  browserLabels,
  browserWatches,
  encodeLabels,
  encodeWatches,
  preferenceLimit,
  publishedLabels,
} from "@/lib/snapshot-preferences";

const defaults = snapshotMode ? publishedLabels(process.env.MONITOR_DEFAULT_LABELS) : undefined;
const labels = "monitor-labels";
const watches = "monitor-watches";

async function requireOperator() {
  if (!snapshotMode && !operatorAccess(await headers())) throw new LabelError("Operator sign-in required.");
}

async function save(name: string, value: string) {
  if (value.length > preferenceLimit) throw new LabelError("Browser storage full. Remove an item first.");
  (await cookies()).set(name, value, {
    httpOnly: true,
    sameSite: "lax",
    secure:
      process.env.VERCEL === "1" ||
      process.env.SECURE_COOKIES === "1" ||
      !isLoopback((await headers()).get("host")),
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export async function requestBook(change?: (db?: DatabaseSync) => void) {
  await requireOperator();
  const value = snapshotMode ? (await cookies()).get(labels)?.value : undefined;
  if (!value && !change && defaults) return defaults;
  const db = snapshotMode ? browserLabels(value, defaults) : undefined;
  try {
    change?.(db);
    const book = readLabelBook(db);
    if (db && change) await save(labels, encodeLabels(book, defaults));
    return book;
  } finally {
    db?.close();
  }
}
export async function requestLabels() {
  return (await requestBook()).labels;
}
export async function requestAlerts() {
  await requireOperator();
  return snapshotMode ? browserWatches((await cookies()).get(watches)?.value) : openAlerts();
}
export async function persistWatches(db: ReturnType<typeof openAlerts>) {
  if (snapshotMode) await save(watches, encodeWatches(db));
}
