"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import { useRouter } from "next/navigation";
import { actionErrorMessage } from "@/lib/action-error";
import { cardCls } from "./Section";
import { QUICK_ADD_EVENT } from "@/components/QuickAddMenu";
import { SwipeActionsRow, type SwipeAction } from "@/components/SwipeActionsRow";
import { addCalendarFeed, createGoogleEventAction, deleteGoogleEventAction, disconnectGoogleAction, getGoogleEventAction, listGoogleCalendarsAction, listShownGoogleCalendarsAction, moveGoogleEventAction, removeCalendarFeed, updateGoogleEventAction } from "./actions";
import type { EventRepeat, GoogleEventDetail, ShownCalendar, WritableCalendar } from "@/lib/google-calendar";
import type { CalendarEvent } from "@/lib/calendar-events";
import { fmtDueTime, inSide, scopeForName, type ProjectScope, type TodoSide } from "@/lib/projects";

export type GoogleStatus = { configured: boolean; email: string | null };
export type CalendarFeed = { id: string; name: string; color: string };
export type CalendarItem = {
  id: string; date: string; title: string; kind: "task" | "project" | "gym"; done: boolean;
  /** "HH:MM" when the to-do has a time; null = all day */
  time?: string | null;
  /** to-dos and projects can be moved; BoxingRX tasks live elsewhere */
  move?: (date: string) => Promise<Result>;
  setTime?: (time: string | null) => Promise<Result>;
  /** to-dos can be deleted from the calendar (swipe left → Delete) */
  remove?: () => Promise<Result>;
};

type Result = { ok: true } | { ok: false; message: string };
type RunFn = (fn: () => Promise<Result>, after?: () => void, failed?: () => void) => void;
type FeedError = { feedId: string; name: string; message: string; reconnect?: boolean };

const FEED_COLORS = ["#3b82f6", "#a855f7", "#f59e0b", "#ec4899", "#14b8a6", "#64748b"];
const KIND_COLOR: Record<CalendarItem["kind"], string> = { task: "var(--accent)", project: "var(--warn)", gym: "var(--neg)" };
const KIND_LABEL: Record<CalendarItem["kind"], string> = { task: "To-do", project: "Project due", gym: "BoxingRX" };
const MODE_KEY = "projects-calendar-mode";
type Mode = "month" | "week" | "day" | "agenda";
const MODES: { id: Mode; label: string }[] = [
  { id: "month", label: "Month" }, { id: "week", label: "Week" }, { id: "day", label: "Day" }, { id: "agenda", label: "List" },
];
const AGENDA_DAYS = 45;
const ICAL_WHY = "This appointment comes from a private calendar link, which the app can only read, so it can't be changed or moved here.";
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ALLDAY_TODOS_KEY = "calendar-show-allday-todos";

/** All-day to-dos are mostly synced phone reminders, so calendars hide them
 *  unless this is switched on; a to-do with a time always shows. Remembered per
 *  device and shared by the Projects calendar and the overview's week strip. */
export function useShowAllDayTodos(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (localStorage.getItem(ALLDAY_TODOS_KEY) === "1") setOn(true);
    } catch {}
  }, []);
  const toggle = () => {
    const next = !on;
    setOn(next);
    try { localStorage.setItem(ALLDAY_TODOS_KEY, next ? "1" : "0"); } catch {}
  };
  return [on, toggle];
}

