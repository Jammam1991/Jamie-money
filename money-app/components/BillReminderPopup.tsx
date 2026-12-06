"use client";

/**
 * The bill reminder, as something that actually appears rather than a badge you
 * have to notice.
 *
 * It has no schedule of its own: `/api/cron/bill-reminders` writes one
 * `bill_review` notification on the 5th, the 20th and (only when something is
 * still open) at month end, and this shows the unread one the next time Chris
 * opens the app. Dismissing marks it read, so each of the three reminders pops
 * exactly once and then lives on in the bell like any other notification.
 *
 * Mounted inside NotificationBell because that component already polls
 * `/api/notifications/unread-count` every 60s — carrying the reminder on that
 * response costs no extra request.
 *
 * Laid out as figures, not sentences: the month, what's left to pay, how many
 * are past due, and which ones hit credit — each said once.
 */

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { cleanBillName } from "@/lib/cashflow";

export type PendingBillReminder = {
  id: string;
  title: string;
  body: string | null;
  severity: "info" | "warning" | "danger";
  link_url: string | null;
  meta: {
    stage?: string;
    month?: string;
    open?: number;
    unpaid_total?: number;
    submitted_total?: number;
    overdue?: number;
    credit_at_risk?: string[];
  } | null;
};

const ACCENT: Record<PendingBillReminder["severity"], { bar: string; button: string; label: string }> = {
  info: { bar: "bg-sky-500", button: "bg-sky-600 hover:bg-sky-500", label: "text-sky-700" },
  warning: { bar: "bg-amber-500", button: "bg-amber-600 hover:bg-amber-500", label: "text-amber-800" },
  danger: { bar: "bg-rose-500", button: "bg-rose-600 hover:bg-rose-500", label: "text-rose-700" },
};

const STAGE_LABEL: Record<string, string> = {
  first: "Monthly check-in",
  final: "Final reminder",
  last: "Last call",
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** How many credit-report bills get a chip before "+N more". */
const AT_RISK_SHOWN = 6;

/** "$11,152" — whole dollars, like the email. */
function money(n: number): string {
  return `$${Math.round(n).toLocaleString("en-US")}`;
}

export function BillReminderPopup({
  reminder,
  onDismiss,
}: {
  reminder: PendingBillReminder | null;
  /** Marks it read so it doesn't pop again. Called for every way out. */
  onDismiss: (id: string) => void;
}) {
  const router = useRouter();

  // No "have we mounted yet" guard: `reminder` arrives from the badge poll, so
  // it is null through render on the server and through hydration, and
  // `document.body` is always there by the time this portals anything.
  useEffect(() => {
    if (!reminder) return;
    const id = reminder.id;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onDismiss(id);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [reminder, onDismiss]);

  if (!reminder) return null;

  const accent = ACCENT[reminder.severity] ?? ACCENT.info;
  const meta = reminder.meta ?? {};
  const stageLabel = STAGE_LABEL[meta.stage ?? ""] ?? "Bill reminder";

  // Raw bank strings ("CITI CARD ONLINE DES:PAYMENT ID:… INDN:…") are noise in
  // a list — show the short name, once each.
  const atRisk = [...new Set((meta.credit_at_risk ?? []).map(cleanBillName))];

  const monthName = meta.month ? MONTHS[Number(meta.month.slice(5, 7)) - 1] : undefined;
  const heading = monthName ? `${monthName} bills` : "Bills";
  const open = typeof meta.open === "number" ? meta.open : null;
  const owed =
    meta.unpaid_total != null || meta.submitted_total != null
      ? (meta.unpaid_total ?? 0) + (meta.submitted_total ?? 0)
      : null;
  const overdue = typeof meta.overdue === "number" ? meta.overdue : 0;
  // A reminder written before the totals were in meta has nothing for the
  // tiles: fall back to its stored text.
  const hasFigures = owed != null && open != null;

  const { id, link_url } = reminder;
  function leave(go: boolean) {
    onDismiss(id);
    if (go) router.push(link_url ?? "/bills");
  }

  return createPortal(
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[210] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      onClick={(e) => {
        if (e.target === e.currentTarget) leave(false);
      }}
    >
      <div className="bg-card border border-border rounded-xl w-full max-w-sm shadow-xl overflow-hidden">
        <div className={`h-1 ${accent.bar}`} />

        <div className="flex items-start justify-between gap-3 px-5 pt-4">
          <div>
            <div className={`text-[11px] font-semibold uppercase tracking-wider ${accent.label}`}>
              {stageLabel}
            </div>
            <h2 className="text-lg font-semibold text-foreground mt-0.5 leading-snug">{heading}</h2>
          </div>
          <button
            type="button"
            onClick={() => leave(false)}
            aria-label="Close"
            className="-mr-2 -mt-1 p-2 text-muted hover:text-foreground transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="px-5 pt-3 pb-4">
          {hasFigures ? (
            <div className={`grid gap-2 ${overdue > 0 ? "grid-cols-2" : "grid-cols-1"}`}>
              <div className="rounded-lg bg-surface px-3 py-2.5">
                <div className="text-2xl font-semibold text-foreground tabular-nums leading-tight">
                  {money(owed)}
                </div>
                <div className="text-xs text-muted mt-0.5">
                  left to pay · {open} {open === 1 ? "bill" : "bills"}
                </div>
              </div>
              {overdue > 0 && (
                <div className="rounded-lg bg-rose-500/10 px-3 py-2.5">
                  <div className="text-2xl font-semibold text-rose-700 tabular-nums leading-tight">
                    {overdue}
                  </div>
                  <div className="text-xs text-rose-700 mt-0.5">past due</div>
                </div>
              )}
            </div>
          ) : (
            <>
              <p className="text-sm text-foreground leading-relaxed">{reminder.title}</p>
              {reminder.body && <p className="text-sm text-muted mt-1 leading-relaxed">{reminder.body}</p>}
            </>
          )}

          {atRisk.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-semibold text-foreground">
                Hurts your credit if late
                <span className="font-normal text-muted"> · {atRisk.length}</span>
              </p>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {atRisk.slice(0, AT_RISK_SHOWN).map((name) => (
                  <span
                    key={name}
                    className="max-w-[10rem] truncate rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-xs text-rose-700"
                  >
                    {name}
                  </span>
                ))}
                {atRisk.length > AT_RISK_SHOWN && (
                  <span className="rounded-full px-2 py-0.5 text-xs text-muted">
                    +{atRisk.length - AT_RISK_SHOWN} more
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex gap-2 px-5 pb-5">
          <button
            type="button"
            onClick={() => leave(true)}
            className={`flex-1 ${accent.button} text-white text-sm font-semibold rounded-lg px-4 py-2.5 transition-colors`}
          >
            Open Bill Pay
          </button>
          <button
            type="button"
            onClick={() => leave(false)}
            className="px-4 py-2.5 text-sm font-medium text-muted hover:text-foreground transition-colors"
          >
            Not now
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
