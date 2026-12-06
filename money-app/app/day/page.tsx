import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { nowPacific } from "@/lib/date-utils";
import { fmtDueTime } from "@/lib/projects";
import { loadDay, type TodayData, type TodayEvent } from "@/lib/today";
import { Bills, Schedule, WeatherCard } from "@/components/today/TodaySection";
import { TodayTasks } from "@/components/today/TodayTasks";

export const dynamic = "force-dynamic";

// "Your day": where the 7 AM summary ("Your day · Thursday, Nov 12") opens,
// from the bell or the iPhone banner. One page that reads top to bottom: a
// few plain sentences on how the day looks, the counts, what's next, then the
// whole schedule, every to-do due or late (tick them off right here) and the
// bills coming out. It's always today, read fresh — so tasks ticked since 7 AM
// are gone and events added since are in. Chris's whole day, like the summary:
// personal and business, not Jamie's.

export default async function DayPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const now = nowPacific();
  const h = now.getHours();
  const greeting = h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const date = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 pb-10 space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-faint">{date}</p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground mt-0.5">Your day</h1>
          <p className="text-sm text-muted mt-0.5">{greeting} — here&apos;s how today looks.</p>
        </div>
        <Link href="/personal" className="text-xs font-semibold text-muted shrink-0 underline decoration-dotted underline-offset-2">
          Today tab
        </Link>
      </div>

      <Suspense fallback={<Block h="h-[60px]" />}>
        <WeatherCard />
      </Suspense>

      <Suspense
        fallback={
          <div className="space-y-4">
            <Block h="h-44" />
            <div className="grid gap-4 lg:grid-cols-2">
              <Block h="h-56" />
              <Block h="h-56" />
            </div>
          </div>
        }
      >
        <DayBody />
      </Suspense>
    </div>
  );
}

function Block({ h }: { h: string }) {
  return <div className={`rounded-[1.375rem] ${h} animate-pulse`} style={{ background: "var(--surface-2)" }} />;
}

