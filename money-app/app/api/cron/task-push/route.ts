import { NextRequest, NextResponse } from "next/server";
import { requireCronAuth } from "@/lib/api-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { apnsConfigured, isDeadToken, sendPush, type PushDevice } from "@/lib/apns";
import { MAX_EARLY_MINUTES, overdueTaskCount, taskAlerts, type PushTask } from "@/lib/task-push";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

// GET /api/cron/task-push — every minute.
//
// Sends an iPhone alert (banner + sound) for each open STARRED to-do whose due
// time — or Early reminder — has come (unstarred ones stay quiet; they show in
// Overdue and the morning summary instead), to every phone its owner turned alerts on for
// in the MoneyApp iPhone app. push_log remembers what was sent, so a run never
// repeats one. Only the last 15 minutes count: a missed run still catches up,
// but a first run (or a to-do dated in the past) doesn't flood the phone.
//
//   ?json=1   list what would be sent, send nothing

const CATCH_UP_MS = 15 * 60_000;

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
  const denied = await requireCronAuth(req);
  if (denied) return denied;
  const dryRun = req.nextUrl.searchParams.get("json") === "1";
  if (!apnsConfigured()) return NextResponse.json({ ok: true, skipped: "Apple push key not set up" });

  const supabase = createServiceClient();
  const { data: devices, error: devErr } = await supabase.from("push_devices").select("token,user_id,environment");
  if (devErr) return NextResponse.json({ ok: false, error: devErr.message }, { status: 500 });
  if (!devices?.length) return NextResponse.json({ ok: true, sent: 0, note: "no phones" });

  const users = [...new Set(devices.map((d) => d.user_id as string))];
  const today = todayLocalISO();
  const read = (cols: string) => supabase.from("project_tasks").select(cols)
    .in("user_id", users).eq("done", false).eq("important", true)
    .gte("due_date", addDays(today, -1)).lte("due_date", addDays(today, Math.ceil(MAX_EARLY_MINUTES / 1440) + 1));
  // Early reminder lives in projects_reminder_fields.sql; without it, alert at the due time only.
  let res = await read("id,user_id,title,due_date,due_time,important,early_reminder_minutes");
  if (res.error) res = await read("id,user_id,title,due_date,due_time,important");
  if (res.error) return NextResponse.json({ ok: false, error: res.error.message }, { status: 500 });

  const now = Date.now();
  const due = (res.data as unknown as PushTask[]).flatMap((t) =>
    taskAlerts(t)
      .filter((a) => a.at.getTime() <= now && a.at.getTime() > now - CATCH_UP_MS)
      .map((a) => ({ ...a, user_id: t.user_id })));
  if (dryRun) return NextResponse.json({ ok: true, wouldSend: due.map((a) => ({ title: a.title, body: a.body, at: a.at.toISOString() })) });
  if (!due.length) return NextResponse.json({ ok: true, sent: 0 });

  // Claim each alert before sending it; a row that already exists was sent.
  const { data: claimed, error: logErr } = await supabase.from("push_log")
    .upsert(due.map((a) => ({ dedup_key: a.key, user_id: a.user_id })), { onConflict: "dedup_key", ignoreDuplicates: true })
    .select("dedup_key");
  if (logErr) return NextResponse.json({ ok: false, error: logErr.message }, { status: 500 });
  const fresh = new Set((claimed ?? []).map((r) => r.dedup_key as string));

  let sent = 0;
  const dead = new Set<string>();
  // Each alert carries the icon's number (overdue to-dos), so it's right the
  // moment a to-do comes due, without waiting for the app to open.
  const badges = new Map<string, number>();
  // Claimed but no phone took it (Apple timed out or had a hiccup): unclaim
  // it so the next minute tries again (within the 15-minute catch-up).
  // Before, the claim stayed and the alert was lost.
  const unsent: string[] = [];
  for (const a of due.filter((x) => fresh.has(x.key))) {
    if (!badges.has(a.user_id)) badges.set(a.user_id, await overdueTaskCount(supabase, a.user_id, today));
    const phones = devices.filter((d) => d.user_id === a.user_id) as PushDevice[];
    const results = await sendPush(phones, { title: a.title, body: a.body, url: "/projects/tasks", threadId: "tasks", collapseId: a.key.split(":").slice(0, 2).join(":"), badge: badges.get(a.user_id) });
    sent += results.filter((r) => r.status === 200).length;
    for (const r of results) if (isDeadToken(r)) dead.add(r.token);
    if (!results.some((r) => r.status === 200) && results.some((r) => !isDeadToken(r))) unsent.push(a.key);
  }
  if (unsent.length) await supabase.from("push_log").delete().in("dedup_key", unsent);
  if (dead.size) await supabase.from("push_devices").delete().in("token", [...dead]);
  return NextResponse.json({ ok: true, sent, removedPhones: dead.size });
}
