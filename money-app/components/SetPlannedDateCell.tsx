"use client";

import { useOptimistic, useTransition } from "react";
import { saveRecurringPlannedDate } from "@/app/personal/recurring/actions";
import type { RecurringSide } from "@/lib/recurring-side";

// Full month + day, e.g. "Jul 17" — unlike the Due column which shows only the
// day-of-month. Parsed from the ISO parts directly so there's no timezone shift.
function fmtMonthDay(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function SetPlannedDateCell({
  recurringKey,
  side = "personal",
  autoDate,
  overrideDate,
}: {
  recurringKey: string;
  /** Each side keeps its own dates (lib/recurring-side.ts). */
  side?: RecurringSide;
  /** Auto-planned next payment date (computed from cadence + last paid). */
  autoDate: string;
  /** User-set override, or null when following the auto date. */
  overrideDate: string | null;
}) {
  const [optimisticOverride, setOptimisticOverride] = useOptimistic(overrideDate);
  const [, startTransition] = useTransition();

  const displayDate = optimisticOverride ?? autoDate;
  const isOverridden = optimisticOverride !== null;

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    const newOverride = val && val !== autoDate ? val : null;
    setOptimisticOverride(newOverride);
    startTransition(async () => {
      await saveRecurringPlannedDate(recurringKey, newOverride, side);
    });
  }

  function handleClear(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setOptimisticOverride(null);
    startTransition(async () => {
      await saveRecurringPlannedDate(recurringKey, null, side);
    });
  }

  return (
    <div className="inline-flex items-center gap-1 justify-end">
      {/* Overlay a real date input over the visual pill so the browser's native
          click → picker works reliably on every row. Deliberately NOT a
          <label>: a label re-forwards the click to the input it wraps, which
          re-opens (and so instantly closes) the picker on the first click. */}
      <div
        title="Click to set the next planned payment date"
        className={`relative inline-flex items-center gap-1 text-xs tabular-nums whitespace-nowrap cursor-pointer rounded px-1.5 py-0.5 transition-colors ${
          isOverridden
            ? "text-accent font-semibold bg-accent/10 hover:bg-accent/10"
            : "text-muted hover:text-foreground hover:bg-surface"
        }`}
      >
        <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path strokeLinecap="round" d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        {fmtMonthDay(displayDate)}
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
          title="Clear planned-date override"
        >
          ×
        </button>
      )}
    </div>
  );
}
