import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { billOwnerResolver, budgetReviewItems, openBillsByMonth, personalBudgetUse, syncBillPayAlerts, unreviewedOverBudget } from "@/lib/money-alerts";
import { getSelectedPerson, ownersForPerson } from "@/lib/person";
import { getGlobalSub } from "@/lib/view";
import { closeSettledBillTasks } from "@/lib/money-tasks";
import { overdueTaskCount } from "@/lib/task-push";
import {
  CREDIT_REPORT_NAME,
  creditReminderState,
  syncCreditReportAlert,
  type CreditReportPerson,
} from "@/lib/credit-report-reminder";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/money-alerts?mode=personal|business|global|app
//
// The red counts on the sidebar's Bill Pay and Budget rows:
//   billsOpen  — bills from THIS month past due and not marked paid, skipped
//                or sent (Personal side, Business side, or both on Global) —
//                the same rows Bill Pay's "Overdue" tile counts. Only this
//                month, so the badge matches what Bill Pay shows when it opens;
//                last month left unfinished is the daily bell alert's job.
//                Personal bills are also limited to the person the page is on
//                (a bill paid from Jamie's card isn't on Chris's Bill Pay, so
//                it isn't in Chris's badge either); Global follows its sub-tab.
//   bills      — those same bills (payee, amount, due date), for the list the
//                sidebar opens when the badge is tapped
//   overBudget — categories over their budget this month on the profile tab
//                that's showing (Personal only — Jamie's tab counts Jamie's
//                budget, not Chris's), minus the ones already marked reviewed
//                today
//   creditReportsMissing — "Chris" / "Jamie": whose credit report hasn't been
//                imported yet this month, for the Credit Report row (Personal
//                and Global sidebars). Always both people, whatever profile is
//                showing — the reminder is for the pair. Empty while it's
//                snoozed or marked done on the Credit Report page
//                (lib/credit-report-reminder.ts).
//
//   alertsChanged — a "Bill Pay for <last month> isn't finished" or a credit
//                report bell alert was cleared or rewritten just now (the
//                sidebar then tells the bell to re-read)
//
// mode=app is the iPhone app's icon badge, which counts overdue STARRED
// to-dos only (tasksOverdue; see overdueTasks in lib/task-push.ts). Bills and budgets don't badge the icon any more: they become
// to-dos of their own (lib/money-tasks.ts), so they count once they're overdue
// like any other. billsOpen / overBudget come back 0 so an older app build,
// which adds those two up for its badge, stops showing bills too.
//
// Each read also ticks off money to-dos whose bill was just paid, skipped or
// sent (the sidebar asks right after every Bill Pay change).
//
// The ledger auto-match is NOT run here (the sidebar asks on every
// navigation); the daily cron and every Bill Pay page open do that. The one
// write is taking down those bell alerts once their month is done — this read
// already follows every Bill Pay change, which is exactly when that happens.
export async function GET(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const mode = req.nextUrl.searchParams.get("mode");
  // The iPhone app's badge: a signed-out answer must not read as "0 overdue".
  // Builds out now turn any JSON answer into a number (missing = 0), so this
  // answer is plain text, which they skip and leave the icon as it was.
  if (!user && mode === "app") return new NextResponse("signed out", { status: 401 });
  if (!user) return NextResponse.json({ billsOpen: 0, bills: [], overBudget: 0 });

  const today = todayLocalISO();
  if (mode === "app") {
    return NextResponse.json({ billsOpen: 0, bills: [], overBudget: 0, tasksOverdue: await overdueTaskCount(supabase, user.id, today) });
  }
  const scope = mode === "business" ? "business" : mode === "global" ? undefined : "personal";
  const withBudget = mode === "personal";
  const person = await getSelectedPerson();

  const [months, uses, review, alertsChanged, credit] = await Promise.all([
    openBillsByMonth(supabase, user.id, today, { scope, autoMatch: false }).catch(() => []),
    withBudget ? personalBudgetUse(supabase, user.id, today, person).catch(() => []) : Promise.resolve([]),
    withBudget ? readBudgetReview(supabase, user.id) : Promise.resolve(null),
    syncBillPayAlerts(supabase, user.id, today).catch(() => false),
    readCreditReminder(supabase, user.id, today),
  ]);

  // Never fails the badge read; the daily cron catches anything missed here.
  await closeSettledBillTasks(supabase, user.id, months, { scope }).catch(() => []);

  const [ty, tm] = today.split("-").map(Number);
  const open = months.filter((m) => m.year === ty && m.month === tm).flatMap((m) => m.open);

  // Same person filter as the page the badge sits on: /bills follows the
  // profile tab, /global/bill-pay its sub-tab ("Jamie only" also drops the
  // business). The Business side has no person tabs.
  let personalOwners: Set<string> | null = null;
  let showBusiness = true;
  if (mode === "global") {
    const sub = await getGlobalSub();
    if (sub === "chrisonly") personalOwners = new Set(["chris", "lennon"]);
    else if (sub === "jamie") { personalOwners = new Set(["jamie"]); showBusiness = false; }
  } else if (scope === "personal") {
    personalOwners = new Set(ownersForPerson(person));
  }
  const ownerOf = personalOwners && open.some((b) => b.scope === "personal")
    ? await billOwnerResolver(supabase, user.id)
    : null;
  // "Sent, not cleared" is past due too, but it's handled — the page gives it
  // its own status, not Overdue, so the badge leaves it out as well.
  const counted = open.filter((b) =>
    b.status !== "submitted" &&
    (b.scope === "business"
      ? showBusiness
      : !personalOwners || !ownerOf || personalOwners.has(ownerOf(b.payFrom))),
  );

  return NextResponse.json({
    billsOpen: counted.length,
    bills: counted
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.payee.localeCompare(b.payee))
      .map((b) => ({ payee: b.payee, amount: b.amount, dueDate: b.dueDate, scope: b.scope })),
    overBudget: unreviewedOverBudget(uses, review, today).length,
    creditReportsMissing: credit.missing.map((p) => CREDIT_REPORT_NAME[p]),
    alertsChanged: alertsChanged || credit.changed,
  });
}

