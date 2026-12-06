"use client";

import { useUndo } from "@/lib/undo-context";

export function UndoStackButton() {
  const { stack, undoTop } = useUndo();
  // Pending (reserved-but-unsettled) slots are skipped by undoTop, so they must
  // not be counted or labelled here.
  const undoable = stack.filter((e) => !e.pending);
  const count = undoable.length;
  const disabled = count === 0;
  const topLabel = undoable[count - 1]?.label;
  const title = disabled
    ? "Nothing to undo"
    : count === 1
      ? `Undo: ${topLabel}`
      : `Undo: ${topLabel} (${count} total — click again to keep undoing)`;

  return (
    <button
      type="button"
      onClick={undoTop}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={`relative px-2 py-1 rounded-md border text-xs font-medium transition-colors shrink-0 flex items-center gap-1 ${
        disabled
          ? "border-border bg-card text-faint cursor-not-allowed"
          : "border-pos/30 bg-pos/10 text-pos hover:bg-pos/10"
      }`}
    >
      <svg
        className="w-3.5 h-3.5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9 14L4 9l5-5" />
        <path d="M4 9h11a5 5 0 0 1 5 5v0a5 5 0 0 1-5 5H9" />
      </svg>
      {count > 0 && (
        <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-[10px] font-semibold text-white tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
}