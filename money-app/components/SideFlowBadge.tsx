"use client";

import { HoverTip } from "@/components/HoverTip";

type Side = "business" | "personal";
type Direction = "to" | "from";

const SIDE_META: Record<Side, { letter: string; label: string; classes: string }> = {
  business: {
    letter: "B",
    label: "Business",
    // Blue = the Business side of the books.
    classes: "bg-blue-500/15 text-blue-700 border-blue-500/30",
  },
  personal: {
    letter: "P",
    label: "Personal",
    // Emerald = the Personal side of the books.
    classes: "bg-emerald-500/15 text-emerald-700 border-emerald-500/30",
  },
};

// Compact directional indicator shown on a transaction row when the row links
// to the *other* side of the books. The letter (B/P) and its color name that
// other side; the arrow encodes the direction of travel relative to the view
// you're currently in:
//
//   direction="to"   →B / →P   arrow points AT the letter   (sent TO that side)
//   direction="from" ←B / ←P   arrow points AWAY from it    (came FROM that side)
//
// So on the Personal list, a charge you pushed to the business reads "→ B", and
// a business-card personal charge that landed here reads "← B". On the Business
// list, a distribution to yourself reads "→ P".
export function SideFlowBadge({
  side,
  direction,
  tip,
  // `pending` = the row is TAGGED for the other side but no mirror entry backs
  // it, so nothing has actually been booked over there from this row. The solid
  // badge used to render for tag-only rows too (it ORs a `/^Boxing RX:/` regex
  // with the real signal), which read as "already sent" — an Anthropic $100 on
  // 2026-08-03 wore the badge while missing from August business expenses
  // entirely. Dashed + dimmed keeps the link visible without claiming it landed.
  pending = false,
}: {
  side: Side;
  direction: Direction;
  tip?: string;
  pending?: boolean;
}) {
  const meta = SIDE_META[side];
  const toSide = direction === "to";
  const defaultTip = pending
    ? `Tagged for ${meta.label} but not booked from this row — no matching entry exists on the ${meta.label} side yet.`
    : toSide
    ? `Sent to ${meta.label} — this also counts on the ${meta.label} side.`
    : `Came from ${meta.label} — it originated on the ${meta.label} side.`;
  const aria = pending
    ? `Tagged for ${meta.label}, not booked`
    : toSide
    ? `Sent to ${meta.label}`
    : `From ${meta.label}`;

  return (
    <HoverTip text={tip ?? defaultTip} className="inline-flex shrink-0 cursor-help">
      <span
        aria-label={aria}
        className={`inline-flex items-center gap-0.5 rounded border px-1 py-0.5 text-[9px] font-bold uppercase leading-none tracking-wide ${
          pending ? "border-dashed bg-transparent text-faint border-faint/50" : meta.classes
        }`}
      >
        <svg
          viewBox="0 0 16 16"
          // Base arrow points right (→). For "from" we flip it horizontally so
          // the head points away from the letter (←), reading as "came from".
          className={`h-2.5 w-2.5 ${toSide ? "" : "-scale-x-100"}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M2 8h10M8 4l4 4-4 4" />
        </svg>
        <span>{meta.letter}</span>
      </span>
    </HoverTip>
  );
}