async function DayBody() {
  const d = await loadDay();
  if (!d) return <p className="text-sm text-muted">Couldn&apos;t load today. Pull down to try again.</p>;

  const s = summarize(d);
  return (
    <>
      <Overview d={d} s={s} />
      {/* Everything open — this page is the full read, not the folded glance. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 items-start [&>*]:min-w-0">
        <div id="schedule" className="scroll-mt-20">
          <Schedule d={d} collapsed={false} />
        </div>
        <div className="space-y-4">
          <div id="tasks" className="scroll-mt-20">
            <TodayTasks
              tasks={d.tasks}
              today={d.today}
              tasksHref={d.tasksHref}
              businessTasksHref={d.businessTasksHref}
              mixed={d.mixed}
              defaultScope="personal"
            />
          </div>
          {d.bills.length > 0 && (
            <div id="bills" className="scroll-mt-20">
              <Bills bills={d.bills} today={d.today} href={d.billPayHref} mixed={d.mixed} collapsed={false} />
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ── The summary at the top ─────────────────────────────────────────────────

type Summary = {
  events: TodayEvent[];
  timed: TodayEvent[];
  next: TodayEvent | null;
  /** The next event has already started (within the last hour). */
  nextIsNow: boolean;
  dueToday: number;
  overdue: number;
  oldestLate: string | null;
  billTotal: number;
  billsToday: number;
  billsLate: number;
  lines: string[];
};

/** An event that started under an hour ago is probably still going (feeds
 *  don't carry end times) — same guess the Today tab makes. */
const NOW_WINDOW = 60;

function summarize(d: TodayData): Summary {
  const events = d.events;
  const timed = events.filter((e) => !e.allDay);
  const allDay = events.filter((e) => e.allDay);
  const next = timed.find((e) => e.minutes > d.nowMinutes - NOW_WINDOW) ?? null;
  const nextIsNow = !!next && next.minutes <= d.nowMinutes;
  const late = d.tasks.filter((t) => t.dueDate < d.today);
  const dueToday = d.tasks.length - late.length;
  const oldestLate = late.length ? late.reduce((a, t) => (t.dueDate < a ? t.dueDate : a), late[0].dueDate) : null;
  const billTotal = d.bills.reduce((sum, b) => sum + (Number(b.amount) || 0), 0);
  const billsToday = d.bills.filter((b) => b.dueDate === d.today).length;
  const billsLate = d.bills.filter((b) => b.dueDate < d.today).length;

  const lines: string[] = [];

  // Calendar
  if (!events.length) {
    lines.push("📅 Nothing on the calendar today — the day is yours.");
  } else {
    const parts: string[] = [];
    if (timed.length) {
      const first = timed[0];
      const last = timed[timed.length - 1];
      parts.push(
        timed.length === 1
          ? `one appointment, ${first.time} ${first.title}`
          : `${timed.length} appointments, from ${first.time} (${first.title}) to ${last.time} (${last.title})`,
      );
    }
    if (allDay.length) parts.push(`all day: ${allDay.map((e) => e.title).join(", ")}`);
    lines.push(`📅 You have ${parts.join("; ")}.`);
    if (timed.length && !next) lines.push("✔️ Every appointment today is behind you.");
  }

  // To-dos
  if (!d.tasks.length) {
    lines.push("✅ No to-dos due today and nothing overdue.");
  } else {
    const timedTasks = d.tasks.filter((t) => t.dueDate === d.today && t.dueTime).sort((a, b) => a.dueTime!.localeCompare(b.dueTime!));
    const firstTimed = timedTasks.find((t) => minutesOfClock(t.dueTime!) >= d.nowMinutes) ?? null;
    let line = dueToday ? `✅ ${plural(dueToday, "to-do")} due today` : "✅ Nothing new due today";
    if (firstTimed) line += ` — next is ${firstTimed.title} at ${fmtDueTime(firstTimed.dueTime)}`;
    line += ".";
    lines.push(line);
    if (late.length) lines.push(`⚠️ ${plural(late.length, "to-do")} overdue, the oldest from ${shortDay(oldestLate!)}.`);
    const important = d.tasks.filter((t) => t.important).length;
    if (important) lines.push(`⭐ ${important === 1 ? "1 of them is" : `${important} of them are`} flagged important.`);
  }

  // Bills
  if (d.bills.length) {
    const when = billsLate ? `${billsLate} past due` : billsToday ? `${billsToday} due today` : "none due today";
    lines.push(`💵 $${money(billTotal)} in bills coming out in the next 3 days (${plural(d.bills.length, "bill")}, ${when}).`);
  }

  // Tomorrow
  if (d.tomorrow.length) {
    const first = d.tomorrow.find((e) => !e.allDay) ?? d.tomorrow[0];
    lines.push(`🌙 Tomorrow starts with ${first.allDay ? first.title : `${first.time} ${first.title}`}${d.tomorrow.length > 1 ? ` (+${d.tomorrow.length - 1} more)` : ""}.`);
  }

  return { events, timed, next, nextIsNow, dueToday, overdue: late.length, oldestLate, billTotal, billsToday, billsLate, lines };
}

function Overview({ d, s }: { d: TodayData; s: Summary }) {
  return (
    <section
      className="rounded-[1.375rem] bg-card overflow-hidden"
      style={{ border: "1px solid var(--card-border)", boxShadow: "0 2px 8px -2px rgba(60,40,20,0.10)" }}
    >
      {/* Counts — each one jumps to its section below. */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-px" style={{ background: "var(--card-border)" }}>
        <Stat href="#schedule" label="Appointments" value={String(s.events.length)} color="#6b3fa0" />
        <Stat href="#tasks" label="Due today" value={String(s.dueToday)} color="#2f6f4e" />
        <Stat href="#tasks" label="Overdue" value={String(s.overdue)} color={s.overdue ? "#b23a2f" : undefined} />
        <Stat
          href={d.bills.length ? "#bills" : d.billPayHref}
          label="Bills, next 3 days"
          value={d.bills.length ? `$${money(s.billTotal)}` : "$0"}
          color={s.billsLate ? "#b23a2f" : undefined}
        />
      </div>

      {s.next && (
        <div className="px-4 py-3 flex items-center gap-3" style={{ background: "rgba(107,63,160,0.07)", borderTop: "1px solid var(--card-border)" }}>
          <span className="text-[10px] font-bold uppercase tracking-wide shrink-0" style={{ color: "#6b3fa0" }}>
            {s.nextIsNow ? "Now" : "Next up"}
          </span>
          <p className="min-w-0 flex-1 text-[15px] text-foreground truncate">
            <span className="font-semibold tabular-nums">{s.next.time}</span> {s.next.title}
            {s.next.location && <span className="text-faint text-xs"> · 📍 {s.next.location}</span>}
          </p>
          {!s.nextIsNow && <span className="text-xs text-muted shrink-0 tabular-nums">{until(s.next.minutes - d.nowMinutes)}</span>}
        </div>
      )}

      <ul className="px-4 py-3 space-y-1.5" style={{ borderTop: "1px solid var(--card-border)" }}>
        {s.lines.map((l) => (
          <li key={l} className="text-sm leading-snug text-foreground">{l}</li>
        ))}
      </ul>

      {d.calendarProblems.length > 0 && (
        <p className="px-4 py-2.5 text-[11px] text-warn" style={{ borderTop: "1px solid var(--card-border)" }}>
          Couldn&apos;t read {d.calendarProblems.join(", ")}, so the schedule may be missing something.
        </p>
      )}
    </section>
  );
}

function Stat({ href, label, value, color }: { href: string; label: string; value: string; color?: string }) {
  return (
    <a
      href={href}
      className="px-4 py-3 bg-card hover:bg-surface transition-colors"
    >
      <p className="text-2xl font-bold tabular-nums leading-none" style={{ color: color ?? "var(--foreground)" }}>{value}</p>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-faint mt-1.5">{label}</p>
    </a>
  );
}

// ── Little helpers ─────────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const money = (n: number) => Math.round(n).toLocaleString("en-US");

/** "14:30" or "14:30:00" → minutes after midnight. */
function minutesOfClock(t: string): number {
  const [hh, mm] = t.split(":").map(Number);
  return (hh || 0) * 60 + (mm || 0);
}

function shortDay(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

function until(mins: number): string {
  if (mins < 60) return `in ${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `in ${h} hr ${m} min` : `in ${h} hr`;
}
