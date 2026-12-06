"use client";

import { PNL_BRIDGE_ANCHOR } from "@/components/PnlBridgeCard";

// The ⓘ that sits on a P&L tile.
//
// Chris kept asking why the same year reads three different ways across the
// Budget screen, the Reports screen and jamie-money. The answer already
// existed — lib/pnl-bridge.ts renders the whole ladder — it was just parked at
// the bottom of the page where nobody looked. This is the signpost.
//
// A LINK to the ladder's anchor, not a per-tile popover: one explanation that
// both screens already share beats five little ones that can drift out of
// agreement with it. The card opens itself when targeted (see PnlBridgeCard),
// so a click lands on the open ladder, not a collapsed row.
//
// `onClick` is for hosts that already render the ladder inline right below the
// tiles — there the anchor jump is pointless and toggling in place is better.
export function PnlInfoDot({
  label,
  onClick,
}: {
  /** Names the tile in the accessible label — "how is Expenses worked out?" */
  label: string;
  onClick?: () => void;
}) {
  const className =
    "shrink-0 inline-flex h-4 w-4 items-center justify-center rounded-full border border-border text-[9px] font-bold leading-none text-faint transition-colors hover:border-accent hover:text-accent";
  const title = `How ${label} is worked out`;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className} title={title} aria-label={title}>
        i
      </button>
    );
  }

  return (
    <a href={`#${PNL_BRIDGE_ANCHOR}`} className={className} title={title} aria-label={title}>
      i
    </a>
  );
}
