"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { useKeyboardOffset } from "@/lib/useKeyboardOffset";

export type PnlMarkPatch = {
  /** Whole transaction was a mistake. */
  full: boolean;
  /** Dollars of it that were a mistake. Ignored when `full`. */
  partial: number | null;
  /** "Remove from P&L" — what the Slim view drops. */
  hidden: boolean;
};

const fmtUsd = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD" });

/**
 * The one place a transaction's P&L marks get set outside the detail page —
 * shared by the transactions-list swipe action and the General Ledger row
 * button so both offer exactly the same choices. See lib/pnl-lens.ts.
 *
 * Purely a form: it reports a patch through `onSave` and never touches the DB
 * itself, so each caller keeps its own optimistic state and undo entry.
 */
export function PnlMarkSheet({
  title,
  total,
  currentFull,
  currentAmount,
  currentHidden,
  onClose,
  onSave,
}: {
  /** Optional payee line, shown above the amount. */
  title?: string | null;
  /** Transaction total — the slider's upper bound. */
  total: number | null;
  currentFull: boolean;
  currentAmount: number | null;
  currentHidden: boolean;
  onClose: () => void;
  onSave: (next: PnlMarkPatch) => void;
}) {
  const keyboardOffset = useKeyboardOffset();
  // The slider needs an upper bound. With no transaction total (the column is
  // nullable) fall back to any existing mark, then to $1,000, so the sheet
  // still works instead of collapsing to a zero-width track.
  const max = total && total > 0 ? total : (currentAmount ?? 0) > 0 ? currentAmount! : 1000;
  const step = max > 100 ? 1 : 0.01;
  // Hiding a line from the P&L is a whole-transaction call, so a hidden row
  // starts the slider at 100% — same as an explicit "ALL a mistake" mark.
  const initial =
    currentFull || currentHidden
      ? max
      : currentAmount != null && currentAmount > 0
        ? Math.min(currentAmount, max)
        : 0;
  const [partial, setPartial] = useState<number>(initial);
  const [draft, setDraft] = useState<string>(initial > 0 ? String(initial) : "");
  // No local copy of the Slim flag: callers update their own state optimistically
  // and roll it back if the save fails, so reading the prop keeps the toggle
  // honest in both directions.
  const hidden = currentHidden;

  // Position lives in classes (not inline) so the desktop breakpoint can
  // narrow and centre the panel — an inline left/right would beat the class.
  const sheetStyle: React.CSSProperties = {
    bottom: keyboardOffset,
    maxHeight: `calc(100dvh - ${keyboardOffset}px - 24px)`,
    zIndex: 70,
  };

  function setBoth(v: number) {
    const clamped = Math.min(Math.max(0, Math.round(v * 100) / 100), max);
    setPartial(clamped);
    setDraft(clamped > 0 ? String(clamped) : "");
  }

  function commitDraft() {
    const parsed = Number(draft.replace(/[^0-9.]/g, ""));
    setBoth(Number.isFinite(parsed) ? parsed : 0);
  }

  const hasMark = currentFull || (currentAmount ?? 0) > 0;
  const pct = max > 0 ? Math.round((partial / max) * 100) : 0;

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[65] bg-black/40" onClick={onClose} aria-hidden="true" />
      <div
        style={sheetStyle}
        className="fixed left-0 right-0 sm:left-1/2 sm:right-auto sm:w-[34rem] sm:-translate-x-1/2 bg-card rounded-t-2xl shadow-2xl border-t border-border overflow-y-auto"
      >
        <div className="flex justify-center pt-2 pb-1">
          <div className="w-10 h-1 rounded-full bg-surface" aria-hidden="true" />
        </div>
        <div className="px-4 pt-1 pb-2 border-b border-border flex items-baseline justify-between gap-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint truncate">
            {title ? title : "How much was a mistake?"}
          </p>
          {total != null && (
            <p className="text-[11px] text-faint tabular-nums shrink-0">{fmtUsd(total)}</p>
          )}
        </div>

        {/* One tap: the whole thing */}
        <div className="px-4 pt-4">
          <button
            type="button"
            onClick={() => { onSave({ full: true, partial: null, hidden }); onClose(); }}
            className={`w-full py-3.5 rounded-xl border-2 font-bold text-sm transition-colors ${
              currentFull
                ? "border-amber-500 bg-amber-500/20 text-amber-800"
                : "border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20"
            }`}
          >
            ALL a mistake{total != null ? ` — ${fmtUsd(total)}` : ""}
          </button>
        </div>

        {/* …or drag to a partial amount */}
        <div className="px-4 pt-4 pb-1">
          <div className="flex items-baseline justify-between gap-3 mb-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Or part of it</p>
            <p className="text-[11px] text-faint tabular-nums">{pct}%</p>
          </div>
          <input
            type="range"
            min={0}
            max={max}
            step={step}
            value={partial}
            onChange={(e) => setBoth(Number(e.target.value))}
            aria-label="Mistake amount"
            className="w-full h-8 bg-transparent cursor-pointer accent-amber-500"
          />
          <div className="flex items-center gap-2 mt-1">
            <div className="relative flex-1">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-base text-faint">$</span>
              <input
                type="text"
                inputMode="decimal"
                value={draft}
                placeholder="0.00"
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitDraft}
                onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                className="w-full pl-7 pr-3 py-2.5 text-base rounded-xl bg-surface border border-border text-foreground tabular-nums focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
            </div>
            {([0.25, 0.5, 0.75] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setBoth(max * f)}
                className="px-3 py-2.5 rounded-xl bg-surface border border-border text-xs font-semibold text-muted hover:text-foreground"
              >
                {f * 100}%
              </button>
            ))}
          </div>
        </div>

        <div className="px-4 pt-3 pb-3">
          <button
            type="button"
            disabled={partial <= 0}
            onClick={() => { onSave({ full: false, partial, hidden }); onClose(); }}
            className="w-full py-3 rounded-xl bg-amber-500 text-white font-bold text-sm disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Save {partial > 0 ? fmtUsd(partial) : ""}
          </button>
        </div>

        {/* Slim — the other lens, saved by the same buttons above */}
        <div className="px-4 pb-2 border-t border-border pt-3">
          <button
            type="button"
            onClick={() => {
              // Turning "Remove from P&L" on jumps the slider to the full
              // amount; turning it back off leaves whatever was there.
              if (!hidden) setBoth(max);
              onSave({ full: currentFull, partial: currentAmount, hidden: !hidden });
            }}
            className={`w-full flex items-center justify-between gap-3 py-3 px-3.5 rounded-xl border-2 transition-colors ${
              hidden
                ? "border-accent bg-accent/15 text-accent"
                : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            <span className="text-sm font-semibold">Remove from P&amp;L</span>
            <span className="text-[11px] font-medium opacity-80">
              {hidden ? "Hidden in Slim" : "Shown"}
            </span>
          </button>
        </div>

        {hasMark && (
          <div className="px-4 pb-1">
            <button
              type="button"
              onClick={() => { onSave({ full: false, partial: null, hidden }); onClose(); }}
              className="w-full py-2 text-sm text-faint hover:text-muted hover:bg-surface rounded-lg transition-colors"
            >
              Not a mistake — clear
            </button>
          </div>
        )}
        <div className="px-4 pt-1 pb-4">
          <button type="button" onClick={onClose} className="w-full py-2 text-sm font-medium text-muted hover:text-foreground hover:bg-surface rounded-lg">
            Done
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}
