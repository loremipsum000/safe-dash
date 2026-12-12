import { redirect } from "next/navigation";

export default async function LegacyWhales({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = new URLSearchParams({ view: "balances" });
  const params = await searchParams;
  for (const key of ["scope", "q", "days", "sort", "dir", "page"]) {
    const value = params[key];
    if (typeof value === "string") next.set(key, value);
  }
  redirect("/activity?" + next + "#accounts");
}
