import type { SupabaseClient } from "@supabase/supabase-js";
import { fmtDueTime } from "@/lib/projects";

// Which to-dos buzz the phone: only starred (★ Important) ones. The rest stay
// quiet — they still show as Overdue, count on the app icon and appear in the
// 7 AM morning summary, but ten everyday to-dos due at once no longer bury the
// one that matters (Chris, 12/02/2026).
//
// When a starred to-do's phone alerts go off — the moments Apple Reminders uses:
//   • at the due time (to-dos with only a date: 9:00 AM that day)
//   • and again at the Early reminder, if one is set ("1 hour before" …)
// All times are Pacific, like every due_time in the app.

/** An all-day to-do alerts at this time, like Reminders' all-day alert. */
export const ALL_DAY_ALERT_TIME = "09:00";

/** Longest Early reminder choice (1 week), so the job knows how far ahead to look. */
export const MAX_EARLY_MINUTES = 10080;

export type PushTask = {
  id: string;
  user_id: string;
  title: string;
  due_date: string | null;
  due_time: string | null;
  early_reminder_minutes?: number | null;
  /** The star. Only starred to-dos pop up on the phone. */
  important?: boolean | null;
};

export type TaskAlert = { key: string; at: Date; title: string; body: string };

/** "YYYY-MM-DD" + "HH:MM" on a Pacific wall clock → the real moment. */
export function pacificInstant(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  // How far Pacific is behind UTC at that moment (7 or 8 hours, by season).
  const wall = (tz: string) => new Date(guess.toLocaleString("en-US", { timeZone: tz })).getTime();
  return new Date(guess.getTime() + (wall("UTC") - wall("America/Los_Angeles")));
}

function dueWords(t: PushTask, at: Date): string {
  const time = t.due_time ? fmtDueTime(t.due_time) : "";
  const dayOf = (x: Date) => x.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles" });
  const due = pacificInstant(t.due_date!, t.due_time ?? ALL_DAY_ALERT_TIME);
  if (dayOf(due) === dayOf(at)) return time ? `Due today at ${time}` : "Due today";
  const tomorrow = new Date(at.getTime() + 86_400_000);
  const day = dayOf(due) === dayOf(tomorrow)
    ? "tomorrow"
    : due.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", year: "numeric" });
  return time ? `Due ${day} at ${time}` : `Due ${day}`;
}

/** Every alert this to-do has, whether or not its moment has come.
 *  None unless it's starred: the star is the "alert me" mark. */
export function taskAlerts(t: PushTask): TaskAlert[] {
  if (!t.due_date || !t.important) return [];
  const due = pacificInstant(t.due_date, t.due_time ?? ALL_DAY_ALERT_TIME);
  const out: TaskAlert[] = [{ key: `task:${t.id}:${due.toISOString()}`, at: due, title: t.title, body: t.due_time ? "Due now" : "Due today" }];
  const early = t.early_reminder_minutes ?? 0;
  if (early > 0) {
    const at = new Date(due.getTime() - early * 60_000);
    out.push({ key: `task:${t.id}:${at.toISOString()}`, at, title: t.title, body: dueWords(t, at) });
  }
  return out;
}

/**
 * Past its due moment: any day before today, or today once its time has come
 * (all-day ones from 9:00 AM, when their alert goes off). One rule for the app
 * icon's number and the Tasks page's Overdue, so the two always agree on WHEN
 * a to-do is late (the icon then counts only the starred ones).
 */
export function isPastDue(
  t: { due_date: string | null; due_time?: string | null },
  todayIso: string,
  now: number = Date.now(),
): boolean {
  if (!t.due_date || t.due_date > todayIso) return false;
  if (t.due_date < todayIso) return true;
  return pacificInstant(t.due_date, t.due_time ?? ALL_DAY_ALERT_TIME).getTime() <= now;
}

/**
 * The iPhone app icon's red number: open STARRED to-dos whose due moment has
 * passed (all-day ones from 9:00 AM on their day, the same moment their alert
 * goes off). Unstarred late to-dos stay off it — they're still on the Tasks
 * page's Overdue list and in the morning summary (Chris, 12/02/2026: the
 * number should mean "something that matters is late", like the pop-ups).
 * Jamie's to-dos stay out, like the morning summary. Bills and budgets don't
 * count here — those become to-dos of their own (lib/money-tasks.ts); bills
 * that hurt credit are starred, so they count once late.
 */
export async function overdueTaskCount(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
  now: Date = new Date(),
): Promise<number> {
  return (await overdueTasks(supabase, userId, todayIso, now)).length;
}

export type OverdueTask = { id: string; title: string; scope: string; due_date: string; due_time: string | null; important?: boolean | null };

/** The to-dos behind that number, so the bell can show where it comes from.
 *  A failed read is an empty list (a 0 badge), as it always was. */
export async function overdueTasks(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
  now: Date = new Date(),
): Promise<OverdueTask[]> {
  return pastDueTasks(supabase, userId, todayIso, now, { starredOnly: true });
}

/** Every open past-due to-do, starred or not (Jamie's left out) — what the
 *  Tasks page's Overdue lists hold. The bell shows this total under the
 *  icon's starred number, so the quiet late ones can be cleared while the
 *  starred alert stays (Chris, 12/02/2026). */
export async function pastDueTasks(
  supabase: SupabaseClient,
  userId: string,
  todayIso: string,
  now: Date = new Date(),
  { starredOnly = false }: { starredOnly?: boolean } = {},
): Promise<OverdueTask[]> {
  let q = supabase
    .from("project_tasks")
    .select("id,title,due_date,due_time,scope,important")
    .eq("user_id", userId)
    .eq("done", false)
    .not("due_date", "is", null)
    .lte("due_date", todayIso);
  if (starredOnly) q = q.eq("important", true);
  const { data, error } = await q;
  if (error) return [];
  return ((data ?? []) as OverdueTask[]).filter((t) => t.scope !== "jamie" && isPastDue(t, todayIso, now.getTime()));
}
