// Shared types + small helpers for the Projects & To-Dos page and its sync.

import type { SupabaseClient } from "@supabase/supabase-js";
import { wallToEpoch } from "./ics-read";

/** "personal" is Chris's own; "jamie" is Jamie's; "both" = personal + business. */
export type ProjectScope = "personal" | "business" | "both" | "jamie";
export type ProjectStatus = "active" | "on_hold" | "done";

export type ProjectRow = {
  id: string;
  name: string;
  notes: string | null;
  scope: ProjectScope;
  status: ProjectStatus;
  due_date: string | null;
  due_time: string | null;
  sort_order: number;
  /** A PROJECT_COLORS key, picked on the card. Null/undefined = one picked from its id. */
  color?: string | null;
};

/** The card colours you can pick on Projects. Saved by key, so a shade can be
 *  tuned here later without touching the saved rows. */
export const PROJECT_COLORS = {
  blue: { label: "Blue", hex: "#2f7de1" },
  coral: { label: "Coral", hex: "#e0533d" },
  orange: { label: "Orange", hex: "#ec8a1f" },
  sunny: { label: "Sunny", hex: "#d9a514" },
  green: { label: "Green", hex: "#2f9e5b" },
  teal: { label: "Teal", hex: "#0f9488" },
  purple: { label: "Purple", hex: "#8a4fd1" },
  pink: { label: "Pink", hex: "#d4488e" },
} as const;
export type ProjectColor = keyof typeof PROJECT_COLORS;
export const PROJECT_COLOR_KEYS = Object.keys(PROJECT_COLORS) as ProjectColor[];
export const isProjectColor = (v: unknown): v is ProjectColor =>
  typeof v === "string" && Object.prototype.hasOwnProperty.call(PROJECT_COLORS, v);

