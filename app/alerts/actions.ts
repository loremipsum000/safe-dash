"use server";

import { revalidatePath } from "next/cache";
import { isAlertRule } from "@/lib/alert-rules";
import { requestAlerts, persistWatches } from "../preferences";
import { LabelError } from "@/lib/labels";
import { parseAddress } from "@/lib/domain";
import { verifiedSafe } from "@/lib/verified";

export type WatchResult = { message: string; error: boolean } | null;

export async function saveWatch(_previous: WatchResult, formData: FormData): Promise<WatchResult> {
  const safe = parseAddress(String(formData.get("safe") ?? ""));
  if (!safe) return { message: "Enter a full Safe address.", error: true };
  const rules = formData.getAll("rule").filter(isAlertRule);
  if (!rules.length) return { message: "Choose at least one event.", error: true };
  const db = await requestAlerts();
  try {
    if (!db.watches().some((row) => row.safe === safe) && !(await verifiedSafe(safe))) {
      return { message: "Choose a verified Safe from the monitor.", error: true };
    }
    db.replaceRules(safe, rules, Math.ceil(Date.now() / 1000));
    await persistWatches(db);
  } catch (error) {
    if (error instanceof LabelError) return { message: error.message, error: true };
    return { message: "Couldn’t save this watch. Try again.", error: true };
  } finally {
    db.close();
  }
  revalidatePath("/notifications");
  return { message: "Watchlist saved.", error: false };
}

export async function removeWatch(formData: FormData) {
  const safe = parseAddress(String(formData.get("safe") ?? ""));
  if (!safe) return;
  const db = await requestAlerts();
  try {
    db.replaceRules(safe, [], 0);
    await persistWatches(db);
  } finally {
    db.close();
  }
  revalidatePath("/notifications");
}
