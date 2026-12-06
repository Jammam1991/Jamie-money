import { cache, Suspense, type ReactNode } from "react";
import Link from "next/link";
import { nowPacific } from "@/lib/date-utils";
import { getSelectedPerson } from "@/lib/person";
import { defaultScopeFor, fmtDueTime } from "@/lib/projects";
import { loadToday, loadWeather, SCHEDULE_AHEAD, SCHEDULE_BACK, todayCanToggle, type TodayBill, type TodayData, type TodayEvent, type TodayPage, type TodayProject, type TodayTask, type TodayWeather } from "@/lib/today";
import { GYM_TASKS_URL } from "@/lib/gym-tasks";
import { ovMoney, type OverviewCard, type OverviewListItem } from "@/lib/overview-hub";
import { OverviewBanner, OverviewCardSheet, OverviewTile } from "@/components/overview/OverviewHub";
import { OverviewHubKeys } from "@/components/overview/OverviewHubClient";
import { loadReadingItems, ReadingList, readingSummary } from "./ReadingCard";
import { ScheduleCard } from "./ScheduleCard";
import { scopeColor } from "./ScopeTag";
import { TodayAllProvider, TodayAllSwitch, TodayScopeToggle } from "./TodayScopeToggle";
import { TodayTasks } from "./TodayTasks";
import { ProjectLine } from "./TodayProjectSheet";
import { WeatherLocator } from "./WeatherLocator";
import { SectionCard, SectionCardPlain } from "./SectionCard";
import { weatherIcon, weatherLabel } from "./weather-codes";
import { BillPayLink, TodayBillRows } from "./TodayBills";

/**
 * The top of the Today tab: what's going on today, in the same card style as
 * the money overview underneath it.
 *
 *  - A "sky" card: the date, "Good morning", and the weather. Its colours
 *    follow the time of day — a sunrise in the morning, blue sky in the
 *    afternoon, a starry night with a moon in the evening.
 *  - Four tiles that each answer one question: what's next on the calendar,
 *    how many tasks are due (and how many are late), how much is about to
 *    come out in bills, and which projects are open. Tap one and its full list
 *    opens in a panel, exactly as the overview's cards do — tick tasks off,
 *    flip calendar days, open a bill or a project.
 *  - A switch on the sky card: on the Personal tab "Business" adds the gym's
 *    calendar, tasks (from the gym dashboard), bills and projects; on the
 *    Business tab "Personal" adds Chris's own. Off each time the tab opens.
 *  - A slim "pick up where you left off" strip when there are reading marks.
 *
 * Every part streams in on its own, so the slow one (a calendar link that takes
 * a few seconds to answer) never holds up the rest, and none of it holds up the
 * money overview below.
 */
export async function TodaySection({ page }: { page: TodayPage }) {
  const person = await getSelectedPerson();
  const canToggle = todayCanToggle(page, person);
  const now = nowPacific();
  const h = now.getHours();
  const greeting = h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const date = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const shortDate = now.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

  return (
    <TodayAllProvider>
      {/* Opens and closes the tiles' panels (shared with the overview's cards). */}
      <OverviewHubKeys />
      <div className="px-4 sm:px-6 pt-3 sm:pt-6 pb-5 sm:pb-6 space-y-3 border-b-4" style={{ borderColor: "var(--card-border)" }}>
        <DayHero greeting={greeting} date={date} shortDate={shortDate} sky={skyFor(h)} toggle={canToggle ? <TodayScopeToggle label={page === "business" ? "Personal" : "Business"} /> : null} />

        <Suspense fallback={<TilesSkeleton />}>
          <Agenda page={page} />
        </Suspense>

        {/* Bookmarks and highlights in Estate / Contracts documents; nothing shows when there are none. */}
        <Suspense fallback={null}>
          <Reading page={page} />
        </Suspense>
      </div>
    </TodayAllProvider>
  );
}

