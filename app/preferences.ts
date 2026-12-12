import { cookies } from "next/headers";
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
} from "@/lib/snapshot-preferences";

const labels = "monitor-labels";
const watches = "monitor-watches";

async function save(name: string, value: string) {
  if (value.length > preferenceLimit) throw new LabelError("Browser storage full. Remove an item first.");
  (await cookies()).set(name, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.VERCEL === "1",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export async function requestBook(change?: (db?: DatabaseSync) => void) {
  const db = snapshotMode ? browserLabels((await cookies()).get(labels)?.value) : undefined;
  try {
    change?.(db);
    const book = readLabelBook(db);
    if (db && change) await save(labels, encodeLabels(book));
    return book;
  } finally {
    db?.close();
  }
}
export async function requestLabels() {
  return (await requestBook()).labels;
}
export async function requestAlerts() {
  return snapshotMode ? browserWatches((await cookies()).get(watches)?.value) : openAlerts();
}
export async function persistWatches(db: ReturnType<typeof openAlerts>) {
  if (snapshotMode) await save(watches, encodeWatches(db));
}
