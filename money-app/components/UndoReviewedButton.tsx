"use client";

import { useUndo } from "@/lib/undo-context";

/** Undo kind tagged on every "marked reviewed" entry (Personal and Business). */
export const REVIEWED_UNDO_KIND = "reviewed";
const SHOWN = 5;

/**
 * Transactions-header button that walks back your most recent "marked
 * reviewed" taps, newest first — up to the last five. Other actions on the
 * undo stack (categorising, flagging…) are skipped, so a stray edit in between
 * doesn't stand in the way of un-reviewing the row you meant.
 */
export function UndoReviewedButton() {
  const { stack, undoLatestOfKind } = useUndo();
  const count = Math.min(
    SHOWN,
    stack.filter((e) => !e.pending && e.kind === REVIEWED_UNDO_KIND).length,
  );
  if (count === 0) return null;

  const title = `Undo your last reviewed mark (${count} you can undo)`;
  return (
    <button
      type="button"
      onClick={() => void undoLatestOfKind(REVIEWED_UNDO_KIND).catch(() => {})}
      title={title}
      aria-label={title}
      className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-pos/30 bg-pos/10 text-pos text-[11px] font-semibold leading-none hover:bg-pos/20 transition-colors"
    >
      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M3 10h10a5 5 0 010 10h-3M3 10l4-4M3 10l4 4" />
      </svg>
      Undo
      <span className="tabular-nums">{count}</span>
    </button>
  );
}