function Block({ h }: { h: string }) {
  return <div className={`rounded-[1.375rem] ${h} animate-pulse`} style={{ background: "var(--surface-2)" }} />;
}

function TilesSkeleton() {
  return (
    <div className={TILE_GRID}>
      <Block h="h-[8.5rem] sm:h-[7.5rem] col-span-2" />
      <Block h="h-[10rem] sm:h-[7.5rem]" />
      <Block h="h-[10rem] sm:h-[7.5rem]" />
      <Block h={`h-[6.5rem] sm:h-[7.5rem] ${PROJECTS_SPAN}`} />
    </div>
  );
}

// ── The sky card ───────────────────────────────────────────────────────────

type Sky = "morning" | "afternoon" | "evening";

function skyFor(h: number): Sky {
  return h >= 5 && h < 12 ? "morning" : h >= 12 && h < 17 ? "afternoon" : "evening";
}

// Literal class strings so Tailwind sees every one of them.
const SKIES: Record<Sky, { bg: string; dark: boolean }> = {
  morning: { bg: "from-amber-100 via-orange-50 to-sky-100", dark: false },
  afternoon: { bg: "from-sky-200 via-sky-100 to-cyan-50", dark: false },
  evening: { bg: "from-indigo-950 via-violet-900 to-fuchsia-900", dark: true },
};

/** A few stars for the night sky: left %, top %, size px. */
const STARS: [number, number, number][] = [
  [6, 20, 2], [18, 70, 1.5], [31, 14, 2], [44, 46, 1.5], [55, 18, 2.5], [63, 78, 1.5], [74, 40, 2], [88, 86, 1.5], [93, 58, 2],
];

function DayHero({ greeting, date, shortDate, sky, toggle }: { greeting: string; date: string; shortDate: string; sky: Sky; toggle: ReactNode }) {
  const s = SKIES[sky];
  const soft = s.dark ? "text-white/75" : "text-stone-600";
  // On a phone it's a slim two-line strip (date + weather, then the greeting),
  // so the calendar and task tiles show without scrolling. From sm up it's the
  // full card: big greeting, weather with the next few hours, sun and clouds.
  return (
    <section
      className={`relative overflow-hidden rounded-[1.25rem] bg-gradient-to-br px-4 py-3 shadow-sm sm:rounded-[1.6rem] sm:p-6 ${s.bg} ${s.dark ? "text-white" : "text-stone-900"}`}
    >
      {sky === "evening" ? (
        <>
          {STARS.map(([x, y, px], i) => (
            <span key={i} aria-hidden className="pointer-events-none absolute rounded-full bg-white/70" style={{ left: `${x}%`, top: `${y}%`, width: px, height: px }} />
          ))}
          {/* A crescent moon: a see-through circle lit from one side by its own inset shadow. */}
          <span
            aria-hidden
            className="pointer-events-none absolute right-[42%] -top-3 h-12 w-12 rounded-full sm:right-16 sm:top-5 sm:h-24 sm:w-24"
            style={{ boxShadow: "inset -10px 7px 0 0 #e0e7ff, 0 0 40px 4px rgba(199,210,254,0.18)" }}
          />
        </>
      ) : (
        <>
          {/* The sun, with a soft glow, and a couple of clouds drifting past it. */}
          <span
            aria-hidden
            className={`pointer-events-none absolute right-[40%] -top-8 h-16 w-16 rounded-full bg-gradient-to-br ${
              sky === "morning"
                ? "from-yellow-200 via-amber-300 to-orange-400 sm:right-14 sm:top-8 sm:h-32 sm:w-32"
                : "from-yellow-100 via-yellow-200 to-amber-300 sm:right-16 sm:-top-8 sm:h-32 sm:w-32"
            }`}
            style={{ boxShadow: sky === "morning" ? "0 0 50px 16px rgba(251,191,36,0.32)" : "0 0 60px 20px rgba(253,224,71,0.42)" }}
          />
          <Cloud className={`hidden sm:block ${sky === "morning" ? "sm:right-32 sm:top-[7.5rem]" : "sm:right-36 sm:top-12"}`} />
          <Cloud className={`hidden scale-75 sm:block ${sky === "morning" ? "sm:right-8 sm:top-[9.5rem]" : "sm:right-10 sm:top-24"}`} />
        </>
      )}

      <div className="relative">
        <div className="flex items-center justify-between gap-3">
          <p className={`min-w-0 truncate text-[10px] font-bold uppercase tracking-[0.16em] sm:text-[11px] sm:tracking-[0.18em] ${soft}`}>
            <span className="sm:hidden">{shortDate}</span>
            <span className="hidden sm:inline">{date}</span>
          </p>
          <Suspense fallback={null}>
            <PhoneWeather soft={soft} />
          </Suspense>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-3 sm:mt-1">
          <h1 className="min-w-0 truncate text-xl font-semibold leading-tight tracking-tight sm:text-[40px] sm:font-extrabold sm:leading-none">
            {greeting}
          </h1>
          {toggle}
        </div>
      </div>

      <Suspense fallback={<div className={`relative mt-5 hidden h-[52px] w-full max-w-sm animate-pulse rounded-2xl sm:block ${s.dark ? "bg-white/10" : "bg-white/50"}`} />}>
        <HeroWeather dark={s.dark} />
      </Suspense>
    </section>
  );
}

