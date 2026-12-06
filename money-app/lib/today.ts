import "server-only";
import { cookies, headers } from "next/headers";
import { decodeSpot, WX_HERE_COOKIE, WX_PLACE_COOKIE } from "@/lib/weather-location";
import { createClient } from "@/lib/supabase/server";
import { nowPacific, todayLocalISO } from "@/lib/date-utils";
import { loadCalendarEvents, type CalendarEvent } from "@/lib/calendar-events";
import { minutesOf } from "@/lib/daily-brief";
import { gymFetch, gymMachineHeaders } from "@/lib/gym-dashboard-auth";
import { GYM_TASKS_URL, notesText, type GymTask } from "@/lib/gym-tasks";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { buildBillReminder, type ReminderBill } from "@/lib/bill-reminder";
import { isSnoozed } from "@/lib/bill-status";
import { billOwnerResolver } from "@/lib/money-alerts";
import { getSelectedPerson, ownersForPerson, type Person } from "@/lib/person";
import { getGlobalSub, type GlobalSub } from "@/lib/view";
import { inSide, projectHex, sideShowsGym, type ProjectRow, type ProjectScope, type TodoSide } from "@/lib/projects";

// Everything the top of the Today tab shows: the calendar, the to-dos that are
// due, the bills about to come out, and the weather. Each source is loaded on
// its own and fails on its own — a calendar that won't answer costs its own
// card, never the whole screen.

export type TodayPage = "personal" | "business" | "global";


export type TodayEvent = {
  id: string;
  title: string;
  allDay: boolean;
  time: string | null;
  location: string | null;
  color?: string;
  calendar?: string;
  /** Whose it is, read off the calendar's name. */
  scope: ProjectScope;
  /** Minutes after midnight (all-day = -1), for sorting and "next up". */
  minutes: number;
  /** Set when it's a Google event you can change — tap or swipe to edit or delete it. */
  google?: { calendarId: string; eventId: string };
};

export type TodayTask = {
  id: string;
  title: string;
  dueDate: string;
  dueTime: string | null;
  important: boolean;
  source: "moneyapp" | "boxingrx";
  /** A business (or BoxingRX) to-do: shown in its own section on the card. */
  business: boolean;
  /** Its notes, shown in the pop-up a tap on the card opens. */
  notes?: string | null;
};

export type TodayBill = {
  id: string;
  payee: string;
  amount: number;
  dueDate: string;
  autopay: boolean;
  affectsCredit: boolean;
  scope: "personal" | "business";
  /** The account/card it's paid from, as Bill Pay names it. */
  payFrom: string | null;
};

/** An open project — one of MoneyApp's own, or a project on the gym
 *  dashboard's Tasks (a name its tasks share). */
export type TodayProject = {
  id: string;
  name: string;
  /** The dot colour (the one the Projects board shows). */
  color: string;
  scope: ProjectScope;
  onHold: boolean;
  dueDate: string | null;
  /** Open to-dos in it. */
  openTasks: number;
  source: "moneyapp" | "boxingrx";
  /** Its full page: its to-do list here, or the gym's Projects board. A tap
   *  on the Today card opens a pop-up; this is the pop-up's link out. */
  href: string;
  notes: string | null;
  /** Its open to-dos, soonest first, for the pop-up. */
  tasks: TodayProjectTask[];
};

export type TodayProjectTask = {
  id: string;
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  important: boolean;
};

