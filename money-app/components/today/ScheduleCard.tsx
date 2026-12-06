"use client";

import { useState } from "react";
import Link from "next/link";
import type { TodayEvent } from "@/lib/today";
import { ScopeTag, scopeColor } from "./ScopeTag";
import { TodayEventSwipe } from "./TodayEventSwipe";
import { CountPill, SectionCard } from "./SectionCard";

// The Schedule card on the Today tab. Opens on today; the tiny ‹ › arrows
// under the header step a day back or ahead (a week back, three ahead — the
// window the server loads), and tapping the day's name jumps back to today.

const SCHEDULE = "#6b3fa0";

/** An event that started under an hour ago is probably still going. Feeds
 *  don't carry end times, so an hour is the guess. */
const NOW_WINDOW = 60;

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function shortDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function dayName(offset: number, iso: string): string {
  return offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : offset === -1 ? "Yesterday" : shortDate(iso);
}

export function ScheduleCard({
  today,
  nowMinutes,
  days,
  mixed,
  calendarProblems,
  collapsed,
  back,
  ahead,
}: {
  today: string;
  nowMinutes: number;
  days: Record<string, TodayEvent[]>;
  mixed: boolean;
  calendarProblems: string[];
  collapsed: boolean;
  back: number;
  ahead: number;
}) {
  const [offset, setOffset] = useState(0);
  const iso = addDays(today, offset);
  const events = days[iso] ?? [];
  const next = days[addDays(iso, 1)] ?? [];
  const name = dayName(offset, iso);
  const when = offset === 0 ? "today" : offset === 1 ? "tomorrow" : offset === -1 ? "yesterday" : `on ${shortDate(iso)}`;

  const allDay = events.filter((e) => e.allDay);
  const timed = events.filter((e) => !e.allDay);
  // Today: dim what's done and mark what's next. A past day is all done; a
  // day ahead is all still to come.
  const nextIdx = offset < 0 ? -1 : offset > 0 ? 0 : timed.findIndex((e) => e.minutes > nowMinutes - NOW_WINDOW);
  const left = timed.length - Math.max(0, nextIdx === -1 ? timed.length : nextIdx);

  return (
    <SectionCard
      tone="schedule"
      title="Schedule"
      defaultCollapsed={collapsed}
      meta={
        events.length > 0 ? (
          <CountPill n={events.length} />
        ) : (
          <span className="text-xs font-semibold text-muted truncate">Nothing {when}</span>
        )
      }
      actions={<Link href="/projects/calendar" className="text-xs font-semibold" style={{ color: SCHEDULE }}>Calendar</Link>}
    >
      <div className="flex items-center justify-between px-2 py-1 border-b border-border">
        <DayArrow dir={-1} disabled={offset <= -back} onClick={() => setOffset((o) => o - 1)} />
        <button
          type="button"
          onClick={() => setOffset(0)}
          disabled={offset === 0}
          className="text-xs font-semibold text-foreground px-2 py-1 rounded-full disabled:cursor-default"
          aria-label={offset === 0 ? undefined : "Back to today"}
        >
          {name}
          {Math.abs(offset) <= 1 && <span className="text-faint font-medium"> · {shortDate(iso)}</span>}
          {offset !== 0 && <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide" style={{ color: SCHEDULE }}>↺ Today</span>}
        </button>
        <DayArrow dir={1} disabled={offset >= ahead} onClick={() => setOffset((o) => o + 1)} />
      </div>

      {events.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">Nothing on the calendar {when}.</p>
      ) : (
        <>
          {allDay.length > 0 && (
            <div className="px-4 py-2.5 flex flex-wrap gap-1.5">
              {allDay.map((e) => (
                <span
                  key={e.id}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-1 rounded-lg bg-surface text-foreground max-w-full"
                  style={mixed ? { boxShadow: `inset 3px 0 0 ${scopeColor(e.scope)}` } : e.color ? { boxShadow: `inset 3px 0 0 ${e.color}` } : undefined}
                >
                  {mixed && <ScopeTag scope={e.scope} />}
                  <span className="truncate">{e.title}</span>
                </span>
              ))}
            </div>
          )}
          {timed.length > 0 && (
            <ul className={allDay.length > 0 ? "" : "[&>li:first-child]:border-t-0"}>
              {timed.map((e, i) => (
                <EventRow
                  key={e.id}
                  e={e}
                  mixed={mixed}
                  state={
                    offset > 0 ? "later"
                      : nextIdx === -1 || i < nextIdx ? "past"
                      : i === nextIdx ? (e.minutes <= nowMinutes ? "now" : "next")
                      : "later"
                  }
                />
              ))}
            </ul>
          )}
          {offset === 0 && timed.length > 0 && left === 0 && (
            <p className="px-4 py-2.5 border-t border-border text-xs text-faint">That&apos;s everything for today.</p>
          )}
        </>
      )}

      {offset < ahead && <NextDay label={offset === 0 ? "Tomorrow" : shortDate(addDays(iso, 1))} events={next} />}
      {calendarProblems.length > 0 && (
        <p className="px-4 py-2.5 border-t border-border text-[11px] text-warn">
          Couldn&apos;t read {calendarProblems.join(", ")} —{" "}
          <Link href="/projects/calendar" className="underline">check the calendar</Link>
        </p>
      )}
    </SectionCard>
  );
}