/** Both weather spots read it; one fetch per page load. */
const weatherOnce = cache(loadWeather);

/** The phone's one-line weather: "☀️ 64° · 69°/47°". */
async function PhoneWeather({ soft }: { soft: string }) {
  const w = await weatherOnce();
  if (!w) return null;
  return (
    <p className="shrink-0 whitespace-nowrap text-[13px] font-semibold tabular-nums sm:hidden" title={weatherLabel(w.code)}>
      <span aria-hidden>{weatherIcon(w.code, w.isDay)}</span> {w.temp}°
      <span className={`ml-1 text-[11px] font-medium ${soft}`}>
        {w.high}°/{w.low}°{w.rainChance != null && w.rainChance >= 20 ? ` · 💧${w.rainChance}%` : ""}
      </span>
    </p>
  );
}

/** A puffy cloud: three white shapes, faded together as one so the overlaps
 *  don't show. Position (and size, with scale-*) comes from `className`. */
function Cloud({ className }: { className: string }) {
  return (
    <span aria-hidden className={`pointer-events-none absolute h-10 w-20 opacity-80 ${className}`}>
      <span className="absolute bottom-0 left-0 h-5 w-20 rounded-full bg-white" />
      <span className="absolute bottom-2 left-3.5 h-7 w-7 rounded-full bg-white" />
      <span className="absolute bottom-1.5 left-8 h-9 w-9 rounded-full bg-white" />
    </span>
  );
}

