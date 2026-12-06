import { NextRequest, NextResponse } from "next/server";
import { requireCronAuth } from "@/lib/api-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { buildBillReminder, resolveBillOwner } from "@/lib/bill-reminder";
import {
  reminderHtml,
  reminderNotification,
  reminderSubject,
  reminderText,
  type ReminderStage,
} from "@/lib/bill-reminder-email";
import { insertNotifications } from "@/lib/notifications";
import { mailerConfigured, sendMail } from "@/lib/mailer";

export const runtime = "nodejs";
// The ledger auto-match runs for both scopes before anything is read.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

// GET /api/cron/bill-reminders
//
// The monthly "go look at your bills" nudge. Vercel Cron runs it EVERY morning;
// the route itself decides whether today is a reminder day and no-ops otherwise.
//
// Why a daily cron rather than three dated ones: the last call wants to land on
// the 29th, and February has no 29th two years in three. A daily run picks the
// last day of the month instead, and keeps all three dates in one place where
// they can be read together.
//
//   5th    a heads-up — here is the month, here is what it costs
//   20th   the final reminder, while there is still time to move money
//   29th   (or the last day of a shorter month) last call, and ONLY if
//          something is still not marked done. A clean month stays quiet.
//
//   ?preview=1        render the email in the browser and send nothing. The
//                     ledger auto-match still runs — exactly as opening Bill
//                     Pay would — so the preview shows the real month.
//   ?json=1           the raw figures, for checking against the Bill Pay page
//   ?stage=first|final|last   pretend it is that day (implies no send unless ?force=1)
//   ?month=YYYY-MM    report on a specific month instead of this one
//   ?force=1          send even if today is not a reminder day, or if this
//                     month's reminder already went out. The recovery hatch for
//                     a run whose mail failed after the notification was written.
//
// WHO GETS IT: `BILL_REMINDER_TO`, falling back to GMAIL_USER. Never a query
// parameter — a cron endpoint that mails wherever the URL says is one guessed
// link away from sending someone's finances to a stranger.

/** Today in Pacific as YYYY-MM-DD. The books and the Bill Pay page both run on it. */
function todayPacific(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const FIRST_DAY = 5;
const FINAL_DAY = 20;
const LAST_CALL_DAY = 29;

/**
 * Which reminder, if any, today is.
 *
 * The last call is clamped to the end of the month so February still gets one
 * — on the 28th rather than a 29th that mostly doesn't exist.
 */
function stageForDay(year: number, month: number, day: number): ReminderStage | null {
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day === FIRST_DAY) return "first";
  if (day === FINAL_DAY) return "final";
  if (day === Math.min(LAST_CALL_DAY, daysInMonth)) return "last";
  return null;
}