function DayArrow({ dir, disabled, onClick }: { dir: -1 | 1; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={dir < 0 ? "Previous day" : "Next day"}
      className="w-9 h-9 rounded-full flex items-center justify-center transition-transform duration-150 active:scale-90 disabled:opacity-25"
      style={{ color: SCHEDULE }}
    >
      <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d={dir < 0 ? "m15 6-6 6 6 6" : "m9 6 6 6-6 6"} />
      </svg>
    </button>
  );
}

function EventRow({ e, state, mixed }: { e: TodayEvent; state: "past" | "now" | "next" | "later"; mixed: boolean }) {
  const dim = state === "past";
  const hot = state === "now" || state === "next";
  return (
    <TodayEventSwipe title={e.title} calendar={e.calendar} google={e.google} rowStyle={hot ? { background: "rgba(107,63,160,0.07)" } : undefined}>
      <div className={`w-[70px] shrink-0 text-right ${dim ? "text-faint" : "text-foreground"}`}>
        <p className="text-sm font-semibold tabular-nums leading-snug whitespace-nowrap">{e.time}</p>
        {hot && (
          <p className="text-[10px] font-bold uppercase tracking-wide mt-0.5" style={{ color: SCHEDULE }}>{state === "now" ? "Now" : "Next"}</p>
        )}
      </div>
      <span className="w-[3px] rounded-full shrink-0" style={{ background: mixed ? scopeColor(e.scope) : e.color ?? SCHEDULE, opacity: dim ? 0.35 : 1 }} />
      <div className="min-w-0 flex-1">
        <p className={`text-[15px] leading-snug ${dim ? "text-faint" : "text-foreground font-medium"}`}>{e.title}</p>
        {(mixed || e.location) && (
          <p className="text-xs text-faint mt-0.5 flex items-center gap-1.5 min-w-0">
            {mixed && <ScopeTag scope={e.scope} />}
            {e.location && <span className="truncate">📍 {e.location}</span>}
          </p>
        )}
      </div>
    </TodayEventSwipe>
  );
}

function NextDay({ label, events }: { label: string; events: TodayEvent[] }) {
  if (events.length === 0) return null;
  const first = events.find((e) => !e.allDay) ?? events[0];
  const more = events.length - 1;
  return (
    <div className="px-4 py-2.5 border-t border-border text-xs text-muted">
      <span className="font-semibold text-foreground">{label}:</span>{" "}
      {first.allDay ? first.title : `${first.time} ${first.title}`}
      {more > 0 && <span className="text-faint"> · +{more} more</span>}
    </div>
  );
}
