"use client";

import { HoverTip } from "@/components/HoverTip";

// Provenance marker for rows that came out of the Mint backup
// (`created_via = 'mint-import'`) instead of a bank feed, a statement import or
// a hand entry. Those rows are Mint's own record of a charge — there is no bank
// feed behind them to re-check against, and for the pre-2019 years Mint is the
// only record that exists. Green "M", sized to sit beside the S / →B badges.
export function MintBadge() {
  return (
    <HoverTip
      text="From Mint — imported from the Mint backup, not a bank feed or statement. Mint is the only record of this charge."
      className="inline-flex shrink-0 cursor-help"
    >
      <span
        aria-label="From Mint"
        className="text-[9px] font-bold px-1 py-0.5 rounded bg-pos/15 text-pos border border-pos/30 uppercase tracking-wide leading-none"
      >
        M
      </span>
    </HoverTip>
  );
}