export function AllDayTodosSwitch({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
      <input type="checkbox" checked={on} onChange={onToggle} className="accent-[var(--accent)]" />
      Show all-day to-dos
    </label>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return isoOf(d.getFullYear(), d.getMonth(), d.getDate());
};
const weekStart = (iso: string) => addDays(iso, -new Date(`${iso}T12:00:00`).getDay());
const fmtShort = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const fmtLong = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** "9:30 AM" -> 570, for putting a day's items in time order. */
function toMins(t: string | null): number {
  const m = t ? /(\d{1,2})(?::(\d{2}))?\s*([AP]M)/i.exec(t) : null;
  if (!m) return -1;
  return ((Number(m[1]) % 12) + (/p/i.test(m[3]) ? 12 : 0)) * 60 + Number(m[2] ?? 0);
}

type Row = { src: "item" | "event"; rawTime?: string | null; setTime?: (time: string | null) => Promise<Result>; readOnlyWhy?: string; edit?: { calendarId: string; eventId: string }; move?: (date: string) => Promise<Result>; remove?: () => Promise<Result>; id: string; date: string; title: string; color: string; sub: string; time: string | null; allDay: boolean; done: boolean };

export function ProjectsCalendar({ items: itemsIn, side = "all", feeds, google, notice, today, dueWeek, run, startAdding = false }: {
  items: CalendarItem[]; side?: TodoSide; feeds: CalendarFeed[]; google: GoogleStatus; notice: string | null; today: string; dueWeek: number; run: RunFn;
  /** open on a new event (the top bar's + → New event) */
  startAdding?: boolean;
}) {
  const router = useRouter();
  const hasGoogle = !!google.email;
  // Calendar has its own page now, so it is always open there.
  const open = true;
  // Opens on the day, like a phone calendar; the last view picked wins.
  const [mode, setMode] = useState<Mode>("day");
  const [cursor, setCursor] = useState(today);
  const view = useMemo(() => ({ y: Number(cursor.slice(0, 4)), m: Number(cursor.slice(5, 7)) - 1 }), [cursor]);
  const [selected, setSelected] = useState(today);
  const [allEvents, setEvents] = useState<CalendarEvent[]>([]);
  const [feedErrors, setFeedErrors] = useState<FeedError[]>([]);
  const [loading, setLoading] = useState(false);
  const [managing, setManaging] = useState(false);
  const [dragOver, setDragOver] = useState<string | null>(null);
  // Moves show instantly; item moves are dropped when fresh page data arrives,
  // event moves when the events are fetched again.
  const [pending, setPending] = useState<Record<string, string>>({});
  const [evPending, setEvPending] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<Row | null>(null);
  const [viewing, setViewing] = useState<Row | null>(null);
  const [adding, setAdding] = useState(startAdding && hasGoogle);
  // The top bar's + → New event, tapped while already on the calendar.
  // No Google account yet → connect one first (events are made in Google).
  useEffect(() => {
    const onQuick = (e: Event) => {
      if ((e as CustomEvent).detail !== "event") return;
      if (hasGoogle) setAdding(true);
      else if (google.configured) window.location.href = "/api/google/connect";
    };
    window.addEventListener(QUICK_ADD_EVENT, onQuick);
    return () => window.removeEventListener(QUICK_ADD_EVENT, onQuick);
  }, [hasGoogle, google.configured]);
  // Tap-to-move: phones can't drag, so "Move" picks the item up and the next
  // day tapped puts it down. Works the same with a mouse.
  const [moving, setMoving] = useState<Row | null>(null);
  const openRow = (r: Row) => { if (r.edit) setEditing(r); else setViewing(r); };
  // Deleted rows hide at once; one comes back if the delete fails.
  const [gone, setGone] = useState<Set<string>>(new Set());
  function removeRow(r: Row) {
    if (!r.remove || !confirm(`Delete "${r.title}"${r.src === "event" ? " from Google Calendar" : ""}?`)) return;
    setGone((s) => new Set(s).add(r.id));
    run(r.remove, () => { if (r.src === "event") setTick((t) => t + 1); }, () => setGone((s) => { const n = new Set(s); n.delete(r.id); return n; }));
  }
  /** What a left swipe shows: Edit (a to-do's opens its date and time), and Delete when it can be deleted. */
  const swipeFor = (r: Row): SwipeAction[] => [
    ...(r.edit || r.move ? [{ label: "Edit", tone: "edit" as const, onClick: () => openRow(r) }] : []),
    ...(r.remove ? [{ label: "Delete", tone: "delete" as const, onClick: () => removeRow(r) }] : []),
  ];
  function startMove(r: Row) {
    setMoving(r);
    // Day and Appointments views have no other days to tap
    if (mode === "day" || mode === "agenda") { setMode("month"); setCursor(r.date); }
  }
  function pickDay(date: string) {
    if (moving) { moveTo(moving, date); setMoving(null); return; }
    setSelected(date);
  }
  const [seen, setSeen] = useState(itemsIn);
  if (seen !== itemsIn) { setSeen(itemsIn); setPending({}); }
  const [showAllDayTodos, toggleAllDayTodos] = useShowAllDayTodos();
  const items = useMemo(
    () => itemsIn
      .filter((i) => showAllDayTodos || i.kind !== "task" || !!i.time)
      .map((i) => (pending[i.id] ? { ...i, date: pending[i.id] } : i)),
    [itemsIn, pending, showAllDayTodos],
  );

  function moveTo(row: Row | undefined, date: string) {
    if (!row?.move || row.date === date) return;
    const id = row.id;
    const back = row.date;
    const setP = row.src === "item" ? setPending : setEvPending;
    setP((p) => ({ ...p, [id]: date }));
    setSelected(date);
    const mv = row.move;
    run(async () => {
      try {
        const r = await mv(date);
        if (!r.ok) setP((p) => ({ ...p, [id]: back }));
        else if (row.src === "event") setTick((t) => t + 1);
        return r;
      } catch (e) {
        setP((p) => ({ ...p, [id]: back }));
        throw e;
      }
    });
  }

  // Once per visit: push due dates to Google, pull back any date changed there.
  const synced = useRef(false);
  useEffect(() => {
    if (!open || !hasGoogle || synced.current) return;
    synced.current = true;
    fetch("/api/google/sync", { method: "POST" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { changed?: number } | null) => { if (j?.changed) router.refresh(); })
      .catch(() => {});
  }, [open, hasGoogle, router]);

  useEffect(() => {
    // remembered per device; read after mount so server and browser first paint agree
    try {
      const m = localStorage.getItem(MODE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (m === "month" || m === "week" || m === "day" || m === "agenda") setMode(m);
    } catch {}
  }, []);
  // Six full weeks starting on a Sunday, so the grid never jumps in height.
  const cells = useMemo(() => {
    const first = new Date(view.y, view.m, 1);
    const start = new Date(view.y, view.m, 1 - first.getDay());
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return { date: isoOf(d.getFullYear(), d.getMonth(), d.getDate()), day: d.getDate(), inMonth: d.getMonth() === view.m };
    });
  }, [view]);
  const weekDays = useMemo(() => {
    const st = weekStart(cursor);
    return Array.from({ length: 7 }, (_, i) => addDays(st, i));
  }, [cursor]);
  const [from, to] =
    mode === "month" ? [cells[0].date, cells[41].date]
    : mode === "week" ? [weekDays[0], weekDays[6]]
    // the whole week, so the day strip can dot the days that have something
    : mode === "day" ? [weekDays[0], weekDays[6]]
    : [cursor, addDays(cursor, AGENDA_DAYS - 1)];
  const feedKey = feeds.map((f) => f.id).join(",") + (hasGoogle ? "|google" : "");

  useEffect(() => {
    if (!open || !feedKey) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    fetch(`/api/projects/events?from=${from}&to=${to}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Couldn't load your calendars."))))
      .then((j: { events: CalendarEvent[]; errors: FeedError[] }) => {
        if (cancelled) return;
        setEvents(j.events);
        setEvPending({});
        setFeedErrors(j.errors);
      })
      .catch((e) => { if (!cancelled) setFeedErrors([{ feedId: "", name: "Calendars", message: actionErrorMessage(e) }]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, feedKey, from, to, tick]);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    window.addEventListener(CALENDAR_REFRESH_EVENT, bump);
    return () => window.removeEventListener(CALENDAR_REFRESH_EVENT, bump);
  }, []);
  // On the iPhone app, Reconnect finishes in Safari. When the person switches
  // back, load the calendars again so the error clears without a manual reload.
  const needsReconnect = feedErrors.some((e) => e.reconnect);
  useEffect(() => {
    if (!needsReconnect) return;
    const onShow = () => { if (document.visibilityState === "visible") { setTick((t) => t + 1); router.refresh(); } };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [needsReconnect, router]);

  const byDate = useMemo(() => {
    // Only the chosen side's calendars (a calendar's side comes from its name).
    const events = feedKey ? allEvents.filter((e) => inSide(e.scope ?? "personal", side)) : [];
    const colorOf = new Map(feeds.map((f) => [f.id, f]));
    const map = new Map<string, Row[]>();
    const add = (r: Row) => { if (gone.has(r.id)) return; const a = map.get(r.date); if (a) a.push(r); else map.set(r.date, [r]); };
    for (const e of events) {
      const f = colorOf.get(e.feedId);
      const id = `e-${e.feedId}-${e.id}`;
      const date = evPending[id] ?? e.date;
      const g = e.google;
      add({
        src: "event", id, date, title: e.title, color: e.color ?? f?.color ?? "#3b82f6",
        sub: [e.calendar ?? f?.name, e.location].filter(Boolean).join(" · "), time: e.time, allDay: e.allDay, done: false,
        edit: g?.writable ? { calendarId: g.calendarId, eventId: g.eventId } : undefined,
        readOnlyWhy: g?.writable ? undefined
          : g ? "Google says this calendar is view-only for you (for example a shared or holiday calendar), so it can't be changed here."
          : ICAL_WHY,
        move: g?.writable ? (to) => moveGoogleEventAction(g.calendarId, g.eventId, date, to) : undefined,
        remove: g?.writable ? () => deleteGoogleEventAction(g.calendarId, g.eventId) : undefined,
      });
    }
    for (const i of items) {
      const t = i.time ?? null;
      add({ src: "item", move: i.move, setTime: i.setTime, remove: i.remove, rawTime: t, id: i.id, date: i.date, title: i.title, color: KIND_COLOR[i.kind], sub: KIND_LABEL[i.kind], time: t ? fmtDueTime(t) : null, allDay: !t, done: i.done });
    }
    // all-day first (due dates and all-day events), then timed ones by the clock
    const rank = (r: Row) => (r.allDay ? -1 : toMins(r.time));
    for (const a of map.values()) a.sort((x, y) => rank(x) - rank(y));
    return map;
  }, [allEvents, evPending, feedKey, items, feeds, side, gone]);

  const rowById = useMemo(() => {
    const m = new Map<string, Row>();
    for (const rows of byDate.values()) for (const r of rows) m.set(r.id, r);
    return m;
  }, [byDate]);
  const selRows = byDate.get(selected) ?? [];
  const monthLabel = new Date(view.y, view.m, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const label =
    mode === "month" ? monthLabel
    : mode === "week" ? `${fmtShort(weekDays[0])} – ${fmtShort(weekDays[6])}, ${weekDays[6].slice(0, 4)}`
    : mode === "day" ? monthLabel
    : `Next ${AGENDA_DAYS} days`;
  const go = (delta: number) => {
    if (mode === "month") {
      const d = new Date(view.y, view.m + delta, 1);
      setCursor(isoOf(d.getFullYear(), d.getMonth(), 1));
      return;
    }
    // Day view steps a week at a time, like its day strip
    const n = addDays(cursor, delta * (mode === "week" || mode === "day" ? 7 : AGENDA_DAYS));
    setCursor(n);
    if (mode !== "agenda") setSelected(n);
  };
  const goToday = () => { setCursor(today); setSelected(today); };
  function pickMode(m: Mode) {
    setMode(m);
    // carry the day you were looking at into the new view
    setCursor(selected);
    try { localStorage.setItem(MODE_KEY, m); } catch {}
  }
  const agendaDays = useMemo(() => {
    if (mode !== "agenda") return [];
    const out: { date: string; rows: Row[] }[] = [];
    for (let i = 0; i < AGENDA_DAYS; i++) {
      const d = addDays(cursor, i);
      const rows = (byDate.get(d) ?? []).filter((r) => r.src === "event");
      if (rows.length) out.push({ date: d, rows });
    }
    return out;
  }, [mode, cursor, byDate]);
  const dropProps = (date: string) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragOver !== date) setDragOver(date); },
    onDragLeave: () => setDragOver((d) => (d === date ? null : d)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(null);
      moveTo(rowById.get(e.dataTransfer.getData("text/plain")), date);
    },
  });

  return (
    <section className="mb-10">
      <p className="mb-2.5 px-1 text-sm text-muted-foreground">
        {dueWeek > 0 ? `${dueWeek} due in the next 7 days` : "Nothing due in the next 7 days"}
        {feeds.length > 0 && <> · {feeds.length} calendar{feeds.length === 1 ? "" : "s"} linked</>}
      </p>

      {open && (
        <div className={`${cardCls} p-3 sm:p-4`}>
          <div className="flex items-center gap-1 mb-3">
            <button aria-label="Previous" onClick={() => go(-1)} className="h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-foreground hover:bg-surface-2 cursor-pointer">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <h3 className="min-w-0 flex-1 truncate text-center text-[15px] font-semibold text-foreground">
              {label}
              {loading && <span className="ml-2 inline-block h-1.5 w-1.5 rounded-full bg-accent animate-pulse align-middle" aria-label="Loading" />}
            </h3>
            <button aria-label="Next" onClick={() => go(1)} className="h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-foreground hover:bg-surface-2 cursor-pointer">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>

          <div className="flex items-center gap-1.5 mb-3">
            <div role="tablist" aria-label="Calendar view" className="flex-1 grid grid-cols-4 gap-0.5 rounded-lg p-0.5" style={{ background: "color-mix(in srgb, var(--foreground) 6%, transparent)" }}>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  role="tab"
                  aria-selected={mode === m.id}
                  onClick={() => pickMode(m.id)}
                  className={`rounded-md py-1 text-xs transition cursor-pointer ${mode === m.id ? "bg-card text-foreground font-semibold shadow-[0_1px_2px_rgba(60,40,20,0.12)]" : "text-muted-foreground font-medium hover:text-foreground"}`}
                >{m.label}</button>
              ))}
            </div>
            <button onClick={goToday} className="shrink-0 rounded-full px-2.5 py-1.5 text-xs font-semibold text-accent hover:bg-accent-soft cursor-pointer">Today</button>
            {hasGoogle && (
              <button onClick={() => setAdding(true)} aria-label="New event" title="New event in Google Calendar" className="h-8 w-8 shrink-0 rounded-full bg-accent text-white flex items-center justify-center hover:bg-accent-hover cursor-pointer">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeWidth={2.5} d="M12 5v14M5 12h14" /></svg>
              </button>
            )}
            <button
              onClick={() => setManaging((v) => !v)}
              aria-pressed={managing}
              aria-label="Calendar settings"
              title="Linked calendars and display options"
              className={`h-8 w-8 shrink-0 rounded-full flex items-center justify-center cursor-pointer ${managing ? "bg-accent-soft text-accent" : "text-muted-foreground hover:bg-surface-2"}`}
            >
              <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeWidth={2} d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" strokeWidth={2} /><circle cx="10" cy="17" r="2" strokeWidth={2} /></svg>
            </button>
          </div>

          {moving && (
            <div role="status" className="mb-3 flex items-center gap-2 rounded-lg border border-accent bg-accent-soft px-3 py-2 text-sm text-foreground">
              <span className="min-w-0 flex-1">Tap the day to move <b className="font-semibold">{moving.title}</b> to.</span>
              <button onClick={() => setMoving(null)} className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-medium border border-card-border bg-card hover:bg-surface-2">Cancel</button>
            </div>
          )}

          {notice && <p role="status" className={`mb-3 rounded-lg px-3 py-2 text-xs ${/^(Connected)/.test(notice) ? "bg-pos/10 text-pos" : "bg-neg/10 text-neg"}`}>{notice}</p>}
          {managing && (
            <div className="mb-3 rounded-xl bg-surface-2 p-3">
              <div className="mb-2"><AllDayTodosSwitch on={showAllDayTodos} onToggle={toggleAllDayTodos} /></div>
              <ManageFeeds feeds={feeds} google={google} side={side} run={run} />
            </div>
          )}

          {(feedKey ? feedErrors : []).map((e, i) => (
            <p key={i} role="alert" className="mb-3 flex items-start gap-1.5 rounded-lg bg-neg/10 px-3 py-2 text-xs text-neg">
              <span aria-hidden="true">⚠</span>
              <span className="flex-1"><b className="font-semibold">{e.name}</b> didn&apos;t load: {e.message}</span>
              {e.reconnect && <a href="/api/google/connect" className="shrink-0 rounded-md bg-accent px-2 py-0.5 font-medium text-white hover:bg-accent-hover">Reconnect</a>}
            </p>
          ))}

          {mode === "month" && <div className="grid grid-cols-7 gap-px rounded-xl overflow-hidden border border-card-border bg-card-border">
            {DOW.map((d) => (
              <div key={d} className="bg-surface-2 py-1 text-center text-[11px] font-semibold text-muted-foreground">{d}</div>
            ))}
            {cells.map((c) => {
              const rows = byDate.get(c.date) ?? [];
              const isToday = c.date === today;
              const isSel = c.date === selected;
              return (
                <div
                  key={c.date}
                  role="button"
                  tabIndex={0}
                  onClick={() => pickDay(c.date)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickDay(c.date); } }}
                  onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragOver !== c.date) setDragOver(c.date); }}
                  onDragLeave={() => setDragOver((d) => (d === c.date ? null : d))}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(null);
                    moveTo(rowById.get(e.dataTransfer.getData("text/plain")), c.date);
                  }}
                  aria-label={`${fmtLong(c.date)}, ${rows.length} item${rows.length === 1 ? "" : "s"}`}
                  aria-pressed={isSel}
                  className={`min-h-[3.25rem] sm:min-h-[5.5rem] p-1 text-left align-top flex flex-col gap-0.5 cursor-pointer ${dragOver === c.date ? "bg-accent-soft" : c.inMonth ? "bg-card" : "bg-surface-2"} ${isSel ? "ring-2 ring-inset ring-accent" : "hover:bg-surface-2"}`}
                >
                  <span className={`text-xs w-6 h-6 flex items-center justify-center rounded-full ${isToday ? "bg-accent text-white font-semibold" : c.inMonth ? "text-foreground" : "text-muted-foreground"}`}>
                    {c.day}
                  </span>
                  <span className="hidden sm:flex flex-col gap-0.5 min-w-0">
                    {rows.slice(0, 3).map((r) => (
                      <span
                        key={r.id}
                        draggable={!!r.move}
                        onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.id); e.dataTransfer.effectAllowed = "move"; }}
                        onDragEnd={() => setDragOver(null)}
                        onClick={moving ? undefined : (e) => { e.stopPropagation(); openRow(r); }}
                        title={r.move ? "Click to open, or drag to another day to move" : "Click for details"}
                        className={`truncate rounded px-1 text-[11px] leading-4 cursor-pointer ${r.move ? "cursor-grab active:cursor-grabbing" : ""} ${r.done ? "line-through opacity-60" : ""}`}
                        style={{ background: `color-mix(in srgb, ${r.color} 16%, transparent)`, color: "var(--foreground)", borderLeft: `3px solid ${r.color}` }}
                      >
                        {r.time ? `${r.time} ` : ""}{r.title}
                      </span>
                    ))}
                    {rows.length > 3 && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setSelected(c.date); setCursor(c.date); setMode("day"); try { localStorage.setItem(MODE_KEY, "day"); } catch {} }}
                        className="text-[11px] text-accent hover:underline px-1 text-left cursor-pointer"
                      >+{rows.length - 3} more</button>
                    )}
                  </span>
                  <span className="flex sm:hidden flex-wrap gap-0.5 px-0.5">
                    {rows.slice(0, 4).map((r) => (
                      <span key={r.id} className="h-1.5 w-1.5 rounded-full" style={{ background: r.color }} />
                    ))}
                  </span>
                </div>
              );
            })}
          </div>}

          {mode === "week" && (
            <div className="grid grid-cols-1 sm:grid-cols-7 gap-px rounded-xl overflow-hidden border border-card-border bg-card-border">
              {weekDays.map((d, i) => {
                const rows = byDate.get(d) ?? [];
                const isSel = d === selected;
                return (
                  <div
                    key={d}
                    role="button"
                    tabIndex={0}
                    onClick={() => pickDay(d)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickDay(d); } }}
                    {...dropProps(d)}
                    aria-pressed={isSel}
                    className={`min-h-[4rem] sm:min-h-[16rem] p-2 flex flex-col gap-1 cursor-pointer ${dragOver === d ? "bg-accent-soft" : "bg-card"} ${isSel ? "ring-2 ring-inset ring-accent" : "hover:bg-surface-2"}`}
                  >
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="font-semibold">{DOW[i]}</span>
                      <span className={`w-6 h-6 flex items-center justify-center rounded-full ${d === today ? "bg-accent text-white font-semibold" : "text-foreground"}`}>{Number(d.slice(8))}</span>
                    </span>
                    {rows.map((r) => (
                      <span
                        key={r.id}
                        draggable={!!r.move}
                        onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.id); e.dataTransfer.effectAllowed = "move"; }}
                        onDragEnd={() => setDragOver(null)}
                        onClick={moving ? undefined : (e) => { e.stopPropagation(); openRow(r); }}
                        className={`rounded px-1.5 py-0.5 text-[11px] leading-4 cursor-pointer ${r.move ? "cursor-grab active:cursor-grabbing" : ""} ${r.done ? "line-through opacity-60" : ""}`}
                        style={{ background: `color-mix(in srgb, ${r.color} 16%, transparent)`, color: "var(--foreground)", borderLeft: `3px solid ${r.color}` }}
                      >
                        {r.time && <span className="block text-muted-foreground">{r.time}</span>}
                        {r.title}
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {mode === "agenda" && (
            <div>
              {agendaDays.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {loading ? "Loading…" : feedKey ? `No appointments in the next ${AGENDA_DAYS} days.` : "Link a calendar to see your appointments here."}
                </p>
              ) : (
                <ul className="grid gap-3">
                  {agendaDays.map(({ date, rows }) => (
                    <li key={date}>
                      <h4 className={`text-xs font-semibold uppercase tracking-wide mb-1 ${date === today ? "text-accent" : "text-muted-foreground"}`}>
                        {date === today ? "Today · " : ""}{fmtLong(date)}
                      </h4>
                      <ul className="grid gap-1.5">
                        {rows.map((r) => <RowItem key={r.id} r={r} onEdit={openRow} swipe={swipeFor(r)} />)}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {mode === "day" && (
            <>
              <WeekStrip days={weekDays} today={today} selected={cursor} has={(d) => (byDate.get(d)?.length ?? 0) > 0} onPick={(d) => { setCursor(d); setSelected(d); }} />
              <DayTimeline key={cursor} date={cursor} today={today} rows={byDate.get(cursor) ?? []} onOpen={openRow} swipeFor={swipeFor} />
            </>
          )}

          {(mode === "month" || mode === "week") && <div className="mt-4">
            <h4 className="text-sm font-semibold text-foreground">{fmtLong(selected)}</h4>
            {selRows.length === 0 ? (
              <p className="text-sm text-muted-foreground mt-1">Nothing on this day.</p>
            ) : (
              <ul className="mt-2 grid gap-1.5">
                {selRows.map((r) => <RowItem key={r.id} r={r} onEdit={openRow} swipe={swipeFor(r)} />)}
              </ul>
            )}
          </div>}

          {feeds.length === 0 && !hasGoogle && !managing && (
            <p className="mt-4 text-xs text-muted-foreground">
              Only your to-dos and project dates show here so far (tap one, or drag it on a computer, to change a date).{" "}
              <button onClick={() => setManaging(true)} className="text-accent hover:underline">Link a calendar</button> to see your normal events too.
            </p>
          )}
        </div>
      )}
      {viewing && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/40" onClick={() => setViewing(null)} role="dialog" aria-modal="true" aria-label="Event details">
          <div className="w-full max-w-md rounded-2xl border border-card-border bg-card p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-semibold text-foreground">{viewing.title}</h3>
            <p className="text-sm text-muted-foreground mt-1">{fmtLong(viewing.date)} · {viewing.allDay ? "All day" : viewing.time}</p>
            {viewing.sub && <p className="text-sm text-muted-foreground">{viewing.sub}</p>}
            {viewing.readOnlyWhy && (
              <p className="mt-3 text-xs rounded-lg bg-surface-2 p-2.5 text-muted-foreground">
                {viewing.readOnlyWhy}
                {viewing.readOnlyWhy === ICAL_WHY && (hasGoogle
                  ? " Google is connected, so the same appointment from Google can be edited. Remove this private link under Calendars so it stops showing twice."
                  : google.configured
                  ? " Tap Connect Google below; afterwards remove the private link under Calendars so nothing shows twice."
                  : " Google sign-in isn't switched on for this app yet (its Google keys haven't been added), so for now change it in Google Calendar itself.")}
              </p>
            )}
            {viewing.move && (
              <label className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                {viewing.src === "item" ? "Due" : "Date"}
                <input
                  type="date"
                  value={viewing.date}
                  onChange={(e) => { if (e.target.value) { moveTo(viewing, e.target.value); setViewing(null); } }}
                  className="px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground"
                />
              </label>
            )}
            {viewing.setTime && (
              <ItemTime
                key={viewing.id}
                time={viewing.rawTime ?? null}
                onSave={(tm) => { const f = viewing.setTime!; setViewing(null); run(() => f(tm)); }}
              />
            )}
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {viewing.move && (
                <button onClick={() => { startMove(viewing); setViewing(null); }} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border text-foreground hover:bg-surface-2">Move: tap a day</button>
              )}
              {viewing.readOnlyWhy === ICAL_WHY && !hasGoogle && google.configured && (
                <a href="/api/google/connect" className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:bg-accent-hover">Connect Google</a>
              )}
              <button onClick={() => setViewing(null)} className="ml-auto px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border text-foreground hover:bg-surface-2">Close</button>
            </div>
          </div>
        </div>
      )}
      {adding && (
        <NewEventEditor
          date={selected}
          onClose={() => setAdding(false)}
          onCreated={(date) => { setAdding(false); setSelected(date); setCursor(date); setTick((t) => t + 1); }}
        />
      )}
      {editing?.edit && (
        <EventEditor
          key={editing.id}
          title={editing.title}
          calendarId={editing.edit.calendarId}
          eventId={editing.edit.eventId}
          onClose={() => setEditing(null)}
          onChanged={() => { setEditing(null); setTick((t) => t + 1); }}
          onPickDay={() => { startMove(editing); setEditing(null); }}
        />
      )}
    </section>
  );
}

// Time for a to-do or project deadline. Blank = all day; a time fills 30 minutes.
function ItemTime({ time, onSave }: { time: string | null; onSave: (t: string | null) => void }) {
  const [t, setT] = useState(time ?? "");
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>Time</span>
      <input
        type="time"
        value={t}
        onChange={(e) => setT(e.target.value)}
        aria-label="Time (leave blank for all day)"
        className="px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground"
      />
      {(t || null) !== time && (
        <button onClick={() => onSave(t || null)} className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:bg-accent-hover">Save time</button>
      )}
      {time && (
        <button onClick={() => onSave(null)} className="px-2 py-1.5 rounded-lg text-xs font-medium text-accent hover:bg-accent-soft">Make it all day</button>
      )}
      <span className="basis-full">Blank = all day. With a time it takes 30 minutes on your calendars.</span>
    </div>
  );
}

const REPEAT_CHOICES: [EventRepeat, string][] = [
  ["none", "Doesn't repeat"], ["daily", "Every day"], ["weekdays", "Every weekday (Mon–Fri)"], ["weekly", "Every week"],
  ["biweekly", "Every 2 weeks"], ["monthly", "Every month"], ["yearly", "Every year"],
];

/** "Repeat" choice for an event, with an optional last day. An event already in a
 *  series can't be turned into a different series here, so it just says so. */
function RepeatPicker({ v, set, cls }: { v: GoogleEventDetail; set: (p: Partial<GoogleEventDetail>) => void; cls: string }) {
  if (v.inSeries) return <p className="text-xs text-muted-foreground">Part of a repeating event. Saving changes only this one.</p>;
  const on = !!v.repeat && v.repeat !== "none";
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <select className={cls} value={v.repeat ?? "none"} onChange={(e) => set({ repeat: e.target.value as EventRepeat })} aria-label="Repeat">
        {REPEAT_CHOICES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      {on && (
        <label className="flex items-center gap-1.5">
          until
          <input type="date" className={cls} value={v.repeatUntil ?? ""} min={v.date} onChange={(e) => set({ repeatUntil: e.target.value })} aria-label="Last day (blank = keeps going)" />
        </label>
      )}
      {on && !v.repeatUntil && <span className="basis-full">No last day: it keeps going until you delete it.</span>}
    </div>
  );
}

// Minutes before the start. An all-day event starts at midnight, so "day before
// at 9 AM" is 15 hours before it (Google can't alert after an event has begun).
const TIMED_ALERTS: [number, string][] = [
  [0, "At time of event"], [5, "5 minutes before"], [10, "10 minutes before"], [15, "15 minutes before"], [30, "30 minutes before"],
  [60, "1 hour before"], [120, "2 hours before"], [1440, "1 day before"], [2880, "2 days before"], [10080, "1 week before"],
];
const ALL_DAY_ALERTS: [number, string][] = [[900, "Day before at 9 AM"], [2340, "2 days before at 9 AM"], [9540, "1 week before at 9 AM"]];
/** What a new event starts with, so it actually reaches the phone. */
const defaultAlert = (allDay: boolean) => (allDay ? 900 : 30);
/** Keep the alert when switching all-day on or off, unless it has no match on the other list. */
function fitAlert(alert: number | null | undefined, allDay: boolean) {
  if (alert == null) return alert;
  return (allDay ? ALL_DAY_ALERTS : TIMED_ALERTS).some(([m]) => m === alert) ? alert : defaultAlert(allDay);
}
/** An alert Google has that isn't on the list (set in Google itself), in words. */
function alertWords(m: number) {
  if (m % 10080 === 0) return `${m / 10080} week${m === 10080 ? "" : "s"} before`;
  if (m % 1440 === 0) return `${m / 1440} day${m === 1440 ? "" : "s"} before`;
  if (m % 60 === 0) return `${m / 60} hour${m === 60 ? "" : "s"} before`;
  return `${m} minutes before`;
}

/** "Alert" choice: a pop-up on your phone and in Google before the event starts. */
function AlertPicker({ v, set, cls }: { v: GoogleEventDetail; set: (p: Partial<GoogleEventDetail>) => void; cls: string }) {
  const list = v.allDay ? ALL_DAY_ALERTS : TIMED_ALERTS;
  const cur = v.alert ?? null;
  const choices: [number, string][] = cur !== null && !list.some(([m]) => m === cur)
    ? [...list, [cur, alertWords(cur)] as [number, string]].sort((a, b) => a[0] - b[0])
    : list;
  return (
    <label className="text-xs text-muted-foreground flex items-center gap-1.5">
      Alert
      <select className={cls} value={cur === null ? "none" : String(cur)} onChange={(e) => set({ alert: e.target.value === "none" ? null : Number(e.target.value) })}>
        <option value="none">No alert</option>
        {choices.map(([m, label]) => <option key={m} value={m}>{label}</option>)}
      </select>
    </label>
  );
}

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** Add the typed-but-not-yet-added guest text to the list. Returns the new
 *  list, or an error naming the first thing that isn't an email address. */
function addGuests(list: string[], typed: string): { guests: string[] } | { error: string } {
  const parts = typed.split(/[\s,;]+/).map((e) => e.trim().replace(/^<|>$/g, "").toLowerCase()).filter(Boolean);
  const bad = parts.find((e) => !EMAIL_RE.test(e));
  if (bad) return { error: `"${bad}" isn't an email address.` };
  return { guests: [...new Set([...list, ...parts])] };
}

/** "Guests": invite other people by email. Google sends each one the invite. */
function GuestsInput({ guests, set, draft, setDraft, cls }: {
  guests: string[]; set: (guests: string[]) => void; draft: string; setDraft: (d: string) => void; cls: string;
}) {
  const [err, setErr] = useState<string | null>(null);
  function commit() {
    if (!draft.trim()) return true;
    const r = addGuests(guests, draft);
    if ("error" in r) { setErr(r.error); return false; }
    set(r.guests);
    setDraft("");
    setErr(null);
    return true;
  }
  return (
    <div className="grid gap-1.5">
      {guests.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {guests.map((g) => (
            <span key={g} className="inline-flex items-center gap-1 max-w-full rounded-full bg-accent-soft text-accent text-xs pl-2.5 pr-1 py-1">
              <span className="truncate">{g}</span>
              <button type="button" onClick={() => set(guests.filter((x) => x !== g))} aria-label={`Remove ${g}`} className="h-5 w-5 shrink-0 rounded-full flex items-center justify-center hover:bg-accent/15">×</button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <input
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          multiple
          className={`${cls} flex-1 min-w-0`}
          placeholder="Invite guests (email)"
          aria-label="Invite guests by email"
          value={draft}
          onChange={(e) => {
            const t = e.target.value;
            // a comma or space ends one address, so pasting a list works too
            if (/[,;\s]$/.test(t) && t.trim()) {
              const r = addGuests(guests, t);
              if (!("error" in r)) { set(r.guests); setDraft(""); setErr(null); return; }
            }
            setDraft(t);
            if (err) setErr(null);
          }}
          onKeyDown={(e) => { if (e.key === "Enter" && draft.trim()) { e.preventDefault(); commit(); } }}
          onBlur={() => { commit(); }}
        />
        {draft.trim() && <button type="button" onClick={commit} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border text-foreground hover:bg-surface-2">Add</button>}
      </div>
      {err && <p className="text-xs text-neg">{err}</p>}
      {!err && guests.length > 0 && <p className="text-xs text-muted-foreground">Google emails {guests.length === 1 ? "them" : "each of them"} an invite.</p>}
    </div>
  );
}

export function EventEditor({ title: shownTitle, calendarId, eventId, onClose, onChanged, onPickDay }: {
  title: string; calendarId: string; eventId: string; onClose: () => void; onChanged: () => void; onPickDay?: () => void;
}) {
  const [v, setV] = useState<GoogleEventDetail | null>(null);
  // The alert as Google had it: saving sends the alert only when it was changed,
  // so an event with several alerts (set in Google) keeps them all.
  const [loadedAlert, setLoadedAlert] = useState<number | null | undefined>(undefined);
  const [guestDraft, setGuestDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let off = false;
    getGoogleEventAction(calendarId, eventId)
      .then((r) => { if (off) return; if (r.ok) { setV(r.event); setLoadedAlert(r.event.alert); } else setErr(r.message); })
      .catch((e) => { if (!off) setErr(actionErrorMessage(e)); });
    return () => { off = true; };
  }, [calendarId, eventId]);
  async function go(fn: () => Promise<Result>) {
    setBusy(true);
    setErr(null);
    try {
      const r = await fn();
      if (r.ok) onChanged(); else setErr(r.message);
    } catch (e) { setErr(actionErrorMessage(e)); }
    setBusy(false);
  }
  const cls = "px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40";
  const set = (patch: Partial<GoogleEventDetail>) => setV((c) => (c ? { ...c, ...patch } : c));
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label="Edit calendar event">
      <div className="w-full max-w-md rounded-2xl border border-card-border bg-card p-4 shadow-xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-semibold text-foreground mb-3 truncate">Edit: {shownTitle}</h3>
        {!v && !err && <p className="text-sm text-muted-foreground">Opening from Google…</p>}
        {v && (
          <form className="grid gap-2" onSubmit={(e) => {
            e.preventDefault();
            const r = addGuests(v.guests ?? [], guestDraft);
            if ("error" in r) { setErr(r.error); return; }
            setGuestDraft("");
            set({ guests: r.guests });
            void go(() => updateGoogleEventAction(calendarId, eventId, { ...v, guests: r.guests, alert: v.alert === loadedAlert ? undefined : v.alert }));
          }}>
            <input className={cls} placeholder="Title" value={v.title} onChange={(e) => set({ title: e.target.value })} autoFocus />
            <div className="flex flex-wrap items-center gap-2">
              <input type="date" className={cls} value={v.date} onChange={(e) => set({ date: e.target.value })} />
              <label className="text-xs text-muted-foreground flex items-center gap-1.5">
                <input type="checkbox" checked={v.allDay} onChange={(e) => set({ allDay: e.target.checked, startTime: v.startTime || "09:00", endTime: v.endTime || "10:00", alert: fitAlert(v.alert, e.target.checked) })} />
                All day
              </label>
            </div>
            {!v.allDay && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <input type="time" className={cls} value={v.startTime} onChange={(e) => set({ startTime: e.target.value })} />
                to
                <input type="time" className={cls} value={v.endTime} onChange={(e) => set({ endTime: e.target.value })} />
                <span>Pacific time</span>
              </div>
            )}
            <RepeatPicker v={v} set={set} cls={cls} />
            <AlertPicker v={v} set={set} cls={cls} />
            <GuestsInput guests={v.guests ?? []} set={(guests) => set({ guests })} draft={guestDraft} setDraft={setGuestDraft} cls={cls} />
            <input className={cls} placeholder="Location" value={v.location} onChange={(e) => set({ location: e.target.value })} />
            <textarea className={cls} rows={3} placeholder="Notes" value={v.description} onChange={(e) => set({ description: e.target.value })} />
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                disabled={busy}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-neg hover:bg-neg/10"
                onClick={() => { if (confirm(`Delete "${v.title}" from Google Calendar?`)) void go(() => deleteGoogleEventAction(calendarId, eventId)); }}
              >Delete</button>
              {onPickDay && <button type="button" onClick={onPickDay} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border text-foreground hover:bg-surface-2">Move: tap a day</button>}
              <button type="button" onClick={onClose} className="ml-auto px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border text-foreground hover:bg-surface-2">Cancel</button>
              <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:bg-accent-hover">{busy ? "Saving…" : "Save"}</button>
            </div>
          </form>
        )}
        {err && <p role="alert" className="mt-2 text-xs text-neg">{err}</p>}
        {!v && err && <button onClick={onClose} className="mt-3 px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border text-foreground hover:bg-surface-2">Close</button>}
      </div>
    </div>
  );
}

/** Tell the calendar to fetch its events again (an event was added from elsewhere on the page). */
export const CALENDAR_REFRESH_EVENT = "projects:calendar-refresh";

/** Add an event to one of your Google calendars. Opens on the day you have
 *  picked; timed by default (9–10 AM Pacific). A to-do can open it pre-filled
 *  (`initial`) and put its own choices under the form (`extra`). */
export function NewEventEditor({ date, initial, heading = "New event in Google Calendar", extra, onClose, onCreated }: {
  date: string; initial?: Partial<GoogleEventDetail>; heading?: string; extra?: React.ReactNode;
  onClose: () => void; onCreated: (date: string) => void;
}) {
  const [cals, setCals] = useState<WritableCalendar[] | null>(null);
  const [calendarId, setCalendarId] = useState("");
  const [v, setV] = useState<GoogleEventDetail>({ title: "", location: "", description: "", allDay: false, date, startTime: "09:00", endTime: "10:00", alert: defaultAlert(!!initial?.allDay), guests: [], ...initial });
  const [guestDraft, setGuestDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let off = false;
    listGoogleCalendarsAction()
      .then((r) => {
        if (off) return;
        if (!r.ok) { setErr(r.message); return; }
        setCals(r.calendars);
        setCalendarId(r.calendars[0]?.id ?? "");
        if (!r.calendars.length) setErr("Google didn't list any calendar you can add to.");
      })
      .catch((e) => { if (!off) setErr(actionErrorMessage(e)); });
    return () => { off = true; };
  }, []);
  // Moving the start keeps the event's length (an hour if it had none).
  function setStart(t: string) {
    const mins = (hm: string) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
    setV((c) => {
      if (!/^\d{2}:\d{2}$/.test(t)) return { ...c, startTime: t };
      const len = /^\d{2}:\d{2}$/.test(c.startTime) && /^\d{2}:\d{2}$/.test(c.endTime) ? mins(c.endTime) - mins(c.startTime) : 60;
      const end = Math.min(23 * 60 + 59, mins(t) + (len > 0 ? len : 60));
      return { ...c, startTime: t, endTime: `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}` };
    });
  }
  async function save() {
    // an address typed but not yet added still counts
    const g = addGuests(v.guests ?? [], guestDraft);
    if ("error" in g) { setErr(g.error); return; }
    setGuestDraft("");
    setV((c) => ({ ...c, guests: g.guests }));
    setBusy(true);
    setErr(null);
    try {
      const r = await createGoogleEventAction(calendarId, { ...v, guests: g.guests });
      if (r.ok) onCreated(v.date); else setErr(r.message);
    } catch (e) { setErr(actionErrorMessage(e)); }
    setBusy(false);
  }
  const cls = "px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40";
  const set = (patch: Partial<GoogleEventDetail>) => setV((c) => ({ ...c, ...patch }));
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label="New Google Calendar event">
      <div className="w-full max-w-md rounded-2xl border border-card-border bg-card p-4 shadow-xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-semibold text-foreground mb-3">{heading}</h3>
        <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input className={cls} placeholder="Title" value={v.title} onChange={(e) => set({ title: e.target.value })} autoFocus />
          <label className="text-xs text-muted-foreground flex items-center gap-1.5">
            Calendar
            <select className={`${cls} flex-1 min-w-0`} value={calendarId} onChange={(e) => setCalendarId(e.target.value)} disabled={!cals?.length}>
              {!cals && <option>Loading…</option>}
              {cals?.map((c) => <option key={c.id} value={c.id}>{c.name}{c.primary ? " (main)" : ""}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" className={cls} value={v.date} onChange={(e) => set({ date: e.target.value })} aria-label="Date" />
            <label className="text-xs text-muted-foreground flex items-center gap-1.5">
              <input type="checkbox" checked={v.allDay} onChange={(e) => set({ allDay: e.target.checked, alert: fitAlert(v.alert, e.target.checked) })} />
              All day
            </label>
          </div>
          {!v.allDay && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <input type="time" className={cls} value={v.startTime} onChange={(e) => setStart(e.target.value)} aria-label="Start time" />
              to
              <input type="time" className={cls} value={v.endTime} onChange={(e) => set({ endTime: e.target.value })} aria-label="End time" />
              <span>Pacific time</span>
            </div>
          )}
          <RepeatPicker v={v} set={set} cls={cls} />
          <AlertPicker v={v} set={set} cls={cls} />
          <GuestsInput guests={v.guests ?? []} set={(guests) => set({ guests })} draft={guestDraft} setDraft={setGuestDraft} cls={cls} />
          <input className={cls} placeholder="Location (optional)" value={v.location} onChange={(e) => set({ location: e.target.value })} />
          <textarea className={cls} rows={3} placeholder="Notes (optional)" value={v.description} onChange={(e) => set({ description: e.target.value })} />
          {extra}
          <div className="flex items-center gap-2 mt-1">
            <button type="button" onClick={onClose} className="ml-auto px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border text-foreground hover:bg-surface-2">Cancel</button>
            <button type="submit" disabled={busy || !calendarId} className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:bg-accent-hover disabled:opacity-50">{busy ? "Adding…" : (v.guests?.length || guestDraft.trim()) ? "Add & invite" : "Add to Google"}</button>
          </div>
        </form>
        {err && <p role="alert" className="mt-2 text-xs text-neg">{err}</p>}
      </div>
    </div>
  );
}

/** Sun–Sat of the week in view: tap a day to show it. Today is in the app's
 *  colour, the shown day is filled, and a dot marks days with something on. */
function WeekStrip({ days, today, selected, has, onPick }: {
  days: string[]; today: string; selected: string; has: (d: string) => boolean; onPick: (d: string) => void;
}) {
  return (
    <div className="grid grid-cols-7 mb-2 border-b border-border pb-2">
      {days.map((d, i) => {
        const sel = d === selected;
        const isToday = d === today;
        return (
          <button key={d} type="button" onClick={() => onPick(d)} aria-pressed={sel} aria-label={fmtLong(d)} className="flex flex-col items-center gap-1 py-0.5 cursor-pointer">
            <span className="text-[11px] font-semibold text-muted-foreground">{DOW[i][0]}</span>
            <span className={`h-9 w-9 rounded-full flex items-center justify-center text-[17px] tabular-nums transition ${
              sel ? (isToday ? "bg-accent text-white font-semibold" : "bg-foreground text-background font-semibold")
              : isToday ? "text-accent font-semibold" : "text-foreground hover:bg-surface-2"}`}>{Number(d.slice(8))}</span>
            <span className={`h-1 w-1 rounded-full ${has(d) && !sel ? "bg-muted-foreground/60" : "bg-transparent"}`} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

const HOUR_PX = 52;
const pacificNowMins = () => {
  const p = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  return p.getHours() * 60 + p.getMinutes();
};
const hourLabel = (h: number) => (h === 0 ? "12 AM" : h === 12 ? "Noon" : h < 12 ? `${h} AM` : `${h - 12} PM`);

/** One day as a timeline: all-day items on top, then each hour, with
 *  appointments placed at their start (an hour long; to-dos half an hour —
 *  the feeds don't carry end times) side by side where they overlap, and a
 *  line at the current time on today. */
function DayTimeline({ date, today, rows, onOpen, swipeFor }: { date: string; today: string; rows: Row[]; onOpen: (r: Row) => void; swipeFor: (r: Row) => SwipeAction[] }) {
  const [moreAllDay, setMoreAllDay] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const allDay = rows.filter((r) => r.allDay || toMins(r.time) < 0);
  const timed = rows
    .filter((r) => !r.allDay && toMins(r.time) >= 0)
    .map((r) => { const start = toMins(r.time); return { r, start, end: Math.min(24 * 60, start + (r.src === "item" ? 30 : 60)) }; })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  // Overlapping runs share the width: each item takes the first free column.
  type Placed = (typeof timed)[number] & { col: number; cols: number };
  const placed: Placed[] = [];
  let run: (typeof timed)[number][] = [];
  let runEnd = -1;
  const flush = () => {
    const ends: number[] = [];
    const cols = run.map((it) => {
      let c = ends.findIndex((e) => e <= it.start);
      if (c < 0) { c = ends.length; ends.push(it.end); } else ends[c] = it.end;
      return c;
    });
    run.forEach((it, i) => placed.push({ ...it, col: cols[i], cols: ends.length }));
    run = [];
  };
  for (const it of timed) {
    if (run.length && it.start >= runEnd) { flush(); runEnd = -1; }
    run.push(it);
    runEnd = Math.max(runEnd, it.end);
  }
  flush();
  const isToday = date === today;
  const firstStart = timed[0]?.start;
  // the clock is read after mount (server and phone must paint the same), then each minute
  useEffect(() => {
    if (!isToday) return;
    const tick = () => setNow(pacificNowMins());
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, [isToday]);
  // open near now on today, else near the first appointment, else 7 AM
  useEffect(() => {
    const at = isToday ? pacificNowMins() - 60 : firstStart !== undefined ? firstStart - 30 : 7 * 60;
    scrollRef.current?.scrollTo({ top: Math.max(0, (at / 60) * HOUR_PX) });
  }, [isToday, firstStart]);
  const px = HOUR_PX / 60;
  const shownAllDay = moreAllDay ? allDay : allDay.slice(0, 4);
  return (
    <div>
      <h4 className="text-center text-sm font-semibold text-foreground mb-2">{fmtLong(date)}</h4>
      {allDay.length > 0 && (
        <div className="flex gap-2 pb-2 mb-1 border-b border-border">
          <span className="w-11 shrink-0 pt-1 text-right text-[11px] text-muted-foreground">all-day</span>
          <div className="min-w-0 flex-1 flex flex-wrap gap-1">
            {shownAllDay.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onOpen(r)}
                className={`max-w-full truncate rounded-md px-2 py-1 text-left text-xs font-medium text-foreground cursor-pointer ${r.done ? "line-through opacity-60" : ""}`}
                style={{ background: `color-mix(in srgb, ${r.color} 16%, var(--card))`, borderLeft: `3px solid ${r.color}` }}
              >{r.title}</button>
            ))}
            {allDay.length > 4 && (
              <button type="button" onClick={() => setMoreAllDay((v) => !v)} className="rounded-md px-2 py-1 text-xs font-medium text-accent hover:bg-accent-soft cursor-pointer">
                {moreAllDay ? "Less" : `+${allDay.length - 4} more`}
              </button>
            )}
          </div>
        </div>
      )}
      <div ref={scrollRef} className="relative max-h-[60vh] overflow-y-auto overscroll-contain">
        <div className="relative" style={{ height: 24 * HOUR_PX + 12 }}>
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="absolute inset-x-0 flex items-start" style={{ top: h * HOUR_PX + 6 }}>
              <span className="w-11 shrink-0 -mt-[7px] pr-2 text-right text-[11px] text-muted-foreground">{hourLabel(h)}</span>
              <div className="flex-1 border-t border-border" />
            </div>
          ))}
          <div className="absolute bottom-0 right-0 left-[3.25rem]" style={{ top: 6 }}>
            {placed.map((p) => (
              <SwipeActionsRow
                key={p.r.id}
                actions={swipeFor(p.r)}
                leading={swipeFor(p.r).filter((a) => a.tone === "edit")}
                rounded="rounded-md"
                className="absolute"
                style={{
                  top: p.start * px + 1,
                  height: Math.max(24, (p.end - p.start) * px - 2),
                  left: `calc(${(p.col / p.cols) * 100}% + ${p.col ? 2 : 0}px)`,
                  width: `calc(${100 / p.cols}% - 2px)`,
                }}
              >
                <button
                  type="button"
                  onClick={() => onOpen(p.r)}
                  className={`h-full w-full overflow-hidden rounded-md px-1.5 py-1 text-left cursor-pointer ${p.r.done ? "opacity-60" : ""}`}
                  style={{ background: `color-mix(in srgb, ${p.r.color} 16%, var(--card))`, borderLeft: `3px solid ${p.r.color}` }}
                >
                  <span className={`block truncate text-xs font-semibold leading-tight text-foreground ${p.r.done ? "line-through" : ""}`}>{p.r.title}</span>
                  {p.end - p.start >= 45 && <span className="block truncate text-[11px] leading-tight text-muted-foreground">{p.r.time}{p.r.sub ? ` · ${p.r.sub}` : ""}</span>}
                </button>
              </SwipeActionsRow>
            ))}
            {now !== null && (
              <div className="pointer-events-none absolute inset-x-0 flex items-center" style={{ top: now * px - 4 }}>
                <span className="h-2 w-2 -ml-1 rounded-full bg-neg" />
                <span className="h-px flex-1 bg-neg" />
              </div>
            )}
          </div>
          {now !== null && (
            <span className="pointer-events-none absolute left-0 w-11 rounded bg-card pr-1 text-right text-[10px] font-bold text-neg" style={{ top: now * px - 1 }}>
              {`${Math.floor(now / 60) % 12 || 12}:${String(now % 60).padStart(2, "0")}`}
            </span>
          )}
        </div>
      </div>
      {rows.length === 0 && <p className="mt-2 text-center text-sm text-muted-foreground">Nothing on this day.</p>}
    </div>
  );
}

function RowItem({ r, onEdit, swipe }: { r: Row; onEdit: (r: Row) => void; swipe: SwipeAction[] }) {
  return (
    <li>
      <SwipeActionsRow actions={swipe} leading={swipe.filter((a) => a.tone === "edit")} className="border border-card-border">
        <div className="flex items-start gap-2 px-3 py-2">
          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color }} />
          <span className="min-w-0">
            <span className={`block text-sm text-foreground ${r.done ? "line-through opacity-60" : ""}`}>{r.title}</span>
            <span className="block text-xs text-muted-foreground">{r.allDay ? "All day" : r.time}{r.sub ? ` · ${r.sub}` : ""}</span>
          </span>
          <button onClick={() => onEdit(r)} className="ml-auto shrink-0 px-2 py-1 rounded-lg text-xs font-medium text-accent hover:bg-accent-soft">{r.edit ? "Edit" : r.move ? "Move" : "Details"}</button>
        </div>
      </SwipeActionsRow>
    </li>
  );
}

const SCOPE_NAME: Record<ProjectScope, string> = { personal: "Personal", business: "Business", jamie: "Jamie", both: "Both" };

// Which Google calendars are showing, their colours, and which side each is on.
function ShownGoogleCalendars({ side }: { side: TodoSide }) {
  const [cals, setCals] = useState<ShownCalendar[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    listShownGoogleCalendarsAction()
      .then((r) => { if (off) return; if (r.ok) setCals(r.calendars); else setErr(r.message); })
      .catch((e) => { if (!off) setErr(actionErrorMessage(e)); });
    return () => { off = true; };
  }, []);
  if (err) return <p className="text-xs text-neg">{err}</p>;
  if (!cals) return <p className="text-xs text-muted-foreground">Loading your calendars…</p>;
  return (
    <div>
      <p className="text-xs font-medium text-foreground mb-1">Calendars showing ({cals.length})</p>
      {cals.length === 0 ? (
        <p className="text-xs text-muted-foreground">None are ticked in Google Calendar.</p>
      ) : (
        <ul className="grid gap-1">
          {cals.map((c) => {
            const scope = scopeForName(c.name);
            const here = inSide(scope, side);
            return (
              <li key={c.id} className={`flex items-center gap-2 text-sm ${here ? "text-foreground" : "text-muted-foreground"}`}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {SCOPE_NAME[scope]}{here ? "" : " · hidden on this tab"}{c.writable ? "" : " · view only"}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        Colours come from Google Calendar. A name with &quot;RX&quot; or &quot;Boxing&quot; shows on Business, &quot;Jamie&quot; on Jamie, anything else on Personal.
        Tick or untick a calendar in Google Calendar to add or drop it here.
      </p>
    </div>
  );
}

function ManageFeeds({ feeds, google, side, run }: { feeds: CalendarFeed[]; google: GoogleStatus; side: TodoSide; run: RunFn }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [color, setColor] = useState(FEED_COLORS[0]);
  const inputCls = "px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40";
  return (
    <div className="rounded-xl border border-card-border bg-surface-2 p-3 mb-3 grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-foreground">Google Calendar</span>
        {google.email ? (
          <>
            <span className="text-xs text-muted-foreground truncate">Connected as {google.email}</span>
            <button
              className="ml-auto text-xs text-neg hover:underline"
              onClick={() => { if (confirm("Disconnect Google? Your events stop showing here. Nothing is deleted in Google.")) run(() => disconnectGoogleAction()); }}
            >Disconnect</button>
          </>
        ) : google.configured ? (
          <a href="/api/google/connect" className="ml-auto px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:bg-accent-hover">Connect Google</a>
        ) : (
          <span className="text-xs text-muted-foreground">Not set up yet — the Google keys haven&apos;t been added to the app.</span>
        )}
      </div>
      {google.email && (
        <p className="text-xs text-muted-foreground">
          Drag events to move them in Google. Your to-dos and project dates appear in Google as a calendar called
          &quot;Money App – Projects &amp; To-Dos&quot;, and a date you change there flows back here.
        </p>
      )}
      {google.email && <ShownGoogleCalendars side={side} />}
      {feeds.length > 0 && (
        <ul className="grid gap-1">
          {feeds.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-sm text-foreground">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: f.color }} />
              <span className="flex-1 truncate">{f.name}</span>
              <button
                className="text-xs text-neg hover:underline"
                onClick={() => { if (confirm(`Stop showing "${f.name}"?`)) run(() => removeCalendarFeed(f.id)); }}
              >Remove</button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-2"
        onSubmit={(e) => { e.preventDefault(); run(() => addCalendarFeed({ name, url, color }), () => { setName(""); setUrl(""); }); }}
      >
        <div className="flex flex-wrap gap-2">
          <input className={`${inputCls} w-40`} placeholder="Name (e.g. Google)" value={name} onChange={(e) => setName(e.target.value)} />
          <input className={`${inputCls} flex-1 min-w-[12rem]`} placeholder="Private iCal link (https:// or webcal://)" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {FEED_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Color ${c}`}
              aria-pressed={color === c}
              onClick={() => setColor(c)}
              className={`h-6 w-6 rounded-full ${color === c ? "ring-2 ring-offset-2 ring-foreground" : ""}`}
              style={{ background: c }}
            />
          ))}
          <button type="submit" className="ml-auto px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:bg-accent-hover">Add calendar</button>
        </div>
      </form>
      <p className="text-xs text-muted-foreground">
        Google: Calendar settings → pick the calendar → &quot;Secret address in iCal format&quot;. Apple: share the calendar and tick
        &quot;Public Calendar&quot;, then copy the link. This is read-only — nothing here changes your calendars.
      </p>
    </div>
  );
}