/** Soonest due first (no date last), then starred, then by name. */
function byDue(a: TodayProjectTask, b: TodayProjectTask): number {
  return (
    (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
    (a.dueTime ?? "99").localeCompare(b.dueTime ?? "99") ||
    Number(b.important) - Number(a.important) ||
    a.title.localeCompare(b.title)
  );
}

export type TodayWeather = {
  place: string | null;
  /** Where `place` came from: picked in Settings, the phone's location, or the network's. */
  source: "pinned" | "device" | "network";
  temp: number;
  code: number;
  isDay: boolean;
  high: number;
  low: number;
  rainChance: number | null;
  hours: { label: string; temp: number; code: number; isDay: boolean; rain: number | null }[];
};

export type TodayData = {
  today: string;
  nowMinutes: number;
  side: TodoSide;
  events: TodayEvent[];
  tomorrow: TodayEvent[];
  /** Events by day (ISO date) for a window around today, so the Schedule
   *  card's ‹ › arrows flip days without a reload. */
  days: Record<string, TodayEvent[]>;
  calendarProblems: string[];
  tasks: TodayTask[];
  showsGym: boolean;
  bills: TodayBill[];
  billPayHref: string;
  /** Open projects (not finished), MoneyApp's first in board order, then the gym's. */
  projects: TodayProject[];
  projectsHref: string;
  tasksHref: string;
  /** The Tasks page on the Business side, for the card's Business section. */
  businessTasksHref: string;
  /** The list mixes more than one side, so every row says whose it is. */
  mixed: boolean;
};

/** Which people's calendars and to-dos the Today tab shows on each page.
 *  Personal shows the personal side and Business the gym; the switch at the
 *  top (Business on the Personal tab, Personal on the Business tab) shows both
 *  together (Chris's whole day, like the 7 AM summary).
 *  Global follows its own sub-tab. Jamie's tab is always just Jamie. */
function sideFor(page: TodayPage, person: Person, sub: GlobalSub, all: boolean): TodoSide {
  if (page === "global") return sub === "jamie" ? "jamie" : sub === "business" ? "business" : sub === "chrisonly" || sub === "chris" ? "chris" : "all";
  if (person === "jamie" && page === "personal") return "jamie";
  if (page === "business") return all ? "chris" : "business";
  if (person === "joint" || person === "all") return all ? "all" : "household";
  return all ? "chris" : "personal";
}

/** Whether the switch applies on this page (not Global, not Jamie's tab). */
// Personal-only copy: no Business things to mix in, so no toggle.
export function todayCanToggle(page: TodayPage, person: Person): boolean {
  void page;
  void person;
  return false;
}

/** The side mixes business with anyone's personal things. */
const MIXED: ReadonlySet<TodoSide> = new Set(["chris", "all"]);

/** How far the Schedule card's arrows reach, in days before / after today. */
export const SCHEDULE_BACK = 7;
export const SCHEDULE_AHEAD = 21;

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function titleCase(name: string): string {
  return name.replace(/(^|[\s'-])(\p{Ll})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

function toEvent(e: CalendarEvent): TodayEvent {
  return {
    id: `${e.feedId}:${e.id}:${e.date}`,
    title: e.title,
    allDay: e.allDay,
    time: e.time,
    location: e.location,
    color: e.color,
    calendar: e.calendar,
    scope: e.scope,
    minutes: e.allDay ? -1 : minutesOf(e.time),
    google: e.google?.writable ? { calendarId: e.google.calendarId, eventId: e.google.eventId } : undefined,
  };
}

const byTime = (a: TodayEvent, b: TodayEvent) => a.minutes - b.minutes || a.title.localeCompare(b.title);

/** Chris's open tasks on the gym dashboard (its /tasks list), undated ones too. */
async function loadGymOpenTasks(): Promise<GymTask[]> {
  if (!gymMachineHeaders().authorization) return [];
  const res = await gymFetch("/api/moneyapp/tasks", "today");
  const body = (await res?.json().catch(() => null)) as { tasks?: GymTask[] } | null;
  return body?.tasks ?? [];
}

function gymTasksDue(tasks: GymTask[], today: string): TodayTask[] {
  return tasks
    .filter((t) => t.due && t.due <= today)
    .map((t) => ({
      id: t.id,
      // "Maria Guerrero: Fw" — a bare "Fw" says nothing.
      title: t.contact_name ? `${titleCase(t.contact_name)}: ${t.title}` : t.title,
      dueDate: t.due!,
      dueTime: null,
      important: t.priority === "urgent" || t.priority === "high",
      source: "boxingrx" as const,
      business: true,
      notes: notesText(t.notes) || null,
    }));
}

export async function loadGymTasksDue(today: string): Promise<TodayTask[]> {
  return gymTasksDue(await loadGymOpenTasks(), today);
}

/** The gym dashboard's projects are the names its tasks share (its Projects
 *  board groups them the same way), so they come straight from the task list:
 *  one per name, with its open task count and soonest due date. */
function gymProjects(tasks: GymTask[]): TodayProject[] {
  const byName = new Map<string, TodayProject>();
  for (const t of tasks) {
    const name = (t.project ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const p = byName.get(key) ?? {
      id: `gym:${key}`,
      name,
      color: projectHex({ id: `gym:${key}`, color: null }),
      scope: "business" as const,
      onHold: false,
      dueDate: null,
      openTasks: 0,
      source: "boxingrx" as const,
      href: `${GYM_TASKS_URL}?bucket=projects`,
      notes: null,
      tasks: [],
    };
    p.openTasks += 1;
    p.tasks.push({ id: t.id, title: t.contact_name ? `${t.title} · ${t.contact_name}` : t.title, dueDate: t.due ?? null, dueTime: null, important: false });
    if (t.due && (!p.dueDate || t.due < p.dueDate)) p.dueDate = t.due;
    byName.set(key, p);
  }
  for (const p of byName.values()) p.tasks.sort(byDue);
  return [...byName.values()].sort(
    (a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.name.localeCompare(b.name),
  );
}

/** MoneyApp's own open projects in board order, with their open to-do counts.
 *  Card colours need projects_color.sql; until it's run, read without it. */
async function loadOpenProjects(supabase: Awaited<ReturnType<typeof createClient>>, userId: string): Promise<{ rows: ProjectRow[]; tasksByProject: Map<string, TodayProjectTask[]> }> {
  const cols = "id,name,notes,scope,status,due_date,due_time,sort_order";
  const read = (c: string) =>
    supabase.from("projects").select(c).eq("user_id", userId).neq("status", "done").order("sort_order").order("created_at");
  const [projects, open] = await Promise.all([
    read(`${cols},color`).then((r) => (r.error ? read(cols) : r)),
    // Finished to-dos stay in the table, so only the open ones are read.
    fetchAllRows<OpenTaskRow>((from, to) =>
      supabase
        .from("project_tasks")
        .select("id,project_id,title,due_date,due_time,important")
        .eq("user_id", userId)
        .eq("done", false)
        .not("project_id", "is", null)
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: OpenTaskRow[] | null; error: { message: string } | null }>,
    ),
  ]);
  const tasksByProject = new Map<string, TodayProjectTask[]>();
  for (const t of open.data ?? []) {
    const list = tasksByProject.get(t.project_id) ?? [];
    list.push({ id: t.id, title: t.title, dueDate: t.due_date ?? null, dueTime: t.due_time ?? null, important: !!t.important });
    tasksByProject.set(t.project_id, list);
  }
  for (const list of tasksByProject.values()) list.sort(byDue);
  return { rows: ((projects.data ?? []) as unknown as ProjectRow[]), tasksByProject };
}

type OpenTaskRow = { id: string; project_id: string; title: string; due_date: string | null; due_time: string | null; important: boolean | null };

/** The Today tab's day: `off` is the page's own side, `on` is what the switch
 *  shows (both sides together), or null where the switch doesn't apply
 *  (Global, Jamie's tab). Everything is read once and both views are built
 *  from it, so flipping it is instant — no reload, nothing remembered. */
export async function loadToday(page: TodayPage): Promise<{ off: TodayData; on: TodayData | null } | null> {
  const [person, sub] = await Promise.all([getSelectedPerson(), getGlobalSub()]);
  const canToggle = todayCanToggle(page, person);
  return loadSides(page, person, sub, sideFor(page, person, sub, false), canToggle ? sideFor(page, person, sub, true) : null);
}

/** The "Your day" page (/day, where the 7 AM summary opens): Chris's whole
 *  day, the same set the summary is built from — his personal and business
 *  calendars and to-dos, the BoxingRX list, and his bills; Jamie's stay out.
 *  It doesn't follow the profile or side picked elsewhere in the app. */
export async function loadDay(): Promise<TodayData | null> {
  // Exactly the Personal Today tab with Business switched on.
  const day = await loadSides("personal", "combined", "all", "personal", "chris");
  return day?.on ?? null;
}

async function loadSides(page: TodayPage, person: Person, sub: GlobalSub, offSide: TodoSide, onSide: TodoSide | null): Promise<{ off: TodayData; on: TodayData | null } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const today = todayLocalISO();
  const tomorrow = addDays(today, 1);
  // The Schedule card can step back a week and ahead three.
  const calFrom = addDays(today, -SCHEDULE_BACK);
  const calTo = addDays(today, SCHEDULE_AHEAD);
  const now = nowPacific();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const needsGym = sideShowsGym(offSide) || (onSide !== null && sideShowsGym(onSide));
  const [y, m] = today.split("-").map(Number);

  const [cal, taskRows, gymOpen, billSummary, projectData] = await Promise.all([
    loadCalendarEvents(supabase, user.id, calFrom, calTo).catch(() => ({ events: [] as CalendarEvent[], errors: [{ name: "Calendar" }] })),
    supabase
      .from("project_tasks")
      .select("id,title,scope,due_date,due_time,important,notes")
      .eq("user_id", user.id)
      .eq("done", false)
      .lte("due_date", today)
      .then((r) => r.data ?? [], () => []),
    needsGym ? loadGymOpenTasks().catch(() => [] as GymTask[]) : Promise.resolve([] as GymTask[]),
    // Read-only: the Bill Pay page and the daily cron do the ledger matching.
    buildBillReminder(supabase, user.id, y, m, today, { autoMatch: false }).catch(() => null),
    loadOpenProjects(supabase, user.id).catch(() => ({ rows: [] as ProjectRow[], tasksByProject: new Map<string, TodayProjectTask[]>() })),
  ]);
  const gymTasks = gymTasksDue(gymOpen, today);
  const gymProjectList = gymProjects(gymOpen);
  const ownProjects: TodayProject[] = projectData.rows.map((p) => ({
    id: p.id,
    name: p.name,
    color: projectHex(p),
    scope: p.scope,
    onHold: p.status === "on_hold",
    dueDate: p.due_date ?? null,
    openTasks: projectData.tasksByProject.get(p.id)?.length ?? 0,
    source: "moneyapp" as const,
    href: `/projects/tasks?list=${encodeURIComponent(`project:${p.id}`)}&from=today`,
    notes: p.notes?.trim() || null,
    tasks: projectData.tasksByProject.get(p.id) ?? [],
  }));
  const ownerOf = billSummary?.unpaid.some((b) => b.scope === "personal")
    ? await billOwnerResolver(supabase, user.id).catch(() => null)
    : null;

  const build = (side: TodoSide, all: boolean): TodayData => {
    const mine = cal.events.filter((e) => inSide(e.scope, side));
    const events = mine.filter((e) => e.date === today).map(toEvent).sort(byTime);
    const tomorrowEvents = mine.filter((e) => e.date === tomorrow).map(toEvent).sort(byTime);
    const days: Record<string, TodayEvent[]> = {};
    for (const e of mine) (days[e.date] ??= []).push(toEvent(e));
    for (const k in days) days[k].sort(byTime);
    const showsGym = sideShowsGym(side);

    const tasks: TodayTask[] = [
      ...taskRows
        .filter((t) => t.due_date && inSide(t.scope, side))
        .map((t) => ({
          id: t.id as string,
          title: t.title as string,
          dueDate: t.due_date as string,
          dueTime: (t.due_time as string | null) ?? null,
          important: !!t.important,
          source: "moneyapp" as const,
          business: t.scope === "business",
          notes: (t.notes as string | null) ?? null,
        })),
      ...(showsGym ? gymTasks : []),
    ].sort((a, b) =>
      // Late ones first (oldest at the top), then today's by time.
      a.dueDate.localeCompare(b.dueDate) ||
      (a.dueTime ?? "99").localeCompare(b.dueTime ?? "99") ||
      Number(b.important) - Number(a.important) ||
      a.title.localeCompare(b.title),
    );

    // Chris's view (personal, or with Business on) opens his own list; the card's Business
    // section links the Business side on its own.
    const tasksSide = side === "personal" || side === "chris" ? "" : side === "all" || side === "household" ? "?side=all" : `?side=${side}`;

    return {
      today,
      nowMinutes,
      side,
      events,
      tomorrow: tomorrowEvents,
      days,
      calendarProblems: cal.errors.map((e) => e.name),
      tasks,
      showsGym,
      bills: billSummary ? billsDue(billSummary, ownerOf, today, page, person, sub, all) : [],
      billPayHref: page === "business" && !all ? "/business/bill-pay" : page === "personal" && !all ? "/bills" : "/global/bill-pay",
      projects: [...ownProjects.filter((p) => inSide(p.scope, side)), ...(showsGym ? gymProjectList : [])],
      projectsHref: `/projects${tasksSide}`,
      tasksHref: `/projects/tasks${tasksSide}`,
      businessTasksHref: "/projects/tasks?side=business",
      mixed: MIXED.has(side),
    };
  };

  return { off: build(offSide, false), on: onSide ? build(onSide, true) : null };
}

/** Open bills due in the next three days, or already past due this month. */
function billsDue(
  summary: Awaited<ReturnType<typeof buildBillReminder>>,
  ownerOf: ((payFrom: string | null) => string) | null,
  today: string,
  page: TodayPage,
  person: Person,
  sub: GlobalSub,
  all: boolean,
): TodayBill[] {
  const horizon = addDays(today, 3);

  // Same person filter as the Bill Pay badge on each page.
  let owners: Set<string> | null = null;
  let scopes: Set<string> = new Set(["personal", "business"]);
  if (page === "business") { scopes = new Set(all ? ["personal", "business"] : ["business"]); if (all) owners = new Set(ownersForPerson(person)); }
  else if (page === "personal") { scopes = new Set(all ? ["personal", "business"] : ["personal"]); owners = new Set(ownersForPerson(person)); }
  else if (sub === "chrisonly") owners = new Set(["chris", "lennon"]);
  else if (sub === "jamie") { owners = new Set(["jamie"]); scopes = new Set(["personal"]); }

  // A snoozed bill (an HOA check the trustees cash whenever) stays off the
  // card until its snooze day.
  const due = summary.unpaid.filter((b) => b.dueDate <= horizon && scopes.has(b.scope) && !isSnoozed(b.snoozedUntil, today));
  const keep = (b: ReminderBill) => b.scope === "business" || !owners || !ownerOf || owners.has(ownerOf(b.payFrom));

  return due.filter(keep).map((b) => ({
    id: b.billId,
    payee: b.payee,
    amount: b.amount,
    dueDate: b.dueDate,
    autopay: b.autopay,
    affectsCredit: b.affectsCredit,
    scope: b.scope,
    payFrom: b.payFrom,
  }));
}

// ── Weather ────────────────────────────────────────────────────────────────

/** Used when the request carries no location (local builds, some networks). */
const FALLBACK = { lat: 34.1425, lon: -118.2551, place: "Glendale" };

/** How long the page waits for Open-Meteo before showing no weather. */
const WEATHER_WAIT_MS = 3000;

/** Today's weather. Where for, in order: the place picked in Settings, this
 *  phone's own location (saved by the Today tab once it's shared), then the
 *  network's location (Vercel adds a city and coordinates to every request).
 *  Open-Meteo needs no key; answers are cached for 20 minutes per spot. */
export async function loadWeather(): Promise<TodayWeather | null> {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const pinned = decodeSpot(jar.get(WX_PLACE_COOKIE)?.value);
  const here = decodeSpot(jar.get(WX_HERE_COOKIE)?.value);
  const lat = Number(h.get("x-vercel-ip-latitude"));
  const lon = Number(h.get("x-vercel-ip-longitude"));
  const city = h.get("x-vercel-ip-city");
  const hasIp = Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0) && h.has("x-vercel-ip-latitude");
  const round = (n: number) => Math.round(n * 100) / 100;
  const spot: { lat: number; lon: number; place: string | null; source: TodayWeather["source"] } = pinned
    ? { lat: round(pinned.lat), lon: round(pinned.lon), place: pinned.label, source: "pinned" }
    : here
      ? { lat: round(here.lat), lon: round(here.lon), place: here.label, source: "device" }
      : hasIp
        ? { lat: round(lat), lon: round(lon), place: city ? safeDecode(city) : null, source: "network" }
        : { ...FALLBACK, source: "network" };

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${spot.lat}&longitude=${spot.lon}` +
    "&current=temperature_2m,weather_code,is_day" +
    "&hourly=temperature_2m,weather_code,precipitation_probability,is_day" +
    "&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
    "&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles&forecast_days=2";
  // Hard stop. The abort signal alone didn't hold: production logs show this
  // fetch hanging the full 10 s connect timeout when Open-Meteo didn't answer,
  // and until it settles the page's response stays open — the phone keeps
  // showing the page as still loading. Past this, the strip is simply left out.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), WEATHER_WAIT_MS);
  });
  try {
    return await Promise.race([fetchWeather(url, spot), giveUp]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWeather(
  url: string,
  spot: { place: string | null; source: TodayWeather["source"] },
): Promise<TodayWeather | null> {
  try {
    const res = await fetch(url, { next: { revalidate: 1200 }, signal: AbortSignal.timeout(WEATHER_WAIT_MS) });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      current?: { temperature_2m: number; weather_code: number; is_day: number; time: string };
      hourly?: { time: string[]; temperature_2m: number[]; weather_code: number[]; precipitation_probability?: (number | null)[]; is_day: number[] };
      daily?: { temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max?: (number | null)[] };
    };
    if (!j.current || !j.daily) return null;

    // The next few hours, every 2 hours from the coming hour. The cached answer
    // can be up to 20 minutes old, so "now" comes from the clock, not from it.
    const n = nowPacific();
    const nowKey = `${todayLocalISO()}T${String(n.getHours()).padStart(2, "0")}:00`;
    const start = j.hourly ? j.hourly.time.findIndex((t) => t > nowKey) : -1;
    const hours: TodayWeather["hours"] = [];
    if (j.hourly && start >= 0) {
      for (let i = start; i < j.hourly.time.length && hours.length < 5; i += 2) {
        const hr = Number(j.hourly.time[i].slice(11, 13));
        hours.push({
          label: `${hr % 12 || 12} ${hr < 12 ? "AM" : "PM"}`,
          temp: Math.round(j.hourly.temperature_2m[i]),
          code: j.hourly.weather_code[i],
          isDay: j.hourly.is_day[i] === 1,
          rain: j.hourly.precipitation_probability?.[i] ?? null,
        });
      }
    }

    return {
      place: spot.place,
      source: spot.source,
      temp: Math.round(j.current.temperature_2m),
      code: j.current.weather_code,
      isDay: j.current.is_day === 1,
      high: Math.round(j.daily.temperature_2m_max[0]),
      low: Math.round(j.daily.temperature_2m_min[0]),
      rainChance: j.daily.precipitation_probability_max?.[0] ?? null,
      hours,
    };
  } catch {
    return null;
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
