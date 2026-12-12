import { redirect } from "next/navigation";
import { parseAddress } from "@/lib/domain";

export default async function LegacyAlerts({ searchParams }: { searchParams: Promise<{ safe?: string }> }) {
  const { safe } = await searchParams;
  const address = typeof safe === "string" ? parseAddress(safe) : null;
  redirect("/notifications" + (address ? "?safe=" + address : ""));
}