/** The full weather row, from sm up (the phone shows PhoneWeather instead). */
async function HeroWeather({ dark }: { dark: boolean }) {
  const w = await weatherOnce();
  const soft = dark ? "text-white/75" : "text-stone-600";
  const chip = dark ? "bg-white/10" : "bg-white/55";
  return (
    <>
      {/* Follow the phone unless a place is picked in Settings. */}
      {w?.source !== "pinned" && <WeatherLocator />}
      {w && (
        // On a wide screen the hours sit beside the temperature, leaving the right side to the sun.
        <div className="relative mt-5 hidden flex-row items-end gap-8 sm:flex">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-[40px] leading-none" aria-hidden>{weatherIcon(w.code, w.isDay)}</span>
            <div className="min-w-0">
              <p className="text-3xl font-extrabold leading-none tabular-nums">{w.temp}°</p>
              <p className={`mt-1 text-[13px] ${soft}`}>
                {weatherLabel(w.code)} · High {w.high}° · Low {w.low}°
                {w.rainChance != null && w.rainChance >= 20 ? ` · 💧${w.rainChance}%` : ""}
              </p>
              <Link
                href="/settings/general#weather"
                className={`text-[12px] underline decoration-dotted underline-offset-2 ${soft}`}
                aria-label="Change weather location"
              >
                {w.source === "device" ? "📍 " : ""}
                {w.place ?? (w.source === "device" ? "Here" : "Set location")}
              </Link>
            </div>
          </div>
          {w.hours.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto">
              {w.hours.slice(0, 4).map((hr) => (
                <div key={hr.label} className={`flex min-w-[3.6rem] flex-col items-center rounded-2xl px-2 py-1.5 ${chip}`}>
                  <span className={`text-[10px] font-semibold whitespace-nowrap ${soft}`}>{hr.label}</span>
                  <span className="text-base leading-tight" aria-hidden>{weatherIcon(hr.code, hr.isDay)}</span>
                  <span className="text-[13px] font-bold tabular-nums">{hr.temp}°</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

// ── Weather ────────────────────────────────────────────────────────────────

export async function WeatherCard() {
  const w = await loadWeather();
  return (
    <>
      {/* Follow the phone unless a place is picked in Settings. */}
      {w?.source !== "pinned" && <WeatherLocator />}
      {w && <WeatherView w={w} />}
    </>
  );
}

/** A slim strip, not a card: the weather is a glance, not a section. */
function WeatherView({ w }: { w: TodayWeather }) {
  return (
    <section
      className="rounded-2xl px-3.5 py-2.5"
      style={{ background: "rgba(43,120,181,0.08)", border: "1px solid rgba(43,120,181,0.18)" }}
    >
      <div className="flex items-center gap-2.5">
        <span className="text-2xl leading-none" aria-hidden>{weatherIcon(w.code, w.isDay)}</span>
        <p className="text-xl font-bold tabular-nums text-foreground leading-none">{w.temp}°</p>
        <p className="min-w-0 flex-1 text-sm text-muted truncate">
          {weatherLabel(w.code)}
          {" · "}
          <Link href="/settings/general#weather" className="underline decoration-dotted underline-offset-2" aria-label="Change weather location">
            {w.source === "device" ? "📍 " : ""}
            {w.place ?? (w.source === "device" ? "Here" : "Set location")}
          </Link>
        </p>
        <p className="text-xs text-muted shrink-0 tabular-nums">
          <span className="font-semibold text-foreground">{w.high}°</span> / {w.low}°
          {w.rainChance != null && w.rainChance >= 20 ? ` · 💧${w.rainChance}%` : ""}
        </p>
      </div>
      {w.hours.length > 0 && (
        <p className="mt-1.5 text-[11px] text-muted tabular-nums truncate">
          {w.hours.slice(0, 4).map((hr, i) => (
            <span key={hr.label}>
              {i > 0 && <span className="text-faint"> · </span>}
              {hr.label} {weatherIcon(hr.code, hr.isDay)} {hr.temp}°
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

// ── The four tiles: calendar, tasks, bills, projects ────────────────────────

// Phone and tablet: Up next across the top, Tasks | Bills, then Projects across
// the bottom (so the first phone screen still shows the calendar, tasks and
// bills). A laptop puts the first three in one row and Projects under them; a
// wide screen fits all four in one row.
const TILE_GRID = "grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-5";
const PROJECTS_SPAN = "col-span-2 lg:col-span-4 xl:col-span-1";

async function Agenda({ page }: { page: TodayPage }) {
  const day = await loadToday(page);
  if (!day) return null;
  if (!day.on) return <AgendaView d={day.off} />;
  return <TodayAllSwitch off={<AgendaView d={day.off} />} on={<AgendaView d={day.on} />} />;
}

/** An event that started under an hour ago is probably still going. Feeds
 *  don't carry end times, so an hour is the guess (same as the Schedule card). */
const NOW_WINDOW = 60;

function AgendaView({ d }: { d: TodayData }) {
  const schedule = scheduleTile(d);
  const tasks = tasksTile(d);
  const bills = billsTile(d);
  const projects = projectsTile(d);
  const noBills = d.bills.length === 0;
  // Only one of this page's views is on screen at a time (the switch swaps
  // them), so the panel ids never clash.
  return (
    <>
      <div className={TILE_GRID}>
        <OverviewTile c={schedule.card} fill={false} compact />
        <OverviewTile c={tasks.card} fill={false} compact />
        {/* No bills due: the tile goes straight to Bill Pay. */}
        <OverviewTile c={bills.card} direct={noBills} fill={false} compact />
        <OverviewTile c={projects.card} span={PROJECTS_SPAN} compact />
      </div>

      <OverviewCardSheet c={schedule.card}>
        <SectionCardPlain>
          <Schedule d={d} collapsed={false} />
        </SectionCardPlain>
      </OverviewCardSheet>
      <OverviewCardSheet c={tasks.card} sub={tasks.sheetSub}>
        <SectionCardPlain>
          <TodayTasks
            tasks={d.tasks}
            today={d.today}
            tasksHref={d.tasksHref}
            businessTasksHref={d.businessTasksHref}
            mixed={d.mixed}
            defaultScope={defaultScopeFor(d.side)}
          />
        </SectionCardPlain>
      </OverviewCardSheet>
      {!noBills && (
        <OverviewCardSheet c={bills.card} sub={bills.sheetSub}>
          <SectionCardPlain>
            <Bills bills={d.bills} today={d.today} href={d.billPayHref} mixed={d.mixed} collapsed={false} />
          </SectionCardPlain>
        </OverviewCardSheet>
      )}
      <OverviewCardSheet c={projects.card} sub={projects.sheetSub}>
        <ProjectsList d={d} />
      </OverviewCardSheet>
    </>
  );
}

function addDays(iso: string, n: number): string {
  const x = new Date(`${iso}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}

/** "Today", "Tomorrow", "Mon" — the bills come from the next three days. */
function dayWord(iso: string, today: string): string {
  if (iso === today) return "Today";
  if (iso === addDays(today, 1)) return "Tomorrow";
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}

/** "Up next: 7 PM", the rest of today underneath, then tomorrow's first. */
function scheduleTile(d: TodayData): { card: OverviewCard } {
  const timed = d.events.filter((e) => !e.allDay);
  const allDay = d.events.filter((e) => e.allDay);
  const nextIdx = timed.findIndex((e) => e.minutes > d.nowMinutes - NOW_WINDOW);
  const next = nextIdx >= 0 ? timed[nextIdx] : null;
  const dot = (e: TodayEvent) => (d.mixed ? scopeColor(e.scope) : undefined);

  const items: OverviewListItem[] = [
    ...allDay.map((e) => ({ when: "All day", label: e.title, dot: dot(e) })),
    ...(next ? timed.slice(nextIdx + 1) : []).map((e) => ({ when: e.time ?? "", label: e.title, dot: dot(e) })),
  ];
  const shown = items.slice(0, 3);
  const extra = items.length - shown.length;
  if (shown.length < 3 && d.tomorrow.length > 0) {
    const t = d.tomorrow.find((e) => !e.allDay) ?? d.tomorrow[0];
    shown.push({ when: "Tomorrow", label: t.allDay || !t.time ? t.title : `${t.time} ${t.title}`, tone: "dim", dot: dot(t) });
  }
  const notes = [
    extra > 0 ? `+${extra} more today` : null,
    d.calendarProblems.length > 0 ? `Couldn't read ${d.calendarProblems.join(", ")}` : null,
  ].filter(Boolean);

  const base = {
    id: "today-schedule",
    tone: "grape" as const,
    icon: "calendar" as const,
    group: "today",
    wide: true,
    href: "/projects/calendar",
    hrefLabel: "Open the calendar",
    visual: shown.length > 0 ? { kind: "list" as const, items: shown, more: notes.join(" · ") || undefined } : undefined,
  };
  if (next) {
    const isNow = next.minutes <= d.nowMinutes;
    return {
      card: {
        ...base,
        title: "Up next",
        value: isNow ? "Now" : next.time ?? "Next",
        sub: [next.title, next.location ? `📍 ${next.location}` : null].filter(Boolean).join(" · "),
      },
    };
  }
  if (timed.length > 0) {
    return { card: { ...base, title: "Schedule", value: "All done", sub: "That's everything for today." } };
  }
  if (allDay.length > 0) {
    return { card: { ...base, title: "Schedule", value: plural(allDay.length, "all-day thing"), sub: "No set times today." } };
  }
  return { card: { ...base, title: "Schedule", value: "Free day", sub: "Nothing on the calendar today." } };
}

/** A starred task (★, MoneyApp's own) — the Tasks card lists those first. */
const starred = (t: TodayTask) => t.source === "moneyapp" && t.important;

function tasksTile(d: TodayData): { card: OverviewCard; sheetSub: string } {
  const all = [...d.tasks.filter(starred), ...d.tasks.filter((t) => !starred(t))];
  const n = all.length;
  const late = all.filter((t) => t.dueDate < d.today).length;
  const personal = all.filter((t) => !t.business).length;
  const business = n - personal;
  const split = personal > 0 && business > 0;
  const rest = split ? `Personal ${personal} · Business ${business}` : `${(n - late).toLocaleString("en-US")} due today`;

  const items: OverviewListItem[] = all.slice(0, 3).map((t) => {
    const isLate = t.dueDate < d.today;
    return {
      when: isLate ? "Late" : t.dueTime ? fmtDueTime(t.dueTime) : "Today",
      label: `${starred(t) ? "★ " : ""}${t.title}`,
      tone: isLate ? ("neg" as const) : undefined,
      dot: split ? scopeColor(t.business ? "business" : "personal") : undefined,
    };
  });

  return {
    card: {
      id: "today-tasks",
      title: "Tasks",
      tone: "mint",
      icon: "check",
      group: "today",
      href: d.tasksHref,
      hrefLabel: "Open all tasks",
      value: n === 0 ? "All done" : n.toLocaleString("en-US"),
      sub:
        n === 0 ? (
          "Nothing due today."
        ) : (
          <>
            {late > 0 && <span className="font-semibold text-neg">{late.toLocaleString("en-US")} late · </span>}
            {rest}
          </>
        ),
      visual: items.length > 0 ? { kind: "list", items, more: n > 3 ? `+${(n - 3).toLocaleString("en-US")} more` : undefined } : undefined,
    },
    sheetSub: n === 0 ? "Nothing due today." : [late > 0 ? `${late.toLocaleString("en-US")} late` : null, rest].filter(Boolean).join(" · "),
  };
}

function billsTile(d: TodayData): { card: OverviewCard; sheetSub: string } {
  const bills = [...d.bills].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (Number(b.amount) || 0) - (Number(a.amount) || 0));
  const n = bills.length;
  const total = bills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const late = bills.filter((b) => b.dueDate < d.today).length;
  const dueToday = bills.filter((b) => b.dueDate === d.today).length;
  const parts = [plural(n, "bill"), dueToday > 0 ? `${dueToday} today` : null].filter(Boolean).join(" · ");

  const items: OverviewListItem[] = bills.slice(0, 3).map((b) => ({
    when: b.dueDate < d.today ? "Late" : dayWord(b.dueDate, d.today),
    label: b.payee,
    end: ovMoney(Number(b.amount) || 0),
    tone: b.dueDate < d.today ? "neg" : undefined,
    dot: d.mixed ? scopeColor(b.scope) : undefined,
  }));

  return {
    card: {
      id: "today-bills",
      title: "Bills due",
      tone: "coral",
      icon: "receipt",
      group: "today",
      href: d.billPayHref,
      hrefLabel: "Open Bill Pay",
      value: n === 0 ? "All clear" : ovMoney(total),
      sub:
        n === 0 ? (
          "Nothing due in the next 3 days."
        ) : (
          <>
            {late > 0 && <span className="font-semibold text-neg">{late} late · </span>}
            {parts}
          </>
        ),
      visual: items.length > 0 ? { kind: "list", items, more: n > 3 ? `+${n - 3} more` : undefined } : undefined,
    },
    sheetSub: [late > 0 ? `${late} late` : null, parts, "due in the next 3 days"].filter(Boolean).join(" · "),
  };
}

/** "12/12/2026" — a project's due date in full. */
/** Due within the next week (or late) — the tile names the day; later ones it leaves out. */
function soonWord(iso: string, today: string): string | null {
  if (iso < today) return "Late";
  return iso <= addDays(today, 6) ? dayWord(iso, today) : null;
}

const isBusiness = (p: TodayProject) => p.scope === "business";

function projectsTile(d: TodayData): { card: OverviewCard; sheetSub: string } {
  const all = d.projects;
  const n = all.length;
  const late = all.filter((p) => p.dueDate && p.dueDate < d.today).length;
  const thisWeek = all.filter((p) => p.dueDate && p.dueDate >= d.today && p.dueDate <= addDays(d.today, 6)).length;
  const business = all.filter(isBusiness).length;
  const personal = n - business;
  const split = d.mixed && personal > 0 && business > 0;
  const openTasks = all.reduce((s, p) => s + p.openTasks, 0);
  const rest = split
    ? `Personal ${personal} · Business ${business}`
    : thisWeek > 0
      ? `${thisWeek} due this week`
      : plural(openTasks, "open task");

  // The tile previews the most pressing: late first, then the soonest due,
  // then the rest in board order; on-hold ones last.
  const preview = all
    .map((p, i) => ({ p, i }))
    .sort((a, b) =>
      Number(a.p.onHold) - Number(b.p.onHold) ||
      (a.p.dueDate ?? "9999").localeCompare(b.p.dueDate ?? "9999") ||
      a.i - b.i,
    )
    .map((x) => x.p);
  const items: OverviewListItem[] = preview.slice(0, 3).map((p) => {
    const soon = p.dueDate ? soonWord(p.dueDate, d.today) : null;
    return {
      label: p.name,
      dot: p.color,
      end: p.onHold ? "On hold" : soon ?? (p.openTasks > 0 ? plural(p.openTasks, "task") : ""),
      tone: soon === "Late" ? ("neg" as const) : p.onHold ? ("dim" as const) : undefined,
    };
  });

  return {
    card: {
      id: "today-projects",
      title: "Projects",
      tone: "ocean",
      icon: "folder",
      group: "today",
      href: d.projectsHref,
      hrefLabel: "Open Projects",
      value: n === 0 ? "None open" : n.toLocaleString("en-US"),
      sub:
        n === 0 ? (
          "Start one on the Projects page."
        ) : (
          <>
            {late > 0 && <span className="font-semibold text-neg">{late.toLocaleString("en-US")} late · </span>}
            {rest}
          </>
        ),
      visual: items.length > 0 ? { kind: "list", items, more: n > 3 ? `+${(n - 3).toLocaleString("en-US")} more` : undefined } : undefined,
    },
    sheetSub: n === 0 ? "No open projects." : [late > 0 ? `${late.toLocaleString("en-US")} late` : null, rest].filter(Boolean).join(" · "),
  };
}

/** The Projects panel: every open project, in board order (Personal and
 *  Business apart when the switch is on). A tap opens the project in a pop-up
 *  (its notes and open to-dos), with a link out to its full page. */
function ProjectsList({ d }: { d: TodayData }) {
  const groups: { label: string | null; items: TodayProject[] }[] = d.mixed
    ? [
        { label: "Personal", items: d.projects.filter((p) => !isBusiness(p)) },
        { label: "Business", items: d.projects.filter(isBusiness) },
      ].filter((g) => g.items.length > 0)
    : [{ label: null, items: d.projects }];
  const gymBoard = d.showsGym ? (
    <a
      href={`${GYM_TASKS_URL}?bucket=projects`}
      target="_blank"
      rel="noopener"
      className="block text-center text-xs font-semibold text-muted hover:text-foreground"
    >
      Gym dashboard&apos;s Projects board ↗
    </a>
  ) : null;

  if (d.projects.length === 0) {
    return (
      <div className="space-y-3">
        <div className="rounded-2xl border bg-card px-5 py-6 text-center" style={{ borderColor: "var(--card-border)" }}>
          <p className="text-sm text-muted">No open projects{d.showsGym ? ", here or on the gym dashboard" : ""}.</p>
          <Link href={d.projectsHref} className="mt-2 inline-block text-sm font-semibold text-accent">
            Start one on Projects
          </Link>
        </div>
        {gymBoard}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.label ?? "all"}>
          {g.label && <h3 className="mb-1.5 px-1 text-[11px] font-bold uppercase tracking-[0.1em] text-muted">{g.label}</h3>}
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border bg-card" style={{ borderColor: "var(--card-border)" }}>
            {g.items.map((p) => (
              <ProjectLine key={p.id} p={p} today={d.today} />
            ))}
          </ul>
        </section>
      ))}
      {gymBoard}
    </div>
  );
}

// ── Reading marks ──────────────────────────────────────────────────────────

async function Reading({ page }: { page: TodayPage }) {
  const items = await loadReadingItems(page);
  if (!items.length) return null;
  const card: OverviewCard = {
    id: "today-reading",
    title: "Reading",
    tone: "teal",
    icon: "bookmark",
    group: "today",
    value: plural(items.length, "mark"),
    sub: readingSummary(items[0]),
  };
  const more = items.length > 1 ? ` · +${items.length - 1} more` : "";
  return (
    <>
      <OverviewBanner
        id={card.id}
        tone="teal"
        icon="bookmark"
        title={items.some((it) => it.kind === "stop") ? "Pick up where you left off" : "Your reading notes"}
        sub={`${readingSummary(items[0])}${more}`}
        count={items.length}
      />
      <OverviewCardSheet c={card}>
        <SectionCardPlain>
          <ReadingList items={items} />
        </SectionCardPlain>
      </OverviewCardSheet>
    </>
  );
}

export function Schedule({ d, collapsed }: { d: TodayData; collapsed: boolean }) {
  return (
    <ScheduleCard
      today={d.today}
      nowMinutes={d.nowMinutes}
      days={d.days}
      mixed={d.mixed}
      calendarProblems={d.calendarProblems}
      collapsed={collapsed}
      back={SCHEDULE_BACK}
      ahead={SCHEDULE_AHEAD}
    />
  );
}

export function Bills({ bills, today, href, mixed, collapsed }: { bills: TodayBill[]; today: string; href: string; mixed: boolean; collapsed: boolean }) {
  const total = bills.reduce((s, b) => s + (Number(b.amount) || 0), 0);
  return (
    <SectionCard
      tone="bills"
      title="Bills due"
      defaultCollapsed={collapsed}
      meta={<span className="text-xs font-extrabold tabular-nums px-2 py-0.5 rounded-full bg-card shadow-sm" style={{ color: "#b23a2f" }}>${Math.round(total).toLocaleString("en-US")}</span>}
      actions={
        <Suspense fallback={<Link href={href} className="text-xs font-semibold" style={{ color: "#b23a2f" }}>Bill Pay</Link>}>
          <BillPayLink href={href} />
        </Suspense>
      }
    >
      <Suspense fallback={null}>
        <TodayBillRows bills={bills} today={today} href={href} mixed={mixed} />
      </Suspense>
    </SectionCard>
  );
}
