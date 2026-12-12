import { ArrowDownMdIcon } from "@loremipsum000/iconography/icons/ArrowDownMdIcon";
import { ArrowUndoDownLeftIcon } from "@loremipsum000/iconography/icons/ArrowUndoDownLeftIcon";
import { ArrowUpMdIcon } from "@loremipsum000/iconography/icons/ArrowUpMdIcon";
import { ArrowUpRightMdIcon } from "@loremipsum000/iconography/icons/ArrowUpRightMdIcon";
import { OctagonWarningIcon } from "@loremipsum000/iconography/icons/OctagonWarningIcon";
import type { ActivityKind } from "@/lib/types";

const actionIcons = {
  supply: ArrowDownMdIcon,
  borrow: ArrowUpRightMdIcon,
  repay: ArrowUndoDownLeftIcon,
  withdraw: ArrowUpMdIcon,
  liquidation: OctagonWarningIcon,
} satisfies Record<ActivityKind, typeof ArrowDownMdIcon>;

export function ActionIcon({ kind }: { kind: ActivityKind }) {
  const Icon = actionIcons[kind];
  return <Icon size={14} aria-hidden="true" />;
}
