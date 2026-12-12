"use server";

import { parseAddress } from "@/lib/domain";
import { requestBook } from "./preferences";
import { storeLabel, pinLabel, groupLabels, LabelError } from "@/lib/labels";
import { verifiedSafe } from "@/lib/verified";

export async function saveLabel(address: string, label: string, group: string) {
  const safe = parseAddress(address);
  if (!safe) return "Enter a valid Safe address.";
  if (typeof label !== "string" || label.trim().length > 32 || /[\p{Cc}\p{Cf}]/u.test(label))
    return "Use up to 32 visible characters.";
  try {
    if (label.trim() && !(await verifiedSafe(safe))) return "This address isn’t an ether.fi Safe.";
    return await requestBook((db) => storeLabel(safe, label, db, group));
  } catch (error) {
    if (error instanceof LabelError) return error.message;
    return "Couldn’t save the label. Try again.";
  }
}

export async function setPin(address: string, pin: boolean) {
  const safe = parseAddress(address);
  if (!safe || typeof pin !== "boolean") return "Invalid Safe.";
  try {
    return await requestBook((db) => pinLabel(safe, pin, db));
  } catch (error) {
    return error instanceof LabelError ? error.message : "Could not update pin.";
  }
}

export async function setLabelGroup(addresses: string[], group: string) {
  if (
    !Array.isArray(addresses) ||
    !addresses.length ||
    addresses.some((a) => typeof a !== "string" || !parseAddress(a))
  )
    return "Choose at least one labelled Safe.";
  try {
    return await requestBook((db) => groupLabels(addresses, group, db));
  } catch (error) {
    return error instanceof LabelError ? error.message : "Could not save group.";
  }
}
