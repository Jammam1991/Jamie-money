"use client";

import { useState } from "react";

type Row = { name: string; kind: "asset" | "debt"; amount: number; owner: string };

function fmt(n: number) {
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

/**
 * One account and its balance.
 *
 * The card is full-bleed, so on a desktop these rows are ~2,000px wide and the
 * name and the number sit at opposite ends of the screen with nothing between
 * them — you lose your place between "Chris Personal Loan to Business
 * (Transfers)" and the figure it belongs to. A dotted leader carries the eye
 * across, the way a table of contents does; the row also lifts on hover and
 * gets real vertical rhythm so neighbouring rows stop crowding each other.
 *
 * Deliberately not zebra striping: alternating fills read as a data table and
 * fight the flat surfaces the rest of the app is built from.
 */
function AccountRow({ row, positive }: { row: Row; positive: boolean }) {
  return (
    <div className="flex items-baseline gap-2 py-1.5 px-2 -mx-2 rounded-lg hover:bg-surface transition-colors">
      {/* flex-1 on a phone: no leader there (the row is narrow enough to read
          straight across), so the name takes the slack and WRAPS rather than
          losing its tail to an ellipsis. From `sm` up it is content-sized and
          shrinkable, leaving the rest of the row to the leader. The title
          attribute keeps the full name reachable when it does get cut. */}
      <span
        className="text-sm text-muted min-w-0 flex-1 sm:flex-[0_1_auto] sm:truncate"
        title={row.name}
      >
        {row.name}
        {row.owner === "joint" && (
          <span className="ml-1 text-[10px] text-faint font-medium">JOINT</span>
        )}
      </span>
      {/* The leader itself: a dotted bottom border on a flexible spacer,
          centred on the row. Hidden from assistive tech — it is pure connective
          tissue, and a screen reader already reads the pair in order. */}
      <span
        className="hidden sm:block flex-1 min-w-[0.75rem] self-center border-b border-dotted border-border"
        aria-hidden
      />
      <span
        className={`text-sm tabular-nums font-medium shrink-0 ${positive ? "text-pos" : "text-neg"}`}
      >
        {row.amount < 0 ? "-" : ""}${fmt(Math.abs(row.amount))}
      </span>
    </div>
  );
}

export function NetWorthDetails({
  assets,
  debts,
  totalAssets,
  totalDebts,
}: {
  assets: Row[];
  debts: Row[];
  totalAssets: number;
  totalDebts: number;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-xs text-muted hover:text-foreground flex items-center gap-1.5 mt-0.5 transition-colors focus:outline-none"
      >
        <span>View all accounts</span>
        <svg
          className={`w-3 h-3 transition-transform ${open ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2.5}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="mt-4 space-y-4 border-t border-border pt-4">
          {assets.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1.5">
                Assets · <span className="tabular-nums">{totalAssets < 0 ? "-" : ""}${fmt(Math.abs(totalAssets))}</span>
              </p>
              <div>
                {assets.map((r, i) => (
                  <AccountRow key={i} row={r} positive />
                ))}
              </div>
            </div>
          )}

          {debts.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1.5">
                Debts · <span className="tabular-nums">{totalDebts < 0 ? "-" : ""}${fmt(Math.abs(totalDebts))}</span>
              </p>
              <div>
                {debts.map((r, i) => (
                  <AccountRow key={i} row={r} positive={false} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