/** A project's colour: the one picked, else a steady one from its id. */
export function projectColorKey(p: Pick<ProjectRow, "id" | "color">): ProjectColor {
  if (isProjectColor(p.color)) return p.color;
  let h = 0;
  for (const ch of p.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PROJECT_COLOR_KEYS[h % PROJECT_COLOR_KEYS.length];
}
export const projectHex = (p: Pick<ProjectRow, "id" | "color">) => PROJECT_COLORS[projectColorKey(p)].hex;

/** A new project's colour: the first one no other project has yet. */
export function nextProjectColor(used: (string | null | undefined)[]): ProjectColor {
  const taken = new Set(used);
  return PROJECT_COLOR_KEYS.find((k) => !taken.has(k)) ?? PROJECT_COLOR_KEYS[used.length % PROJECT_COLOR_KEYS.length];
}

export type TaskRow = {
  id: string;
  project_id: string | null;
  title: string;
  notes: string | null;
  scope: ProjectScope;
  due_date: string | null;
  due_time: string | null;
  done: boolean;
  done_at: string | null;
  sort_order: number;
  updated_at: string;
  created_at?: string;
  /** Apple Reminders list it syncs with. Null = made here, not on the phone yet. */
  reminder_list?: string | null;
  /** Starred. Mirrors the Reminder's flag. */
  important?: boolean;
  /** "Nudge me on" day: brings it back up without being a due date. */
  nudge_date?: string | null;
  // The rest of a Reminder's details. Undefined until projects_reminder_fields.sql is run.
  repeat_rule?: RepeatRule | null;
  /** Minutes before the due time to alert (0 = at the time). */
  early_reminder_minutes?: number | null;
  priority?: Priority | null;
  tags?: string[] | null;
  url?: string | null;
  location?: string | null;
  /** Last time a repeating to-do was ticked (it moves on instead of finishing). */
  last_done_at?: string | null;
};

/** Where a new project goes: after every card, so it doesn't jump ahead of an
 *  order picked in Projects → Arrange. */
export async function nextProjectSortOrder(
  supabase: SupabaseClient,
  userId: string,
): Promise<number> {
  const { data } = await supabase.from("projects").select("sort_order").eq("user_id", userId)
    .order("sort_order", { ascending: false }).limit(1).maybeSingle();
  return ((data?.sort_order as number | undefined) ?? 0) + 1;
}

/** Every to-do column the page reads; the details ones need projects_reminder_fields.sql. */
export const TASK_COLUMNS_BASE = "id,project_id,title,notes,scope,due_date,due_time,done,done_at,sort_order,updated_at,created_at,reminder_list,important,nudge_date";
export const TASK_COLUMNS = `${TASK_COLUMNS_BASE},repeat_rule,early_reminder_minutes,priority,tags,url,location,last_done_at`;

// Reminders' Repeat choices (hourly left out — a to-do list doesn't need it).
export type RepeatRule = "daily" | "weekdays" | "weekends" | "weekly" | "biweekly" | "monthly" | "every_3_months" | "every_6_months" | "yearly";
export const REPEAT_LABEL: Record<RepeatRule, string> = {
  daily: "Daily", weekdays: "Weekdays", weekends: "Weekends", weekly: "Weekly", biweekly: "Every 2 weeks",
  monthly: "Monthly", every_3_months: "Every 3 months", every_6_months: "Every 6 months", yearly: "Yearly",
};
export const isRepeatRule = (v: unknown): v is RepeatRule => typeof v === "string" && v in REPEAT_LABEL;

/** The next day a repeating to-do comes due after `from` ("YYYY-MM-DD").
 *  Months keep the day of the month, landing on the last day when it's short. */
export function nextRepeatDate(from: string, rule: RepeatRule): string {
  const [y, m, d] = from.split("-").map(Number);
  const day = (n: number) => new Date(Date.UTC(y, m - 1, d + n));
  const iso = (dt: Date) => dt.toISOString().slice(0, 10);
  const months = (n: number) => {
    const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
    return iso(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
  };
  const nextWhere = (ok: (dow: number) => boolean) => {
    for (let n = 1; n <= 7; n++) if (ok(day(n).getUTCDay())) return iso(day(n));
    return iso(day(1));
  };
  switch (rule) {
    case "daily": return iso(day(1));
    case "weekdays": return nextWhere((w) => w >= 1 && w <= 5);
    case "weekends": return nextWhere((w) => w === 0 || w === 6);
    case "weekly": return iso(day(7));
    case "biweekly": return iso(day(14));
    case "monthly": return months(1);
    case "every_3_months": return months(3);
    case "every_6_months": return months(6);
    case "yearly": return months(12);
  }
}

const MONTH_STEPS: Partial<Record<RepeatRule, number>> = { monthly: 1, every_3_months: 3, every_6_months: 6, yearly: 12 };

/** Where a repeating to-do goes when it's ticked: its next date after today.
 *  Stepping once from the due date left a late one still late (a daily ticked
 *  5 days late moved to 4 days ago and needed ticking 5 times). Month steps
 *  count from the due date itself, so a run of short months in one tick
 *  doesn't wear the day down (Jan 31 ticked in May goes to May 31, not 28). */
export function nextRepeatAfter(from: string, rule: RepeatRule, today: string): string {
  const step = MONTH_STEPS[rule];
  if (step) {
    const [y, m, d] = from.split("-").map(Number);
    for (let k = 1; k <= 1200; k++) {
      const n = step * k;
      const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
      const next = new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
      if (next > today) return next;
    }
  }
  let next = nextRepeatDate(from, rule);
  for (let i = 0; next <= today && i < 40000; i++) next = nextRepeatDate(next, rule);
  return next;
}

// Reminders' Early Reminder choices, in minutes before the due time.
export const EARLY_REMINDER_CHOICES: { minutes: number; label: string }[] = [
  { minutes: 0, label: "At the time" }, { minutes: 5, label: "5 minutes before" }, { minutes: 15, label: "15 minutes before" },
  { minutes: 30, label: "30 minutes before" }, { minutes: 60, label: "1 hour before" }, { minutes: 120, label: "2 hours before" },
  { minutes: 1440, label: "1 day before" }, { minutes: 2880, label: "2 days before" }, { minutes: 10080, label: "1 week before" },
];
export const earlyReminderLabel = (m: number | null | undefined) =>
  m == null ? "None" : EARLY_REMINDER_CHOICES.find((c) => c.minutes === m)?.label ?? `${m} minutes before`;

export type Priority = "low" | "medium" | "high";
export const PRIORITY_LABEL: Record<Priority, string> = { low: "Low", medium: "Medium", high: "High" };
/** Reminders' "!", "!!", "!!!" */
export const PRIORITY_MARK: Record<Priority, string> = { low: "!", medium: "!!", high: "!!!" };
/** "High", "high", "!!!", or Apple's numbers (1 = high, 5 = medium, 9 = low; 0 = none). */
export function parsePriority(v: unknown): Priority | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  if (typeof v === "number" || /^\d+$/.test(String(v).trim())) {
    const n = Number(v);
    return n === 0 ? null : n <= 4 ? "high" : n === 5 ? "medium" : "low";
  }
  const s = String(v).trim().toLowerCase();
  if (s === "high" || s === "!!!") return "high";
  if (s === "medium" || s === "!!") return "medium";
  if (s === "low" || s === "!") return "low";
  if (s === "none") return null;
  return undefined;
}

/** Tags from a list, or text split on commas / new lines; "#" dropped, no repeats. */
export function parseTags(v: unknown): string[] | null {
  const raw = Array.isArray(v) ? v.flat(2) : typeof v === "string" ? v.split(/[,\n]/) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") continue;
    const t = x.trim().replace(/^#+/, "").trim().slice(0, 40);
    if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
  }
  return out.length ? out.slice(0, 20) : null;
}

/** "example.com/x" -> "https://example.com/x"; anything that isn't a web link -> null. */
export function normalizeUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch { return null; }
}

