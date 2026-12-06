import { fmtDueTime, fmtDay } from "@/lib/projects";

// The morning "day ahead" summary: today's appointments plus the to-dos that
// are due today or already late. One short version for the iPhone banner, one
// full version for the bell. Starred (★) to-dos lead on their own "Don't miss"
// line, so the one that matters isn't lost among ten everyday ones — they're
// also the only to-dos that pop up on their own (lib/task-push.ts).

/** Pacific hour the brief goes out. The cron runs at both 14:00 and 15:00 UTC
 *  (7 AM in summer and in winter) and only the run that lands on this hour sends. */
export const BRIEF_HOUR = 7;

export type BriefEvent = { title: string; allDay: boolean; time: string | null; location?: string | null };
export type BriefTask = { title: string; due_date: string; due_time?: string | null; source: "moneyapp" | "boxingrx"; important?: boolean };
export type Brief = { title: string; pushBody: string; bellBody: string; events: number; dueToday: number; overdue: number; starred: number };

/** "9:30 AM" → minutes after midnight, so timed events sort in day order. */
export function minutesOf(time: string | null): number {
  const m = time?.match(/^(\d{1,2})(?::(\d{2}))?\s*([AP])M$/i);
  if (!m) return 24 * 60;
  return ((Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2] ?? 0);
}

const eventLine = (e: BriefEvent) => (e.allDay ? `All day: ${e.title}` : `${e.time} ${e.title}`);
const taskLine = (t: BriefTask) => `${t.title}${t.due_time ? ` (${fmtDueTime(t.due_time)})` : ""}${t.source === "boxingrx" ? " · BoxingRX" : ""}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "a, b, c +2 more" — keeps a banner line short. */
function shortList(items: string[], max: number): string {
  const shown = items.slice(0, max).join(" · ");
  return items.length > max ? `${shown} · +${items.length - max} more` : shown;
}

export function buildBrief(today: string, eventsIn: BriefEvent[], tasksIn: BriefTask[]): Brief {
  const events = [...eventsIn].sort((a, b) =>
    a.allDay !== b.allDay ? (a.allDay ? -1 : 1) : minutesOf(a.time) - minutesOf(b.time) || a.title.localeCompare(b.title));
  const byTime = (a: BriefTask, b: BriefTask) =>
    (a.due_time ?? "99").localeCompare(b.due_time ?? "99") || a.title.localeCompare(b.title);
  const dueToday = tasksIn.filter((t) => t.due_date === today).sort(byTime);
  // Oldest first: the ones that have waited longest lead.
  const overdue = tasksIn.filter((t) => t.due_date < today).sort((a, b) => a.due_date.localeCompare(b.due_date) || byTime(a, b));
  // Starred ones (late first, then today's) get their own line up top; the
  // Due today / Overdue lines then list only the rest, so nothing shows twice.
  const starred = [...overdue, ...dueToday].filter((t) => t.important);
  const restToday = dueToday.filter((t) => !t.important);
  const restOverdue = overdue.filter((t) => !t.important);
  const starLabel = (t: BriefTask) => `${t.title}${t.due_date < today ? " (late)" : t.due_time ? ` (${fmtDueTime(t.due_time)})` : ""}`;

  const day = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
  const counts = [
    plural(events.length, "appointment"),
    plural(dueToday.length + overdue.length, "task"),
  ];
  const title = `Your day · ${day}`;

  // Banner: one line each, short.
  const push: string[] = [];
  if (starred.length) push.push(`★ Don't miss: ${shortList(starred.map(starLabel), 3)}`);
  push.push(events.length ? `📅 ${shortList(events.map(eventLine), 3)}` : "📅 Nothing on the calendar");
  if (restToday.length) push.push(`✅ ${starred.length ? "Also due today" : "Due today"}: ${shortList(restToday.map((t) => t.title), 3)}`);
  if (restOverdue.length) push.push(`⚠️ ${starred.length ? "Other overdue" : "Overdue"} (${restOverdue.length}): ${shortList(restOverdue.map((t) => t.title), 3)}`);
  if (!dueToday.length && !overdue.length) push.push("✅ No tasks due");

  // Bell: everything, one item per line.
  const bell: string[] = [];
  if (starred.length) {
    bell.push(`★ Don't miss (${starred.length})`);
    for (const t of starred) bell.push(`• ${taskLine(t)}${t.due_date < today ? ` — was due ${fmtDay(t.due_date, today)}` : ""}`);
    bell.push("");
  }
  bell.push(events.length ? `📅 Appointments (${events.length})` : "📅 Nothing on the calendar today");
  for (const e of events) bell.push(`• ${eventLine(e)}${e.location ? ` — ${e.location}` : ""}`);
  if (restToday.length) {
    bell.push("", `✅ ${starred.length ? "Also due today" : "Due today"} (${restToday.length})`);
    for (const t of restToday) bell.push(`• ${taskLine(t)}`);
  }
  if (restOverdue.length) {
    bell.push("", `⚠️ ${starred.length ? "Other overdue" : "Overdue"} (${restOverdue.length})`);
    for (const t of restOverdue) bell.push(`• ${taskLine(t)} — was due ${fmtDay(t.due_date, today)}`);
  }
  if (!dueToday.length && !overdue.length) bell.push("", "✅ No tasks due today and nothing overdue");

  return {
    title,
    pushBody: `${counts.join(" · ")}\n${push.join("\n")}`,
    bellBody: bell.join("\n"),
    events: events.length,
    dueToday: dueToday.length,
    overdue: overdue.length,
    starred: starred.length,
  };
}
