"use client";

import { useState, useTransition } from "react";
import { fmtLocalDate } from "@/lib/date-utils";
import type { CreditReminderHold } from "@/lib/credit-report-reminder";
import {
  markCreditReminderDone,
  resumeCreditReminder,
  snoozeCreditReminder,
} from "@/lib/credit-report-reminder-actions";

// The "Credit report still needed" note at the top of the Credit Report page
// (CreditReportView), with "Remind me later" (pick a day) and "Mark done" (quiet
// for the rest of the month). Either one also hides the sidebar badge and the
// bell alert. While one is on, a small grey line says so, with Undo.
//
// The note goes away by itself once each missing person has a report or a
// logged score for this month — that rule lives in lib/credit-report-reminder.ts.

const BTN =
  "text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-foreground hover:bg-surface transition-colors shadow-sm disabled:opacity-50";

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function CreditReminderNote({
  today,
  names,
  hold,
}: {
  /** Pacific "YYYY-MM-DD". */
  today: string;
  /** "Chris and Jamie" / "Jamie". */
  names: string;
  hold: CreditReminderHold | null;
}) {
  const [picking, setPicking] = useState(false);
  const [until, setUntil] = useState(() => addDays(today, 7));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const month = fmtLocalDate(`${today.slice(0, 7)}-01`, { month: "long", year: "numeric" });

  function run(action: () => Promise<{ error?: string }>) {
    setError(null);
    startTransition(async () => {
      const r = await action().catch(() => ({ error: "Couldn't save. Try again." }));
      if (r.error) {
        setError(r.error);
        return;
      }
      setPicking(false);
      // The sidebar's Credit Report badge and the bell follow along.
      window.dispatchEvent(new Event("money-alerts:refresh"));
    });
  }

  if (hold) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span>
          {hold.kind === "snooze"
            ? `Credit report reminder for ${names} is snoozed until ${fmtLocalDate(hold.until, {
                weekday: "short",
                month: "short",
                day: "numeric",
                year: "numeric",
              })}.`
            : `Credit report reminder for ${names} is marked done for ${month}.`}
        </span>
        <button
          type="button"
          onClick={() => run(resumeCreditReminder)}
          disabled={pending}
          className="font-semibold text-accent hover:underline disabled:opacity-50"
        >
          {pending ? "Turning it back on…" : "Undo"}
        </button>
        {error && <span className="text-red-600">{error}</span>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-sm text-amber-800">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p>
          <span className="font-semibold">
            Credit report still needed for {month}: {names}.
          </span>{" "}
          Import each one with Import CR while viewing that person, or use Log score.
        </p>
        {!picking && (
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={() => setPicking(true)} disabled={pending} className={BTN}>
              Remind me later
            </button>
            <button type="button" onClick={() => run(markCreditReminderDone)} disabled={pending} className={BTN}>
              {pending ? "Saving…" : "Mark done"}
            </button>
          </div>
        )}
      </div>

      {picking && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <label htmlFor="credit-reminder-until" className="text-xs font-medium">
            Remind me on
          </label>
          <input
            id="credit-reminder-until"
            type="date"
            min={addDays(today, 1)}
            value={until}
            onChange={(e) => setUntil(e.target.value)}
            className="bg-card border border-border rounded-lg px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400"
          />
          <button
            type="button"
            onClick={() => run(() => snoozeCreditReminder(until))}
            disabled={pending || !until}
            className={BTN}
          >
            {pending ? "Saving…" : "Snooze"}
          </button>
          <button type="button" onClick={() => setPicking(false)} disabled={pending} className={BTN}>
            Cancel
          </button>
        </div>
      )}

      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
    </div>
  );
}
