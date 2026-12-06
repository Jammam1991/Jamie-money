import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCalendarEvents } from "@/lib/calendar-events";
import { minutesOf } from "@/lib/daily-brief";
import { isPastDue } from "@/lib/task-push";
import { fmtDueTime, inSide, isRepeatRule, nextRepeatAfter, type TodoSide } from "@/lib/projects";
import { loadGymTasksDue } from "@/lib/today";
import { gymMachineHeaders, gymWrite } from "@/lib/gym-dashboard-auth";
import { todayLocalISO } from "@/lib/date-utils";

// What the iPhone's home-screen widgets show (ios/MoneyWidgets): a big Tasks
// widget and a big Calendar widget. Chris's whole day, the same set as the
// "Your day" page (/day): his personal and business to-dos and calendars plus
// the BoxingRX list. Jamie's stay out.

const SIDE: TodoSide = "chris";
/** The Calendar widget lists today and the next few days. */
const DAYS_AHEAD = 6;

export type WidgetTask = {
  id: string;
  title: string;
  dueDate: string;
  /** "3 PM", "9:30 AM", or null for no time. */
  time: string | null;
  important: boolean;
  /** Its due day (or today's due time) has passed. */
  late: boolean;
  source: "moneyapp" | "boxingrx";
  business: boolean;
};

export type WidgetEvent = {
  id: string;
  title: string;
  date: string;
  allDay: boolean;
  /** "5 PM", "9:30 AM"; null when all day. */
  time: string | null;
  /** Minutes after midnight Pacific (-1 = all day), for sorting and dimming past ones. */
  minutes: number;
  location: string | null;
  color: string | null;
  calendar: string | null;
  business: boolean;
};

export type WidgetData = {
  today: string;
  generatedAt: string;
  tasks: WidgetTask[];
  events: WidgetEvent[];
  calendarProblems: string[];
};

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Open to-dos due today or earlier, and the next week of events. Each half
 *  fails on its own: a calendar that won't answer still leaves the to-dos. */
export async function loadWidgetData(
  db: SupabaseClient,
  userId: string,
  today: string,
  now = new Date(),
  { includeGym = false }: { includeGym?: boolean } = {},
): Promise<WidgetData> {
  const [taskRows, gymTasks, cal] = await Promise.all([
    db
      .from("project_tasks")
      .select("id,title,scope,due_date,due_time,important")
      .eq("user_id", userId)
      .eq("done", false)
      .not("due_date", "is", null)
      .lte("due_date", today)
      .then((r) => (r.data ?? []) as { id: string; title: string; scope: string; due_date: string; due_time: string | null; important: boolean | null }[], () => []),
    includeGym ? loadGymTasksDue(today).catch(() => []) : Promise.resolve([]),
    loadCalendarEvents(db, userId, today, addDays(today, DAYS_AHEAD)).catch(() => ({ events: [], errors: [{ name: "Calendar" }] })),
  ]);

  const tasks: WidgetTask[] = [
    ...taskRows
      .filter((t) => inSide(t.scope, SIDE))
      .map((t) => ({
        id: t.id,
        title: t.title,
        dueDate: t.due_date,
        time: t.due_time ? fmtDueTime(t.due_time) : null,
        important: !!t.important,
        late: isPastDue(t, today, now.getTime()),
        source: "moneyapp" as const,
        business: t.scope === "business",
        sortTime: t.due_time ?? "99",
      })),
    ...gymTasks.map((t) => ({
      id: t.id,
      title: t.title,
      dueDate: t.dueDate,
      time: null,
      important: t.important,
      late: t.dueDate < today,
      source: "boxingrx" as const,
      business: true,
      sortTime: "99",
    })),
  ]
    // Late ones first (oldest at the top), then today's by time, starred first.
    .sort((a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.sortTime.localeCompare(b.sortTime) ||
      Number(b.important) - Number(a.important) ||
      a.title.localeCompare(b.title),
    )
    .map((t): WidgetTask => ({
      id: t.id, title: t.title, dueDate: t.dueDate, time: t.time, important: t.important,
      late: t.late, source: t.source, business: t.business,
    }));

  const events: WidgetEvent[] = cal.events
    .filter((e) => inSide(e.scope, SIDE))
    .map((e) => ({
      id: `${e.feedId}:${e.id}:${e.date}`,
      title: e.title,
      date: e.date,
      allDay: e.allDay,
      time: e.allDay ? null : e.time,
      minutes: e.allDay ? -1 : minutesOf(e.time),
      location: e.location,
      color: e.color ?? null,
      calendar: e.calendar ?? null,
      business: e.scope === "business",
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.minutes - b.minutes || a.title.localeCompare(b.title));

  return {
    today,
    generatedAt: now.toISOString(),
    tasks,
    events,
    calendarProblems: cal.errors.map((e) => e.name),
  };
}

/** The widget's checkbox. A repeating to-do moves on to its next date and
 *  stays open, the same as ticking it on the Tasks page. */
export async function finishWidgetTask(db: SupabaseClient, userId: string, id: string): Promise<{ ok: boolean; error?: string }> {
  const { data: cur, error: readError } = await db
    .from("project_tasks")
    .select("id,repeat_rule,due_date")
    .eq("id", id)
    .eq("user_id", userId)
    .maybeSingle();
  if (readError) return { ok: false, error: readError.message };
  if (!cur) return { ok: false, error: "No such to-do." };
  const now = new Date().toISOString();
  const rule = (cur as { repeat_rule?: unknown }).repeat_rule;
  const due = (cur as { due_date?: string | null }).due_date;
  const row = isRepeatRule(rule) && due
    ? { due_date: nextRepeatAfter(due, rule, todayLocalISO()), done: false, done_at: null, last_done_at: now, nudge_date: null, updated_at: now }
    : { done: true, done_at: now, updated_at: now };
  const { error } = await db.from("project_tasks").update(row).eq("id", id).eq("user_id", userId);
  return error ? { ok: false, error: error.message } : { ok: true };
}

/** Ticks off a BoxingRX task on the gym dashboard, like the Tasks page does. */
export async function finishWidgetGymTask(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!gymMachineHeaders().authorization) return { ok: false, error: "No gym dashboard key." };
  try {
    const res = await gymWrite(`/api/tasks/${encodeURIComponent(id)}`, "PATCH", { completed: true });
    return res.ok ? { ok: true } : { ok: false, error: `The gym dashboard answered ${res.status}.` };
  } catch {
    return { ok: false, error: "Couldn't reach the gym dashboard." };
  }
}