/** Where a to-do made in the app lands on the phone. */
export const APP_REMINDER_LIST = "Money App";
export const listOf = (t: { reminder_list?: string | null }) => t.reminder_list?.trim() || APP_REMINDER_LIST;

export const SCOPES: ProjectScope[] = ["personal", "jamie", "business", "both"];
export const SCOPE_LABEL: Record<ProjectScope, string> = { personal: "Personal", jamie: "Jamie", business: "Business", both: "Personal + Business" };
/** Personal-only copy: the scopes a picker offers. Money App also offered
 *  Jamie, Business and Personal + Business; this app has one person, no business. */
export const PICKER_SCOPES: ProjectScope[] = ["personal"];

/** Which side of the app a to-do list, calendar or BoxingRX list is shown on.
 *  personal = Chris's own · jamie = Jamie's own · business = the gym ·
 *  household = Chris + Jamie, no business (Personal's Everything / Chris & Jamie tabs) ·
 *  chris = Chris + the business (Global's Chris Only) · all = everything (Global). */
export type TodoSide = "personal" | "jamie" | "business" | "household" | "chris" | "all";
const SIDE_SCOPES: Record<TodoSide, readonly ProjectScope[]> = {
  personal: ["personal", "both"],
  jamie: ["jamie"],
  business: ["business", "both"],
  household: ["personal", "jamie", "both"],
  chris: ["personal", "business", "both"],
  all: SCOPES,
};
export const isTodoSide = (v: unknown): v is TodoSide => typeof v === "string" && v in SIDE_SCOPES;
export const inSide = (scope: unknown, side: TodoSide) => SIDE_SCOPES[side].includes(scope as ProjectScope);
/** BoxingRX's own task list (from the gym dashboard) only belongs where the business does. */
// Personal-only copy: there is no gym task list to pull in.
export const sideShowsGym = (side: TodoSide) => { void side; return false; };
/** The side a new to-do made from this view belongs to. */
export const defaultScopeFor = (side: TodoSide): ProjectScope =>
  side === "jamie" ? "jamie" : side === "business" ? "business" : "personal";

/** Whose a Reminders list or a linked calendar is, from its name: gym names
 *  ("RX", "RX - Admin", "BoxingRX"...) are Business, names with "Jamie" are
 *  Jamie's, the rest are Chris's. A gym list shared with Jamie stays Business. */
export function scopeForName(name: string | null | undefined): ProjectScope {
  if (name && /\bRX\b|boxing/i.test(name)) return "business";
  if (name && /\bjamie\b/i.test(name)) return "jamie";
  return "personal";
}