// POST /api/money-alerts  { badge: "budget" }
//
// "I've reviewed it" — hides the Budget badge for the rest of today, for the
// profile tab that's showing. Saves the categories over budget right now, so
// one that goes over later today still brings the badge back. Another tab
// already reviewed today stays reviewed.
export async function POST(req: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  if (body?.badge !== "budget") return NextResponse.json({ error: "Unknown badge" }, { status: 400 });

  const today = todayLocalISO();
  const person = await getSelectedPerson();
  const [uses, prior] = await Promise.all([
    personalBudgetUse(supabase, user.id, today, person),
    readBudgetReview(supabase, user.id),
  ]);
  const earlier = prior?.reviewed_on === today && Array.isArray(prior.items)
    ? (prior.items as string[]).filter((i) => typeof i === "string")
    : [];
  // A review saved before reviews were per profile has no markers — it was Chris's.
  if (prior?.reviewed_on === today && !earlier.some((i) => i.startsWith("@"))) earlier.push("@chris");
  const items = [...new Set([...earlier, ...budgetReviewItems(uses, person)])];
  const { error } = await supabase.from("alert_badge_reviews").upsert(
    { user_id: user.id, badge: "budget", reviewed_on: today, items, updated_at: new Date().toISOString() },
    { onConflict: "user_id,badge" },
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ reviewedOn: today });
}

/** Whose credit report is still missing this month — and, on the same read,
 *  trims or takes down the bell alert, so it clears right after an import (or
 *  a snooze / "Mark done"). Never fails the badge read. */
async function readCreditReminder(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  today: string,
): Promise<{ missing: CreditReportPerson[]; changed: boolean }> {
  try {
    const state = await creditReminderState(supabase, userId, today);
    const missing = state.hold ? [] : state.missing;
    const changed = await syncCreditReportAlert(supabase, userId, today, missing, state.resumed).catch(() => false);
    return { missing, changed };
  } catch {
    return { missing: [], changed: false };
  }
}

async function readBudgetReview(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<{ reviewed_on: string; items: unknown } | null> {
  const { data } = await supabase
    .from("alert_badge_reviews")
    .select("reviewed_on, items")
    .eq("user_id", userId)
    .eq("badge", "budget")
    .maybeSingle();
  return (data as { reviewed_on: string; items: unknown } | null) ?? null;
}
