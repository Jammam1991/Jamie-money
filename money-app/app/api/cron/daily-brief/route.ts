import { NextRequest, NextResponse } from "next/server";
import { requireCronAuth } from "@/lib/api-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { nowPacific, todayLocalISO } from "@/lib/date-utils";
import { loadCalendarEvents } from "@/lib/calendar-events";
import { gymFetch, gymMachineHeaders } from "@/lib/gym-dashboard-auth";
import { apnsConfigured, isDeadToken, sendPush, type PushDevice } from "@/lib/apns";
import { overdueTaskCount } from "@/lib/task-push";
import { insertNotifications } from "@/lib/notifications";
import { BRIEF_HOUR, buildBrief, type BriefTask } from "@/lib/daily-brief";
import type { GymTask } from "@/lib/gym-tasks";

export const runtime = "nodejs";

// Tapping the summary (bell or iPhone banner) opens the "Your day" page: the
// whole day laid out — schedule, to-dos, bills. It always shows Chris's day,
// whatever profile was last picked.
const BRIEF_URL = "/day";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

// GET /api/cron/daily-brief — 14:00 and 15:00 UTC, so one of them is 7 AM
// Pacific whatever the season; the other run sees the wrong hour and stops.
//
// The morning "day ahead": today's appointments (Google + linked calendars)
// and every open to-do due today or overdue (MoneyApp's own plus the BoxingRX
// list from the gym dashboard). Starred to-dos (and urgent/high gym ones) lead
// on a "Don't miss" line. Jamie's calendars and to-dos stay out — this
// is Chris's day. Goes two places:
//   • the bell, with the full lists
//   • an iPhone banner + sound, short, to each phone with alerts on
// The bell row (dedup key brief:<date>) is the claim: a second run the same
// day finds it and sends nothing. Settings → Notifications → "Morning summary"
// turns both off.
//
//   ?json=1   build it for today and show it, send nothing (any hour)
//   ?force=1  send today's now, whatever the hour (still once a day)

type Service = ReturnType<typeof createServiceClient>;

async function briefUsers(supabase: Service): Promise<string[]> {
  const ids = new Set<string>();
  // Each source is optional: a table that isn't there yet just adds nobody.
  for (const table of ["push_devices", "google_accounts", "calendar_feeds"]) {
    const { data } = await supabase.from(table).select("user_id");
    for (const r of data ?? []) ids.add(r.user_id as string);
  }
  return [...ids];
}

async function gymTasksDue(today: string): Promise<BriefTask[]> {
  if (!gymMachineHeaders().authorization) return [];
  const res = await gymFetch("/api/moneyapp/tasks", "daily-brief");
  const body = (await res?.json().catch(() => null)) as { tasks?: GymTask[] } | null;
  return (body?.tasks ?? [])
    .filter((t) => t.due && t.due <= today)
    // "Maria Guerrero: Fw" — a bare "Fw" in the brief says nothing.
    .map((t) => ({
      title: t.contact_name ? `${titleCase(t.contact_name)}: ${t.title}` : t.title, due_date: t.due!, source: "boxingrx" as const,
      // The Tasks page's Starred list counts urgent/high gym tasks too.
      important: t.priority === "urgent" || t.priority === "high",
    }));
}

function titleCase(name: string): string {
  return name.replace(/(^|[\s'-])(\p{Ll})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

export async function GET(req: NextRequest) {
  const denied = await requireCronAuth(req);
  if (denied) return denied;
  const q = req.nextUrl.searchParams;
  const dryRun = q.get("json") === "1";
  const force = q.get("force") === "1";
  const hour = nowPacific().getHours();
  if (!dryRun && !force && hour !== BRIEF_HOUR) return NextResponse.json({ ok: true, skipped: `not ${BRIEF_HOUR} AM Pacific (it's ${hour}:00)` });

  const supabase = createServiceClient();
  const today = todayLocalISO();
  const [users, gym] = await Promise.all([briefUsers(supabase), gymTasksDue(today)]);
  if (!users.length) return NextResponse.json({ ok: true, sent: 0, note: "no one has a phone or calendar set up" });

  const { data: devices } = await supabase.from("push_devices").select("token,user_id,environment").in("user_id", users);
  const report: Record<string, unknown>[] = [];
  const dead = new Set<string>();

  for (const uid of users) {
    const { data: prefs } = await supabase.from("notification_preferences").select("kind,enabled").eq("user_id", uid).eq("kind", "daily_brief");
    if (prefs?.some((p) => p.enabled === false)) { report.push({ user: uid, skipped: "turned off" }); continue; }

    const [{ events, errors }, { data: tasks, error: taskErr }] = await Promise.all([
      loadCalendarEvents(supabase, uid, today, today),
      supabase.from("project_tasks").select("title,scope,due_date,due_time,important").eq("user_id", uid).eq("done", false).lte("due_date", today),
    ]);
    if (taskErr) { report.push({ user: uid, error: taskErr.message }); continue; }

    const brief = buildBrief(
      today,
      events.filter((e) => e.scope !== "jamie"),
      [
        ...(tasks ?? []).filter((t) => t.scope !== "jamie" && t.due_date)
          .map((t) => ({ title: t.title as string, due_date: t.due_date as string, due_time: t.due_time as string | null, source: "moneyapp" as const, important: !!t.important })),
        ...gym,
      ],
    );
    const note = errors.length ? `\n\n(Couldn't read: ${errors.map((e) => e.name).join(", ")})` : "";
    if (dryRun) { report.push({ user: uid, title: brief.title, push: brief.pushBody, bell: brief.bellBody + note }); continue; }

    const { inserted } = await insertNotifications(supabase, uid, [{
      scope: "personal",
      kind: "daily_brief",
      severity: brief.overdue ? "warning" : "info",
      title: brief.title,
      body: brief.bellBody + note,
      // Tapping "Your day" opens the "Your day" page — the day's schedule, tasks and bills.
      link_url: BRIEF_URL,
      dedup_key: `brief:${today}`,
      meta: { events: brief.events, due_today: brief.dueToday, overdue: brief.overdue, starred: brief.starred },
    }]);
    if (!inserted) { report.push({ user: uid, skipped: "already sent today" }); continue; }

    const phones = (devices ?? []).filter((d) => d.user_id === uid) as PushDevice[];
    let sent = 0;
    if (phones.length && apnsConfigured()) {
      const badge = await overdueTaskCount(supabase, uid, today);
      const results = await sendPush(phones, { title: brief.title, body: brief.pushBody, url: BRIEF_URL, threadId: "brief", collapseId: `brief:${today}`, badge });
      sent = results.filter((r) => r.status === 200).length;
      for (const r of results) if (isDeadToken(r)) dead.add(r.token);
    }
    report.push({ user: uid, bell: true, phones: sent, events: brief.events, dueToday: brief.dueToday, overdue: brief.overdue });
  }

  if (dead.size) await supabase.from("push_devices").delete().in("token", [...dead]);
  return NextResponse.json({ ok: true, today, dryRun, report, removedPhones: dead.size });
}
