"use client";

import { useTransition } from "react";
import { KIND_ICON, KIND_LABEL, type NotificationKind } from "@/lib/notifications";
import { setNotificationKindEnabled } from "./actions";

const KIND_DESCRIPTION: Record<NotificationKind, string> = {
  spending_spike: "When a category jumps 50%+ compared to last month",
  budget_warning: "When you hit 80% or more of a budget limit",
  large_transaction: "Personal charges over $500 / business expenses over $2,500",
  monthly_summary: "A recap of your spending in the first week of each month",
  uncategorized: "When you have 5 or more transactions without a category",
  bill_due: "Overdue and due-today bills and vendor invoices",
  bill_review:
    "A reminder to go through Bill Pay on the 5th and the 20th, plus a last call near month end if anything is still open. Emailed too.",
  bill_change:
    "When your cards and banks show a new monthly bill, or a bill whose price, date or card changed — or one that seems to have stopped. Confirm each one at the top of Bill Pay.",
  low_credit: "Credit cards with less than $500 available",
  refund_due: "Expected refunds that haven't arrived by their due date",
  cashflow_overdraft: "When a bank account is projected to go negative within 14 days",
  todo_nudge: "On the \"Nudge me\" day you picked for a to-do",
  daily_brief:
    "Every morning at 7 AM: today's appointments plus the tasks due today or overdue, with starred ones first. Pops up on the iPhone too.",
  stock_alert:
    "When an iPhone Duo is in stock at an Apple Store near the gym, Apple's ship date moves up, or there's restock news. Checked at 8 AM and 5 PM. Emailed every time; a find also becomes a to-do that pops up on the iPhone. See Stock Watch.",
  vehicle_due:
    "A car reminder (service, warranty ending, registration, insurance) coming due — from each car's Reminders tab on Vehicles. Shows in the bell and becomes a to-do; urgent ones are starred, so they pop up on the iPhone.",
  connection_broken:
    "When a bank stops syncing and needs you to reconnect it (sign in again, permission expired, accounts no longer shared). Emailed right away, then every 7 days until it's fixed.",
  credit_report_due:
    "On the 1st of each month, a reminder to import this month's credit reports for Chris and Jamie. Until both are in, the Credit Report menu item shows a red number. Both go away on their own once the reports are imported.",
  money_todo:
    "A past-due bill or a category over budget becomes a to-do, so it pops up on the iPhone at 9 AM like any task. Bill to-dos check themselves off once Bill Pay shows them paid. (Bills no longer put a number on the app icon — only overdue to-dos do.)",
};

const PERSONAL_KINDS: NotificationKind[] = [
  "daily_brief",
  "connection_broken",
  "money_todo",
  "cashflow_overdraft",
  "spending_spike",
  "budget_warning",
  "large_transaction",
  "monthly_summary",
  "uncategorized",
  "bill_due",
  "bill_review",
  "bill_change",
  "low_credit",
  "refund_due",
  "todo_nudge",
  "stock_alert",
  "vehicle_due",
  "credit_report_due",
];

const BUSINESS_ONLY_KINDS: NotificationKind[] = [
  "spending_spike",
  "large_transaction",
  "monthly_summary",
  "bill_due",
  "bill_change",
];

export function NotificationPrefsClient({
  disabledKinds,
}: {
  disabledKinds: Set<NotificationKind>;
}) {
  return (
    <div className="p-6 sm:p-8 max-w-3xl mx-auto space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-foreground">Notifications</h2>
        <p className="text-sm text-muted mt-0.5">Choose what you want to be alerted about</p>
      </div>

      <Section title="Personal alerts" kinds={PERSONAL_KINDS} disabledKinds={disabledKinds} />
      <Section
        title="Business alerts"
        subtitle="These kinds also apply to your business scope"
        kinds={BUSINESS_ONLY_KINDS}
        disabledKinds={disabledKinds}
      />
    </div>
  );
}

function Section({
  title,
  subtitle,
  kinds,
  disabledKinds,
}: {
  title: string;
  subtitle?: string;
  kinds: NotificationKind[];
  disabledKinds: Set<NotificationKind>;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-border">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        {subtitle && <p className="text-xs text-faint mt-0.5">{subtitle}</p>}
      </div>
      <ul className="divide-y divide-border">
        {kinds.map((kind) => (
          <KindRow key={kind} kind={kind} enabled={!disabledKinds.has(kind)} />
        ))}
      </ul>
    </div>
  );
}

function KindRow({ kind, enabled }: { kind: NotificationKind; enabled: boolean }) {
  const [isPending, startTransition] = useTransition();

  function toggle() {
    startTransition(() => setNotificationKindEnabled(kind, !enabled));
  }

  return (
    <li className="flex items-center justify-between gap-4 px-5 py-4">
      <div className="flex items-start gap-3 min-w-0">
        <span className="text-xl mt-0.5 shrink-0">{KIND_ICON[kind]}</span>
        <div className="min-w-0">
          <p className={`text-sm font-medium ${enabled ? "text-foreground" : "text-faint"}`}>
            {KIND_LABEL[kind]}
          </p>
          <p className="text-xs text-faint mt-0.5">{KIND_DESCRIPTION[kind]}</p>
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        onClick={toggle}
        disabled={isPending}
        className={`shrink-0 inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 ${
          enabled ? "bg-emerald-600" : "bg-surface"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-card shadow transition-transform ${
            enabled ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </li>
  );
}