export async function GET(req: NextRequest) {
  const unauthorized = await requireCronAuth(req);
  if (unauthorized) return unauthorized;

  const q = req.nextUrl.searchParams;
  const monthParam = q.get("month");
  if (monthParam && !/^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)) {
    return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });
  }
  const stageParam = q.get("stage");
  if (stageParam && !["first", "final", "last"].includes(stageParam)) {
    return NextResponse.json({ error: "stage must be first, final or last" }, { status: 400 });
  }

  const preview = q.get("preview") === "1";
  const asJson = q.get("json") === "1";
  const force = q.get("force") === "1";

  const today = todayPacific();
  const [ty, tm, td] = today.split("-").map(Number);
  const [year, month] = monthParam
    ? monthParam.split("-").map(Number)
    : [ty, tm];

  const naturalStage = stageForDay(ty, tm, td);
  // Looking at the reminder is allowed on any day of the month — otherwise
  // `?preview=1` would answer "not a reminder day" on 27 mornings out of 30,
  // which is exactly when you want to look at it.
  const stage =
    (stageParam as ReminderStage | null) ??
    naturalStage ??
    (preview || asJson ? "first" : null);

  // Not a reminder day and nobody asked for one: the common case, ~27 mornings
  // a month. Say so plainly so a green cron run isn't mistaken for a send.
  if (!stage) {
    return NextResponse.json({
      sent: false,
      skipped: "not a reminder day",
      today,
      reminderDays: [FIRST_DAY, FINAL_DAY, Math.min(LAST_CALL_DAY, new Date(ty, tm, 0).getDate())],
    });
  }

  // Service-role, and the owner is resolved from the data rather than from a
  // session, DELIBERATELY. Chris's browser identity drifts between two Supabase
  // auth users and the one it lands on half the time owns nothing at all — a
  // route that trusted `auth.getUser()` here would mail a confident "no bills".
  const supabase = createServiceClient();

  let userId: string | null;
  let candidates: number;
  try {
    ({ userId, candidates } = await resolveBillOwner(supabase));
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
  if (!userId) {
    return NextResponse.json({ sent: false, skipped: "no active bills in the system", today });
  }

  let summary;
  try {
    summary = await buildBillReminder(supabase, userId, year, month, today);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }

  if (asJson) return NextResponse.json({ stage, candidates, ...summary });

  const html = reminderHtml(summary, stage);
  if (preview) {
    return new NextResponse(html, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  // The last call is conditional: Chris asked for it only when something is
  // still open. A month he has already closed out stays quiet.
  if (stage === "last" && summary.allComplete && !force) {
    return NextResponse.json({
      sent: false,
      skipped: "every bill is marked done",
      stage,
      month: `${year}-${String(month).padStart(2, "0")}`,
      bills: summary.all.length,
    });
  }

  // One switch turns the whole reminder off, mail included, from
  // Settings → Notifications → Bill review.
  const { data: pref } = await supabase
    .from("notification_preferences")
    .select("enabled")
    .eq("user_id", userId)
    .eq("kind", "bill_review")
    .maybeSingle();
  if (pref && pref.enabled === false) {
    return NextResponse.json({ sent: false, skipped: "bill_review notifications are turned off", stage });
  }

  // `stageParam` without `force` is a dry run: it lets a reminder be rehearsed
  // on any day of the month without mailing anything or leaving a bell behind.
  if (stageParam && !force) {
    return NextResponse.json({
      sent: false,
      skipped: "stage was forced for inspection — add &force=1 to actually send",
      stage,
      subject: reminderSubject(summary, stage),
      allComplete: summary.allComplete,
      open: summary.unpaid.length + summary.submitted.length,
    });
  }

  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const note = reminderNotification(summary, stage);

  // The notifications table's (user_id, dedup_key) unique index doubles as the
  // once-a-month lock: `inserted` comes back 0 when this exact reminder has
  // already been written, which means the mail already went too. Cheaper and
  // more durable than a second table, and it keeps the bell idempotent for free.
  let inserted = 0;
  try {
    ({ inserted } = await insertNotifications(supabase, userId, [
      {
        scope: "personal",
        kind: "bill_review",
        severity: note.severity,
        title: note.title,
        body: note.body,
        link_url: "/bills",
        amount: summary.unpaidTotal + summary.submittedTotal,
        dedup_key: `personal:bill-review:${ym}:${stage}`,
        meta: {
          stage,
          month: ym,
          open: summary.unpaid.length + summary.submitted.length,
          unpaid_total: summary.unpaidTotal,
          submitted_total: summary.submittedTotal,
          overdue: summary.overdueCount,
          credit_at_risk: summary.creditAtRisk.map((b) => b.payee),
        },
      },
    ]));
  } catch (err) {
    return NextResponse.json(
      { error: `write notification: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }

  if (inserted === 0 && !force) {
    return NextResponse.json({
      sent: false,
      skipped: "this month's reminder already went out",
      stage,
      month: ym,
    });
  }

  const to = (process.env.BILL_REMINDER_TO || process.env.GMAIL_USER || "").trim();
  if (!mailerConfigured() || !to) {
    // The bell notification is already written, so the reminder is not lost —
    // only the mail half is missing. 503 makes that visible in cron history.
    return NextResponse.json(
      {
        sent: false,
        notified: inserted > 0,
        stage,
        month: ym,
        error:
          "email is not set up — set GMAIL_USER, GMAIL_APP_PASSWORD and (optionally) BILL_REMINDER_TO. Add ?preview=1 to see the reminder without sending.",
      },
      { status: 503 },
    );
  }

  const result = await sendMail({
    to: to.split(",").map((s) => s.trim()).filter(Boolean),
    subject: reminderSubject(summary, stage),
    html,
    text: reminderText(summary, stage),
  });

  if (!result.ok) {
    // 500 so a failed send shows red in Vercel's cron history rather than as a
    // green run that quietly mailed nobody. Re-run with ?force=1 to retry —
    // the notification row is already there and would otherwise block it.
    return NextResponse.json(
      { sent: false, notified: inserted > 0, stage, month: ym, error: result.error },
      { status: 500 },
    );
  }

  return NextResponse.json({
    sent: true,
    notified: inserted > 0,
    stage,
    month: ym,
    to: result.accepted,
    messageId: result.messageId,
    bills: summary.all.length,
    open: summary.unpaid.length + summary.submitted.length,
    openTotal: summary.unpaidTotal + summary.submittedTotal,
    overdue: summary.overdueCount,
    creditAtRisk: summary.creditAtRisk.length,
    autoMatched: summary.autoMatched,
    allComplete: summary.allComplete,
  });
}
