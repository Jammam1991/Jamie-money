import { NextRequest, NextResponse } from "next/server";
import { requireCronAuth } from "@/lib/api-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { resolveBillOwner } from "@/lib/bill-reminder";
import { insertNotifications, type NewNotification } from "@/lib/notifications";
import { todayLocalISO } from "@/lib/date-utils";
import {
  billOwnerResolver,
  billPayNotifications,
  budgetNotifications,
  openBillsByMonth,
  personalBudgetUse,
  syncBillPayAlerts,
} from "@/lib/money-alerts";
import { syncMoneyTasks } from "@/lib/money-tasks";
import { syncVehicleAlerts } from "@/lib/vehicle-alerts";
import { billChangeNotifications } from "@/lib/bill-change-scan-load";
import { creditReminderState, creditReportAlert } from "@/lib/credit-report-reminder";

export const runtime = "nodejs";
// The ledger auto-match runs for both scopes and both months first.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

// GET /api/cron/money-alerts — daily.
//
// Puts two kinds of alert in the bell:
//   • last month's Bill Pay left unfinished (one per side, once per month) —
//     and takes it back down (or trims its list) once those bills are done
//   • a Personal category at 80% of its budget, and again once it goes over
//     (each at most once per category per month)
//   • a to-do whose "Nudge me" day has come (once per nudge day)
//   • a car reminder coming due (lib/vehicle-alerts.ts) — plus an iPhone to-do
//   • the card/bank scan found a new bill or a changed one (lib/bill-change-scan.ts)
//     — once per batch of new findings, never again for ones already announced
//   • Chris's / Jamie's credit report not imported yet this month
//     (lib/credit-report-reminder.ts) — once per month, so on the 1st; the
//     sidebar's badge read trims it and takes it down as the reports come in.
//     Not while it's snoozed / marked done; again the day a snooze runs out
// and makes the money to-dos (lib/money-tasks.ts): a past-due bill or an
// over-budget category becomes a to-do due today, which the iPhone gets as a
// 9:00 AM banner like any to-do — and ticks off the ones Bill Pay now shows paid.
// The (user_id, dedup_key) unique index keeps a daily run from repeating any of
// them. Both respect Settings → Notifications (`bill_due`, `budget_warning`).
//
//   ?json=1   report what would be written, write nothing
//
// Service-role, owner resolved from the data — same reason as bill-reminders:
// Chris's browser identity drifts between two auth users and only one owns data.
/** Bell alerts for to-dos whose nudge day is today or past. Grouped by each
 *  task's own owner (not the bill owner) and keyed by the nudge day, so a
 *  daily run alerts once, and pushing the nudge out alerts again later. */
async function insertNudges(supabase: ReturnType<typeof createServiceClient>, today: string, dryRun: boolean) {
  const { data, error } = await supabase
    .from("project_tasks")
    .select("id,user_id,title,notes,scope,due_date,nudge_date,important")
    .eq("done", false)
    .not("nudge_date", "is", null)
    .lte("nudge_date", today);
  if (error) throw new Error(`nudges: ${error.message}`);
  const byUser = new Map<string, NewNotification[]>();
  for (const t of data ?? []) {
    const rows = byUser.get(t.user_id) ?? [];
    rows.push({
      scope: t.scope === "business" ? "business" : "personal",
      kind: "todo_nudge",
      severity: t.important ? "warning" : "info",
      title: `Nudge: ${t.title}`,
      body: [t.due_date ? `Due ${t.due_date}.` : null, t.notes].filter(Boolean).join(" ") || "You asked to be reminded about this today.",
      link_url: "/projects/tasks",
      dedup_key: `todo:nudge:${t.id}:${t.nudge_date}`,
      meta: { task_id: t.id, nudge_date: t.nudge_date },
    });
    byUser.set(t.user_id, rows);
  }
  if (dryRun) return [...byUser.values()].flat().map((r) => r.title);
  let inserted = 0;
  for (const [uid, rows] of byUser) {
    const { data: prefs } = await supabase.from("notification_preferences").select("kind, enabled").eq("user_id", uid);
    if ((prefs ?? []).some((p) => p.kind === "todo_nudge" && !p.enabled)) continue;
    inserted += (await insertNotifications(supabase, uid, rows)).inserted;
  }
  return inserted;
}

export async function GET(req: NextRequest) {
  const unauthorized = await requireCronAuth(req);
  if (unauthorized) return unauthorized;

  const dryRun = req.nextUrl.searchParams.get("json") === "1";
  const today = todayLocalISO();
  const supabase = createServiceClient();

  try {
    // Car reminders go by each reminder's own owner, so they run even with no bills.
    const vehicles = await syncVehicleAlerts(supabase, today, { dryRun }).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));

    const { userId } = await resolveBillOwner(supabase);
    if (!userId) return NextResponse.json({ skipped: "no active bills in the system", today, vehicles });

    const [{ data: prefRows }, months, uses, ownerOf] = await Promise.all([
      supabase.from("notification_preferences").select("kind, enabled").eq("user_id", userId),
      // Auto-match first so a bill the ledger already proves paid isn't flagged.
      openBillsByMonth(supabase, userId, today, { autoMatch: !dryRun }),
      personalBudgetUse(supabase, userId, today),
      billOwnerResolver(supabase, userId),
    ]);
    const off = new Set((prefRows ?? []).filter((p) => !p.enabled).map((p) => p.kind as string));

    // Its own failure shouldn't stop the other alerts.
    const billChanges = off.has("bill_change")
      ? []
      : await billChangeNotifications(supabase, userId, today).catch((e) => {
          console.error("[money-alerts] bill changes", e);
          return [] as NewNotification[];
        });

    // Skipped while it's snoozed or marked done on the Credit Report page.
    const credit = off.has("credit_report_due")
      ? null
      : await creditReminderState(supabase, userId, today).catch((e) => {
          console.error("[money-alerts] credit reports", e);
          return null;
        });
    const creditAlert = credit && !credit.hold ? creditReportAlert(credit.missing, today, credit.resumed) : null;

    const rows: NewNotification[] = [
      ...(off.has("bill_due") ? [] : billPayNotifications(months, today, ownerOf)),
      ...(off.has("budget_warning") ? [] : budgetNotifications(uses, today)),
      ...billChanges,
      ...(creditAlert ? [creditAlert] : []),
    ];

    if (dryRun) {
      return NextResponse.json({
        nudges: await insertNudges(supabase, today, true),
        vehicles,
        today,
        billsOpen: months.map((m) => ({ month: m.label, open: m.open.map((b) => `${b.payee} (${b.scope})`) })),
        budgets: uses.filter((u) => u.pct >= 80 || u.spent > u.limit),
        wouldWrite: rows.map((r) => r.title),
        moneyTodos: off.has("money_todo")
          ? "turned off"
          : await syncMoneyTasks(supabase, userId, today, { months, uses, ownerOf }, { dryRun: true }).catch((e) => String(e)),
      });
    }

    const { inserted } = await insertNotifications(supabase, userId, rows);
    const alertsChanged = await syncBillPayAlerts(supabase, userId, today);
    const nudges = await insertNudges(supabase, today, dryRun);
    // Its own failure shouldn't hide the bell alerts' result.
    const moneyTodos = off.has("money_todo")
      ? "turned off"
      : await syncMoneyTasks(supabase, userId, today, { months, uses, ownerOf }).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
    return NextResponse.json({ today, candidates: rows.length, inserted, alertsChanged, nudges, moneyTodos, vehicles });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
