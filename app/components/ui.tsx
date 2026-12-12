import { ShieldCheck } from "lucide-react";
import { positionLabels, type Risk } from "@/lib/domain";
import { tokenIcons } from "@/lib/token-icons";
import type { Address, Reserve } from "@/lib/types";

export function RiskBadge({ risk }: { risk: Risk }) {
  return (
    <span className={"risk-badge risk-" + risk}>
      {risk === "above" ? <ShieldCheck size={13} aria-hidden="true" /> : <span aria-hidden="true" />}
      {positionLabels[risk]}
    </span>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {children && <div>{children}</div>}
    </div>
  );
}

export function AssetIcon({ reserve }: { reserve: Reserve | undefined }) {
  if (!reserve) return null;
  const file = tokenIcons[reserve.address.toLowerCase() as Address];
  if (file)
    return (
      <img
        className="asset-icon"
        src={"/tokens/" + file}
        alt=""
        width={24}
        height={24}
        loading="lazy"
        decoding="async"
      />
    );
  return (
    <span className="asset-icon asset-icon-fallback" aria-hidden="true">
      {Array.from(reserve.symbol).slice(0, 2).join("")}
    </span>
  );
}
