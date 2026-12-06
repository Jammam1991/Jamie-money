import type { SupabaseClient } from "@supabase/supabase-js";

export type NotificationScope = "personal" | "business";
export type NotificationKind =
  | "spending_spike"
  | "budget_warning"
  | "large_transaction"
  | "monthly_summary"
  | "uncategorized"
  | "bill_due"
  | "bill_review"
  // The card/bank scan found a new bill or a changed one (lib/bill-change-scan.ts).
  | "bill_change"
  | "low_credit"
  | "refund_due"
  | "cashflow_overdraft"
  | "todo_nudge"
  | "daily_brief"
  | "stock_alert"
  | "vehicle_due"
  // A bank connection that needs reconnecting (lib/connection-alerts.ts). Emailed too.
  | "connection_broken"
  // Chris's / Jamie's credit report not imported yet this month (lib/credit-report-reminder.ts).
  | "credit_report_due"
  // A switch only — it makes to-dos (lib/money-tasks.ts), never a bell row.
  | "money_todo";
/** Where tapping a notification goes. The morning summary always opens the
 *  "Your day" page — including ones sent before it existed, which were saved
 *  pointing at the Today tab. */
export function notificationHref(n: { kind: NotificationKind; link_url: string | null }): string | null {
  return n.kind === "daily_brief" ? "/day" : n.link_url;
}

export type NotificationSeverity = "info" | "warning" | "danger";

export type Notification = {
  id: string;
  user_id: string;
  scope: NotificationScope;
  kind: NotificationKind;
  severity: NotificationSeverity;
  title: string;
  body: string | null;
  link_url: string | null;
  amount: number | null;
  meta: Record<string, unknown>;
  dedup_key: string;
  read_at: string | null;
  dismissed_at: string | null;
  created_at: string;
};

export type NewNotification = {
  scope: NotificationScope;
  kind: NotificationKind;
  severity?: NotificationSeverity;
  title: string;
  body?: string;
  link_url?: string;
  amount?: number;
  meta?: Record<string, unknown>;
  dedup_key: string;
};

export const KIND_LABEL: Record<NotificationKind, string> = {
  spending_spike: "Spending spike",
  budget_warning: "Budget warning",
  large_transaction: "Large transaction",
  monthly_summary: "Monthly summary",
  uncategorized: "Uncategorized",
  bill_due: "Bill due",
  bill_review: "Bill review",
  bill_change: "Bill changes",
  low_credit: "Low available credit",
  refund_due: "Refund due",
  cashflow_overdraft: "Overdraft warning",
  todo_nudge: "To-do nudge",
  daily_brief: "Morning summary",
  stock_alert: "iPhone Duo stock",
  vehicle_due: "Car reminders",
  connection_broken: "Bank connection broken",
  credit_report_due: "Credit report reminder",
  money_todo: "Money to-dos",
};

export const KIND_ICON: Record<NotificationKind, string> = {
  spending_spike: "📈",
  budget_warning: "⚠️",
  large_transaction: "💸",
  monthly_summary: "📊",
  uncategorized: "🏷️",
  bill_due: "📅",
  bill_review: "🧾",
  bill_change: "🧾",
  low_credit: "💳",
  refund_due: "↩️",
  cashflow_overdraft: "🔴",
  todo_nudge: "⏰",
  daily_brief: "☀️",
  stock_alert: "📱",
  vehicle_due: "🚗",
  connection_broken: "🔌",
  credit_report_due: "🛡️",
  money_todo: "✅",
};

// Upsert respecting the (user_id, dedup_key) unique index. We never overwrite
// a notification the user has already read/dismissed; new identical events
// no-op.
export async function insertNotifications(
  supabase: SupabaseClient,
  userId: string,
  rows: NewNotification[],
): Promise<{ inserted: number }> {
  if (rows.length === 0) return { inserted: 0 };
  const payload = rows.map((r) => ({
    user_id: userId,
    scope: r.scope,
    kind: r.kind,
    severity: r.severity ?? "info",
    title: r.title,
    body: r.body ?? null,
    link_url: r.link_url ?? null,
    amount: r.amount ?? null,
    meta: r.meta ?? {},
    dedup_key: r.dedup_key,
  }));
  const { data, error } = await supabase
    .from("notifications")
    .upsert(payload, { onConflict: "user_id,dedup_key", ignoreDuplicates: true })
    .select("id");
  if (error) throw error;
  return { inserted: data?.length ?? 0 };
}
