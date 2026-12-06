"use client";

import { useOptimistic, useTransition } from "react";
import { saveRecurringNextDate } from "@/app/personal/recurring/actions";
import type { RecurringSide } from "@/lib/recurring-side";

function fmtDate(iso: string) {
  const [, , d] = iso.split("-").map(Number);
  const day = d ?? 1;
  const v = day % 100;
  const suffix = ["th", "st", "nd", "rd"][(v - 20) % 10] || ["th", "st", "nd", "rd"][v] || "th";
  return `${day}${suffix}`;
}

export function SetNextDateCell({
  recurringKey,
  side = "personal",
  dueDate,
  overrideDate,
}: {
  recurringKey: string;
  /** Each side keeps its own dates (lib/recurring-side.ts). */
  side?: RecurringSide;
  dueDate: string;
  overrideDate: string | null;
}) {
  const [optimisticOverride, setOptimisticOverride] = useOptimistic(overrideDate);
  const [, startTransition] = useTransition();

  const displayDate = optimisticOverride ?? dueDate;
  const isOverridden = optimisticOverride !== null;

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    const newOverride = val && val !== dueDate ? val : null;
    setOptimisticOverride(newOverride);
    startTransition(async () => {
      await saveRecurringNextDate(recurringKey, newOverride, side);
    });
  }

  function handleClear(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setOptimisticOverride(null);
    startTransition(async () => {
      await saveRecurringNextDate(recurringKey, null, side);
    });
  }

  return (
    <div className="inline-flex items-center gap-1 justify-end">
      {/* Overlay the real date input over the visual pill so the browser's
          native click → picker works reliably on every row. Deliberately NOT a
          <label>: a label re-forwards the click to the input it wraps, which
          re-opens (and so instantly closes) the picker on the first click. */}
      <div
        title="Click to set due date"
        className={`relative inline-flex items-center gap-1 text-xs tabular-nums whitespace-nowrap cursor-pointer rounded px-1.5 py-0.5 transition-colors ${
          isOverridden
            ? "text-warn font-semibold bg-warn/10 hover:bg-warn/10"
            : "text-muted hover:text-foreground hover:bg-surface"
        }`}
      >
        <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path strokeLinecap="round" d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        {fmtDate(displayDate)}
        <input
          type="date"
          value={displayDate}
          onChange={handleChange}
          onClick={(e) => {
            // Open the calendar on a click anywhere in the pill, not just on
            // the (invisible) calendar indicator at the right edge.
            try { (e.currentTarget as HTMLInputElement).showPicker(); } catch {}
          }}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
          tabIndex={-1}
        />
      </div>
      {isOverridden && (
        <button
          type="button"
          onClick={handleClear}
          className="text-[10px] text-faint hover:text-neg leading-none shrink-0 touch-manipulation"
          title="Clear date override"
        >
          ×
        </button>
      )}
    </div>
  );
}