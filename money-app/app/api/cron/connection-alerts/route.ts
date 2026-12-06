import { NextRequest, NextResponse } from "next/server";
import { requireCronAuth } from "@/lib/api-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { runConnectionAlerts } from "@/lib/connection-alerts";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

// GET /api/cron/connection-alerts — hourly, at :30 so it reads the statuses
// the :00 sync-plaid run just wrote.
//
// Emails when a bank connection breaks, a reminder every 7 days while it stays
// broken, and nothing once it's fixed. See lib/connection-alerts.ts.
//
//   ?preview=1   render the email it would send right now; sends nothing
//   ?json=1      what it found and would do; writes nothing
//   ?force=1     email every broken connection now, even if one went recently
//
// WHO GETS IT: CONNECTION_ALERT_TO, else BILL_REMINDER_TO, else GMAIL_USER.
// Never a query parameter (same reasoning as bill-reminders).
export async function GET(req: NextRequest) {
  const unauthorized = await requireCronAuth(req);
  if (unauthorized) return unauthorized;

  const q = req.nextUrl.searchParams;
  const preview = q.get("preview") === "1";
  const asJson = q.get("json") === "1";
  const supabase = createServiceClient();

  let result;
  try {
    result = await runConnectionAlerts(supabase, { dryRun: preview || asJson, force: q.get("force") === "1" });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }

  if (preview) {
    return new NextResponse(result.html ?? "<p>No broken bank connections.</p>", {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const { html: _html, ...rest } = result;
  void _html;
  // A send that failed shows red in Vercel's cron history instead of a green
  // run that mailed nobody. The next hourly run retries it.
  return NextResponse.json(rest, { status: result.emailError ? 500 : 200 });
}