/** Who each person tab on the Personal side shows. */
export function sideForPerson(person: string): TodoSide {
  return person === "jamie" ? "jamie" : person === "joint" || person === "all" ? "household" : "personal";
}
/** Who each Global sub-tab shows. */
export function sideForGlobalSub(sub: string): TodoSide {
  return sub === "jamie" ? "jamie" : sub === "chrisonly" ? "chris" : "all";
}
export const STATUSES: ProjectStatus[] = ["active", "on_hold", "done"];

export const isScope = (v: unknown): v is ProjectScope => SCOPES.includes(v as ProjectScope);
export const isStatus = (v: unknown): v is ProjectStatus => STATUSES.includes(v as ProjectStatus);

/** The tag written into a Reminder's notes so the Shortcut can find it again. */
export const REMINDER_TAG_PREFIX = "MoneyApp#";
export const reminderTag = (taskId: string) => `${REMINDER_TAG_PREFIX}${taskId}`;

const UUID_RE = /MoneyApp#([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
export function taskIdFromNotes(notes: unknown): string | null {
  if (typeof notes !== "string") return null;
  const m = UUID_RE.exec(notes);
  return m ? m[1].toLowerCase() : null;
}

/** Parse a date the way the iPhone Shortcut sends it: ISO, or the phone's own
 *  text like "Oct 8, 2026 at 5:00 PM" or "10/8/2026, 5:00 PM". Returns epoch ms
 *  or null. Text with no time zone is the phone's clock, read as Pacific — not
 *  the server's (UTC), which would put "12:00 PM" at 5 AM. */
export function parseLooseDate(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const s = v.trim().replace(/\s+at\s+/i, " ").replace(/[\u202f\u00a0]/g, " ");
  if (!s) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2}|\b(?:GMT|UTC)\b.*)$/i.test(s)) {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : ms;
  }
  // The wall-clock reading, as if it were UTC, then shifted to Pacific.
  const wall = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s)
    : /^\d{4}-\d{2}-\d{2}[T ]/.test(s) ? Date.parse(`${s.replace(" ", "T")}Z`)
    : Date.parse(`${s} UTC`);
  if (!Number.isNaN(wall)) return wallToEpoch(wall, "America/Los_Angeles");
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

/** "YYYY-MM-DD" or null. Accepts a plain date, an ISO timestamp, or the phone's
 *  own date text (read as a Pacific calendar day, like the rest of the app). */
export function normalizeDueDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s) return null;
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(s);
  if (iso) return iso[1];
  const ms = parseLooseDate(s);
  if (ms === null) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(ms));
}

export function normTitle(t: string): string {
  return t.trim().replace(/\s+/g, " ").toLowerCase();
}

/** How long a to-do with a time takes up on a calendar. */
export const TIMED_TASK_MINUTES = 30;

/** "HH:MM" (24h) or null. Accepts "9:05", "09:05", "9:05 AM", "9 PM". */
export function normalizeDueTime(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([AaPp][Mm])?\s*$/.exec(v);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

/** "13:30" -> "1:30 PM", "09:00" -> "9 AM". */
export function fmtDueTime(t: string | null | undefined): string {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

/** "HH:MM" plus some minutes, capped at 23:59 so it stays on the same day. */
export function addMinutes(t: string, mins: number): string {
  const [h, m] = t.split(":").map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + mins);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** "Oct 25" — the year only when it isn't this one. */
export function fmtDay(d: string, today: string): string {
  return new Date(`${d}T12:00:00`).toLocaleDateString("en-US", d.slice(0, 4) === today.slice(0, 4)
    ? { month: "short", day: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
}
/** "Today", "Tomorrow", "Yesterday" or "Oct 25", plus the time if it has one. */
export function dueLabel(d: string, t: string | null | undefined, today: string): string {
  const off = Math.round((Date.parse(`${d}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  const day = off === 0 ? "Today" : off === 1 ? "Tomorrow" : off === -1 ? "Yesterday" : fmtDay(d, today);
  return t ? `${day} · ${fmtDueTime(t)}` : day;
}
