"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import { createPortal } from "react-dom";
import { closestCenter, DndContext, KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { todayLocalISO } from "@/lib/date-utils";
import { isPastDue } from "@/lib/task-push";
import { TaskStarButton } from "@/components/TaskStarButton";
import { GymTaskRow } from "@/components/BoxingRxTasks";
import { openOnlyRow, useOneOpenRow } from "@/lib/one-open-row";
import type { GymTaskEdit } from "@/components/useGymTasks";
import { notesText, type GymTask } from "@/lib/gym-tasks";
import { SwipeTodoRow } from "@/components/SwipeTodoRow";
import { useGymTasks } from "@/components/useGymTasks";
import { QUICK_ADD_EVENT } from "@/components/QuickAddMenu";
import { CALENDAR_REFRESH_EVENT, NewEventEditor, ProjectsCalendar, type CalendarFeed, type CalendarItem, type GoogleStatus } from "./ProjectsCalendar";
import { sideColor } from "@/lib/soft-card";
import { AddCircle, cardCls, Chevron, Dropdown, FilterBar, FilterField, ListRow, MenuButton, MenuLink, SearchBox, SECTIONS, SectionIcon, SmartTile, tintOf, type SectionKey } from "./Section";
import { actionErrorMessage } from "@/lib/action-error";
import { addToDay, btnCls, ghostBtn, inputCls, primaryBtn, QuickAddSheet, type AddTo } from "./QuickAddSheet";
import { emailNoteOf, isMailLink, taskLinkHref, withOwnNotes } from "./TaskEmail";
import {
  addMinutes, APP_REMINDER_LIST, defaultScopeFor, dueLabel, fmtDay, fmtDueTime, EARLY_REMINDER_CHOICES, inSide, listOf, PRIORITY_LABEL, PROJECT_COLOR_KEYS, PROJECT_COLORS, projectColorKey, projectHex, PRIORITY_MARK, REPEAT_LABEL,
  PICKER_SCOPES, SCOPE_LABEL, SCOPES, sideShowsGym, type Priority, type ProjectColor, type ProjectRow, type ProjectScope, type ProjectStatus, type RepeatRule, type TaskRow,
} from "@/lib/projects";
import {
  createList, createProject, createTask, deleteList, deleteProject, deleteTask, regenerateSyncToken, renameList, reorderProjects, setProjectColor, updateProject, updateTask,
} from "./actions";

/** The board's side buttons: everything, or one side's own (same rules as the overview cards). */
type Filter = "all" | "personal" | "jamie" | "business";
/** Which of the three pages this is — /projects/calendar, /projects/tasks or /projects. */
export type BoardView = "calendar" | "tasks" | "projects";
const FILTERS: Filter[] = ["all", "personal", "jamie", "business"];
// "personal" is Chris's own side, so it's labelled with his name.
const FILTER_LABEL: Record<Filter, string> = { all: "Everyone", personal: "Chris", jamie: "Jamie", business: "Business" };
type TodoSort = "due" | "important" | "project" | "name" | "newest" | "oldest";
const TODO_SORT_LABEL: Record<TodoSort, string> = {
  due: "Due date", important: "Important first", project: "Project", name: "Name (A–Z)", newest: "Newest added", oldest: "Oldest added",
};

/** Quick "nudge me in…" choices. */
const NUDGE_PICKS: { label: string; days?: number; months?: number }[] = [
  { label: "1 week", days: 7 }, { label: "1 month", months: 1 }, { label: "3 months", months: 3 }, { label: "6 months", months: 6 },
];
type Result = { ok: true } | { ok: false; message: string };
/** Google connection, for the "Add to Google Calendar" button on each to-do. */
const GoogleCtx = createContext<GoogleStatus>({ configured: false, email: null });
/** Every list name a to-do can go in (saved lists, lists in use, "Money App"). */
const ListsCtx = createContext<string[]>([APP_REMINDER_LIST]);
/** False until supabase/projects_reminder_fields.sql has been run (Repeat, Priority, Tags...). */
const DetailsReadyCtx = createContext(true);
/** True on All: every side shows, so each to-do box takes its side's colour
 *  (Personal green, Jamie brown, Business blue). */
const SideTintCtx = createContext(false);
/** Where the board is right now (page, side, open list), so a link out of it —
 *  a to-do's Email — can bring you straight back to that to-do. */
const BoardHereCtx = createContext("/projects/tasks");
/** The time now, ticking each minute: a to-do due today turns overdue once its
 *  time passes (all-day ones at 9 AM), the same moment the app icon counts it. */
const NowCtx = createContext(0);

const VIEW_PATH: Record<BoardView, string> = { calendar: "/projects/calendar", tasks: "/projects/tasks", projects: "/projects" };
const VIEW_TITLE: Record<BoardView, string> = { calendar: "Calendar", tasks: "Tasks", projects: "Projects" };

const STATUS_LABEL: Record<ProjectStatus, string> = { active: "Active", on_hold: "On hold", done: "Done" };

/** Pull every scrolled box around `el` (and the page itself) back so it
 *  isn't scrolled past the end of what's now in it. */
function keepScrollOnPage(el: HTMLElement) {
  const boxes: Element[] = [];
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === "auto" || oy === "scroll") boxes.push(p);
  }
  if (document.scrollingElement) boxes.push(document.scrollingElement);
  for (const b of boxes) {
    const max = Math.max(0, b.scrollHeight - b.clientHeight);
    if (b.scrollTop > max) b.scrollTop = max;
  }
}

function daysLate(due: string, today: string): number {
  return Math.max(1, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 86400000));
}

/** Sort key: day, then time (all-day first), undated last. */
const whenKey = (d: string | null, t: string | null | undefined) => (d ?? "9999") + (t ?? "");

/** True when every word typed shows up somewhere in the to-do's own words. */
function matchesQuery(q: string, ...fields: (string | null | undefined)[]): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
}
const taskText = (t: TaskRow, project: string) => [t.title, t.notes, project, listOf(t), ...(t.tags ?? [])];

function fmtDate(d: string): string {
  return new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}


export function ProjectsClient({
  projects, tasks, savedLists = [], feeds, google, notice, today, token, detailsReady = true, initialFilter = "personal", view, startNew = false, startEvent = false, initialList = null, initialOpen = null, fromToday = false, reading = null,
}: { projects: ProjectRow[]; tasks: TaskRow[]; savedLists?: string[]; feeds: CalendarFeed[]; google: GoogleStatus; notice: string | null; today: string; token: string; detailsReady?: boolean; initialFilter?: Filter; view: BoardView; startNew?: boolean;
  /** ?new=event (the top bar's + → New event) opens a new calendar event */
  startEvent?: boolean; initialList?: string | null; initialOpen?: string | null;
  /** ?from=today: the list was opened from a Today panel (Projects or Tasks),
   *  so its back button returns to that panel instead of the Tasks home. */
  fromToday?: boolean;
  /** The Reading card (server-rendered), shown on the Projects board above the cards. */
  reading?: ReactNode }) {
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [addingProject, setAddingProject] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncToken, setSyncToken] = useState(token);
  // Tasks opens on its home (tiles + lists); tapping one opens that list.
  // ?list= reopens a list (back from an email). ?open=<to-do> alone (an email's
  // "Made from this email") opens the list it's in — Tasks' home shows no rows,
  // so there'd be nothing to open.
  const [openList, setOpenList] = useState<OpenList>(() => {
    const asked = openListFromParam(initialList);
    if (asked || view !== "tasks" || !initialOpen || initialOpen.startsWith("gym:")) return asked;
    const t = tasks.find((x) => x.id === initialOpen);
    return t ? { kind: "list", name: listOf(t) } : null;
  });
  // The sheet is drawn on <body>, so it only opens once the page is in the
  // browser — never during the server render.
  // null = closed; otherwise what the new task starts with (a list's + fills in its list / day / project)
  const [quickAdd, setQuickAdd] = useState<Partial<AddTo> | null>(null);
  // Opened from a Today panel: the list's back button goes Back (to that panel,
  // still open) — but only if we got here inside the app, so there IS an entry
  // to go back to. A page loaded straight at this address goes to the Tasks home.
  const [backToToday, setBackToToday] = useState(false);
  useEffect(() => {
    if (!fromToday || !initialList) return;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const loadedHere = !nav || new URL(nav.name).pathname === window.location.pathname;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!loadedHere) setBackToToday(true);
  }, [fromToday, initialList]);
  // Open ?new / ?open, then drop ?new / ?list / ?open / ?from so a reload doesn't open them again.
  // (?new=event is opened by the calendar itself.)
  useEffect(() => {
    if (!startNew && !startEvent && !initialList && !initialOpen) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (startNew) setQuickAdd({});
    // "gym:<id>" names a BoxingRX task (Today tab: tap a BoxingRX task); a bare id is one of ours.
    if (initialOpen) {
      const key = initialOpen.startsWith("gym:") ? initialOpen : `task:${initialOpen}`;
      openOnlyRow(key);
      // In a long list it would open out of sight — bring it into view.
      requestAnimationFrame(() => document.querySelector(`[data-row="${window.CSS.escape(key)}"]`)?.scrollIntoView({ block: "center" }));
    }
    const u = new URL(window.location.href);
    u.searchParams.delete("new");
    u.searchParams.delete("list");
    u.searchParams.delete("open");
    u.searchParams.delete("from");
    window.history.replaceState(window.history.state, "", u.pathname + u.search);
  }, [startNew, startEvent, initialList, initialOpen]);
  // The top bar's + → New task, tapped while already on one of these pages.
  // It starts the task where you are, like that list's own +: inside Today it's
  // due today, inside a list it lands in that list. (It used to always start on
  // "No date", so a task added from inside Today never showed up there.)
  const quickPresetRef = useRef<Partial<AddTo>>({});
  useEffect(() => {
    const onQuick = (e: Event) => { if ((e as CustomEvent).detail === "task") setQuickAdd({ ...quickPresetRef.current }); };
    window.addEventListener(QUICK_ADD_EVENT, onQuick);
    return () => window.removeEventListener(QUICK_ADD_EVENT, onQuick);
  }, []);
  // The iPhone keeps the app open for days. When it comes back on a new day,
  // reload the page data so Today / Overdue / Next 7 Days count from today.
  const router = useRouter();
  useEffect(() => {
    const check = () => { if (document.visibilityState === "visible" && todayLocalISO() !== today) router.refresh(); };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => { document.removeEventListener("visibilitychange", check); window.removeEventListener("focus", check); };
  }, [today, router]);
  // Overdue counts a to-do from its due time today, so keep "now" moving.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, []);
  const pastDue = (t: TaskRow) => isPastDue(t, today, now);
  const [homeQuery, setHomeQuery] = useState("");
  const openIt = (l: OpenList) => { setBackToToday(false); setOpenList(l); window.scrollTo({ top: 0 }); };
  // The top of the page (title → jump bar) stays frozen while the rest
  // scrolls. Its height goes in --projects-top so anything we scroll to
  // (a section, a project, the tile list) lands just below it, not under it.
  const rootRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const top = topRef.current;
    if (!top) return;
    const ro = new ResizeObserver(() => rootRef.current?.style.setProperty("--projects-top", `${top.offsetHeight + 12}px`));
    ro.observe(top);
    return () => ro.disconnect();
  }, []);
  // When the page gets shorter under you (a to-do leaves the list it was in,
  // an edit panel closes), pull the scroll back onto the page. iPhone Safari
  // doesn't always do this itself — it left a blank, stuck screen below the
  // header after a date change moved a to-do out of Overdue.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ro = new ResizeObserver(() => keepScrollOnPage(root));
    ro.observe(root);
    return () => ro.disconnect();
  }, []);
  const [picking, setPicking] = useState(false);
  // n bumps on every pick so choosing the same project twice still jumps.
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  // BoxingRX's own list belongs to the business, so it shows on All and Business only.
  const gym = useGymTasks(view !== "projects" && sideShowsGym(filter));

  // Every write goes through here: a thrown action (a deploy landing under an
  // open tab, a dropped connection) must say so, not look like a dead button.
  function run(fn: () => Promise<Result>, after?: () => void, failed?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const r = await fn();
        if (!r.ok) { setError(r.message); failed?.(); }
        else {
          after?.();
          // A to-do ticked, moved or deleted can change the iPhone icon's
          // overdue count; the app re-reads it on this event.
          window.dispatchEvent(new Event("money-alerts:refresh"));
        }
      } catch (e) {
        setError(actionErrorMessage(e));
        failed?.();
      }
    });
  }

  const inScope = (s: ProjectScope) => inSide(s, filter);
  // The order picked in Arrange shows straight away, before the save comes back.
  const [projectOrder, setProjectOrder] = useState<string[] | null>(null);
  const rank = new Map((projectOrder ?? []).map((id, i) => [id, i]));
  const sortedProjects = projectOrder
    ? [...projects].sort((a, b) => (rank.get(a.id) ?? projectOrder.length) - (rank.get(b.id) ?? projectOrder.length))
    : projects;
  const visibleProjects = sortedProjects.filter((p) => inScope(p.scope));
  // Arrange only shows this side's cards; the others keep their slots around them.
  function arrangeProjects(nextShown: string[]) {
    const moved = new Set(nextShown);
    const queue = [...nextShown];
    const all = sortedProjects.map((p) => (moved.has(p.id) ? queue.shift()! : p.id));
    const before = projectOrder;
    setProjectOrder(all);
    run(() => reorderProjects(all), undefined, () => setProjectOrder(before));
  }
  const tasksOf = (id: string | null) => tasks.filter((t) => t.project_id === id);
  const allInScope = tasks.filter((t) => inScope(t.scope));
  const openTasks = allInScope.filter((t) => !t.done);
  const projectNameOf = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? "" : "");
  // Reminders lists with something open on this side, alphabetical.
  // plus the lists made here, even while they're empty.
  const reminderLists = [...new Set([...savedLists, ...openTasks.map(listOf)])].sort((a, b) => a.localeCompare(b));
  // Every list a to-do can be moved to, whichever side it's on.
  const allLists = [...new Set([APP_REMINDER_LIST, ...savedLists, ...tasks.map(listOf)])].sort((a, b) => a.localeCompare(b));
  const [addingList, setAddingList] = useState(false);
  const addList = (name: string) => run(() => createList(name), () => { setAddingList(false); openIt({ kind: "list", name: name.trim().replace(/\s+/g, " ") }); });
  // Nudges whose day has come, oldest first. They stay until cleared, moved, or done.
  const nudgesDue = allInScope
    .filter((t) => !t.done && t.nudge_date && t.nudge_date <= today)
    .sort((a, b) => a.nudge_date!.localeCompare(b.nudge_date!));
  const activeProjects = visibleProjects.filter((p) => p.status === "active").length;
  const projectsOverdue = visibleProjects
    .filter((p) => showDone || p.status !== "done")
    .reduce((n, p) => n + tasksOf(p.id).filter((t) => !t.done && pastDue(t)).length, 0);

  // The tiles count the chosen side only, plus BoxingRX where it shows.
  const g = gym.tasks ?? [];
  const openCount = allInScope.filter((t) => !t.done).length + g.length;
  const weekEnd = new Date(`${today}T12:00:00`);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const weekEndIso = weekEnd.toISOString().slice(0, 10);
  const dueWeek =
    allInScope.filter((t) => !t.done && t.due_date && t.due_date >= today && t.due_date <= weekEndIso).length +
    g.filter((t) => t.due && t.due >= today && t.due <= weekEndIso).length;

  // What the calendar draws: due dates of to-dos and projects (honouring the
  // filter and "Show finished"), plus BoxingRX tasks on All and Business.
  const calendarItems: CalendarItem[] = [
    ...tasks
      .filter((t) => t.due_date && inScope(t.scope) && (showDone || !t.done))
      .map((t) => ({ id: `t-${t.id}`, date: t.due_date!, time: t.due_time, title: t.title, kind: "task" as const, done: t.done, move: (d: string) => updateTask(t.id, { due_date: d }), setTime: (tm: string | null) => updateTask(t.id, { due_time: tm }), remove: () => deleteTask(t.id) })),
    ...projects
      .filter((p) => p.due_date && inScope(p.scope) && (showDone || p.status !== "done"))
      .map((p) => ({ id: `p-${p.id}`, date: p.due_date!, time: p.due_time, title: p.name, kind: "project" as const, done: p.status === "done", move: (d: string) => updateProject(p.id, { due_date: d }), setTime: (tm: string | null) => updateProject(p.id, { due_time: tm }) })),
    ...(gym.show ? g : []).filter((t) => t.due).map((t) => ({ id: `g-${t.id}`, date: t.due!.slice(0, 10), title: t.title, kind: "gym" as const, done: false })),
  ];

  // The page menu keeps a Jamie / Business pick when hopping to another page.
  // Chris is the default, and "Everyone" doesn't carry over either, so the
  // Calendar (and Tasks / Projects) open on Chris only unless you pick otherwise.
  const viewHref = (v: BoardView) => `${VIEW_PATH[v]}${filter === "personal" || filter === "all" ? "" : `?side=${filter}`}`;
  // This exact spot — side and open list included — for BoardHereCtx.
  const hereParams = new URLSearchParams();
  if (filter !== "personal") hereParams.set("side", filter);
  if (view === "tasks" && openList) hereParams.set("list", openListParam(openList));
  const here = `${VIEW_PATH[view]}${hereParams.toString() ? `?${hereParams}` : ""}`;
  const vk: SectionKey = view === "tasks" ? "todos" : view;
  const viewCount: Partial<Record<BoardView, number>> = { tasks: openCount, projects: activeProjects };
  const shownProjects = visibleProjects.filter((p) => showDone || p.status !== "done");

  // Tasks home: which smart lists show, what each holds, and how many.
  const gymOn = gym.show;
  const gymDue = (t: GymTask) => (t.due ? t.due.slice(0, 10) : null);
  const smartTiles: SmartKey[] = ["today", "overdue", "week", "starred", "all", "finished", ...(gymOn ? ["boxingrx" as const] : [])];
  const inSmart = (k: SmartKey): { tasks: TaskRow[]; gym: GymTask[] } => {
    const d = (fn: (due: string) => boolean) => ({
      tasks: openTasks.filter((t) => !!t.due_date && fn(t.due_date)),
      gym: g.filter((t) => { const x = gymDue(t); return !!x && fn(x); }),
    });
    switch (k) {
      case "today": return d((x) => x === today);
      // Same as the app icon's number: earlier days, plus today's once their
      // time has passed (they stay in Today too).
      case "overdue": return { ...d((x) => x < today), tasks: openTasks.filter(pastDue) };
      case "week": return d((x) => x >= today && x <= weekEndIso);
      case "starred": return { tasks: openTasks.filter((t) => !!t.important), gym: g.filter((t) => t.priority === "urgent" || t.priority === "high") };
      case "all": return { tasks: openTasks, gym: g };
      case "finished": return { tasks: allInScope.filter((t) => t.done || !!t.last_done_at), gym: [] };
      case "boxingrx": return { tasks: [], gym: g };
    }
  };
  const smartCount = (k: SmartKey) => { const x = inSmart(k); return x.tasks.length + x.gym.length; };
  const listSpec = (l: NonNullable<OpenList>): { title: string; color: string; tasks: TaskRow[]; gym: GymTask[]; finished?: boolean; add?: AddTo } => {
    if (l.kind === "smart") {
      const x = inSmart(l.key);
      return { title: SMART[l.key].label, color: SMART[l.key].color, ...x, finished: l.key === "finished",
        // every list but Finished and BoxingRX gets a +; the day lists start the new task on today
        add: l.key === "finished" || l.key === "boxingrx" ? undefined
          : { projectId: null, scope: defaultScopeFor(filter), ...(l.key === "today" || l.key === "overdue" || l.key === "week" ? { due: today } : {}) } };
    }
    if (l.kind === "list") {
      const i = reminderLists.indexOf(l.name);
      return { title: l.name, color: LIST_COLORS[Math.max(0, i) % LIST_COLORS.length], gym: [],
        tasks: allInScope.filter((t) => listOf(t) === l.name && (showDone || !t.done)),
        add: { projectId: null, scope: defaultScopeFor(filter), list: l.name } };
    }
    const p = projects.find((x) => x.id === l.id);
    return { title: p?.name ?? "Project", color: p ? projectHex(p) : SECTIONS.projects.color, gym: [],
      tasks: tasksOf(l.id).filter((t) => showDone || !t.done),
      add: { projectId: l.id, scope: p?.scope ?? defaultScopeFor(filter) } };
  };
  // What the top bar's + starts a new task with: the open list's preset, if any.
  const openListAdd = view === "tasks" && openList ? listSpec(openList).add : undefined;
  useEffect(() => { quickPresetRef.current = openListAdd ?? {}; });

  return (
    <GoogleCtx.Provider value={google}>
    <DetailsReadyCtx.Provider value={detailsReady}>
    <ListsCtx.Provider value={allLists}>
    <SideTintCtx.Provider value={filter === "all"}>
    <BoardHereCtx.Provider value={here}>
    <NowCtx.Provider value={now}>
    <div ref={rootRef} className="max-w-5xl mx-auto px-4 sm:px-6 pt-4 pb-10">
      {/* Frozen top — must be a DIRECT child of the padded page root, or it
          would only stick for its wrapper's height. The negative margins run
          the faint page tint flush to the top and edge to edge. */}
      <div
        ref={topRef}
        className="sticky top-0 z-30 -mx-4 sm:-mx-6 -mt-4 mb-4 px-4 sm:px-6 pt-3 pb-3 border-b"
        style={{ background: tintOf(vk, 7), borderColor: tintOf(vk, 20, "var(--card-border)") }}
      >
        <div className="flex items-center gap-1">
          <Link href="/personal" aria-label="Back to Overview" title="Overview" className="h-9 w-9 -ml-2 shrink-0 rounded-full flex items-center justify-center text-muted-foreground hover:bg-surface-2">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
          </Link>

          {/* The title is the page menu: Calendar / Tasks / Projects. */}
          <Dropdown
            label={`${VIEW_TITLE[view]} — switch page`}
            buttonClass="flex items-center gap-2 rounded-xl pl-1 pr-2 py-1 -my-1 hover:bg-card/70 cursor-pointer"
            button={<>
              <SectionIcon k={vk} size="sm" />
              <span className="text-2xl font-bold tracking-tight text-foreground">{VIEW_TITLE[view]}</span>
              <span className="text-muted-foreground"><Chevron className="w-3.5 h-3.5" /></span>
            </>}
          >
            {() => (["calendar", "tasks", "projects"] as BoardView[]).map((v) => {
              const k: SectionKey = v === "tasks" ? "todos" : v;
              return (
                <MenuLink key={v} href={viewHref(v)} on={v === view}>
                  <SectionIcon k={k} size="sm" />
                  <span className="font-medium">{SECTIONS[k].label}</span>
                  {viewCount[v] !== undefined && <span className="text-muted-foreground tabular-nums">{viewCount[v]}</span>}
                </MenuLink>
              );
            })}
          </Dropdown>

          <div className="ml-auto flex items-center gap-1">
            {/* Personal-only copy: no "Whose" switch (Everyone / Chris / Jamie / Business). */}
            {/* Less-used switches live behind ⋯ */}
            <Dropdown
              label="More options"
              align="right"
              buttonClass="relative h-9 w-9 rounded-full flex items-center justify-center text-muted-foreground hover:bg-card/70 cursor-pointer"
              button={<>
                <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
                {showDone && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-accent" aria-hidden="true" />}
              </>}
            >
              {(close) => <>
                <MenuButton on={showDone} onClick={() => { setShowDone((v) => !v); close(); }}>Show finished</MenuButton>
                {view !== "projects" && <MenuButton onClick={() => { setSettingsOpen(true); close(); }}>Sync &amp; settings…</MenuButton>}
              </>}
            </Dropdown>
          </div>
        </div>

      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-xl bg-neg/10 text-neg text-sm px-3 py-2">{error}</div>
      )}

      {view === "calendar" && <ProjectsCalendar items={calendarItems} side={filter} feeds={feeds} google={google} notice={notice} today={today} dueWeek={dueWeek} run={run} startAdding={startEvent} />}

      {view === "tasks" && openList && (() => {
        const l = listSpec(openList);
        return (
          <ListView
            key={JSON.stringify(openList)}
            title={l.title}
            color={l.color}
            tasks={l.tasks}
            gymTasks={l.gym}
            finished={l.finished}
            add={l.add}
            onAdd={l.add ? () => setQuickAdd(l.add!) : undefined}
            projects={projects}
            today={today}
            run={run}
            gymEdit={gym.update}
            onBack={backToToday ? () => router.back() : () => openIt(null)}
            backLabel={backToToday ? "Back" : "Lists"}
            listActions={openList.kind === "list" && openList.name !== APP_REMINDER_LIST ? {
              rename: (to) => run(() => renameList(openList.name, to), () => setOpenList({ kind: "list", name: to.trim().replace(/\s+/g, " ") })),
              remove: () => {
                const n = tasks.filter((t) => listOf(t) === openList.name).length;
                if (!window.confirm(`Delete the "${openList.name}" list?${n ? ` Its ${n} to-do${n === 1 ? "" : "s"} move to ${APP_REMINDER_LIST}.` : ""}`)) return;
                run(() => deleteList(openList.name), () => openIt(null));
              },
            } : undefined}
          />
        );
      })()}

      {view === "tasks" && !openList && <div className="mb-8">
        <div className="mb-4 flex items-center gap-2">
          <div className="min-w-0 flex-1"><SearchBox value={homeQuery} onChange={setHomeQuery} placeholder="Search all tasks" /></div>
          <button
            type="button"
            onClick={() => setQuickAdd({})}
            aria-label="New task"
            title="New task"
            className="h-9 w-9 shrink-0 rounded-full bg-accent text-white flex items-center justify-center shadow-[0_1px_3px_rgba(60,40,20,0.2)] hover:bg-accent-hover cursor-pointer"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeWidth={2.8} d="M12 5v14M5 12h14" /></svg>
          </button>
        </div>
        {homeQuery.trim() ? (
          <ListView
            title="Results"
            color="var(--foreground)"
            tasks={openTasks.filter((t) => matchesQuery(homeQuery, ...taskText(t, projectNameOf(t.project_id))))}
            gymTasks={g.filter((t) => matchesQuery(homeQuery, t.contact_name, t.title, notesText(t.notes), t.project, t.category, "BoxingRX"))}
            projects={projects}
            today={today}
            run={run}
            gymEdit={gym.update}
            searchable={false}
          />
        ) : <>
          {nudgesDue.length > 0 && <div className={`${cardCls} overflow-hidden mb-4`}><NudgeBox tasks={nudgesDue} today={today} run={run} /></div>}

          <div className="grid grid-cols-2 gap-2.5 mb-7">
            {smartTiles.map((k, i) => (
              <SmartTile
                key={k}
                label={SMART[k].label}
                color={SMART[k].color}
                icon={SMART[k].icon}
                count={k === "finished" || (k === "boxingrx" && !gym.tasks) ? undefined : smartCount(k)}
                onClick={() => openIt({ kind: "smart", key: k })}
                // an odd one out at the end fills the row
                wide={i === smartTiles.length - 1 && smartTiles.length % 2 === 1}
              />
            ))}
          </div>

          <div className="flex items-baseline justify-between px-1 mb-2">
            <h2 className="text-xl font-bold tracking-tight text-foreground">My Lists</h2>
            {!addingList && <button type="button" onClick={() => setAddingList(true)} className="text-sm font-medium text-accent cursor-pointer">Add List</button>}
          </div>
          {addingList && <NewListForm existing={allLists} onSave={addList} onCancel={() => setAddingList(false)} />}
          {reminderLists.length > 0 && <>
            <ul className={`${cardCls} overflow-hidden divide-y divide-border mb-7`}>
              {reminderLists.map((name, i) => (
                <ListRow
                  key={name}
                  label={name}
                  color={LIST_COLORS[i % LIST_COLORS.length]}
                  icon={LIST_ICON}
                  count={openTasks.filter((t) => listOf(t) === name).length}
                  onClick={() => openIt({ kind: "list", name })}
                />
              ))}
            </ul>
          </>}

          {shownProjects.length > 0 && <>
            <div className="flex items-baseline justify-between px-1 mb-2">
              <h2 className="text-xl font-bold tracking-tight text-foreground">Projects</h2>
              <Link href={viewHref("projects")} className="text-sm font-medium text-accent">Board</Link>
            </div>
            <ul className={`${cardCls} overflow-hidden divide-y divide-border mb-7`}>
              {shownProjects.map((p) => (
                <ListRow
                  key={p.id}
                  label={p.name}
                  color={projectHex(p)}
                  icon={SECTIONS.projects.icon}
                  count={tasksOf(p.id).filter((t) => !t.done).length}
                  onClick={() => openIt({ kind: "project", id: p.id })}
                />
              ))}
            </ul>
          </>}
        </>}
      </div>}

      {view === "projects" && <section className="mb-8">
        <div className="flex items-center gap-2 mb-3">
          <p className="flex-1 min-w-0 text-sm text-muted-foreground">
            {activeProjects} active
            {projectsOverdue > 0 && <> · <span className="text-neg font-medium">{projectsOverdue} overdue</span></>}
          </p>
          {shownProjects.length > 1 && (
            <button className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent-soft cursor-pointer" onClick={() => setPicking(true)}>Arrange</button>
          )}
          <AddCircle label={addingProject ? "Cancel new project" : "New project"} active={addingProject} onClick={() => setAddingProject((v) => !v)} />
        </div>

        {addingProject && (
          <NewProjectForm
            defaultScope={defaultScopeFor(filter)}
            onSave={(v) => run(() => createProject(v), () => setAddingProject(false))}
          />
        )}

        {/* Empty (no bookmarks, follow-ups or highlights) collapses away. */}
        {reading && <div className="mb-4 empty:hidden">{reading}</div>}

        {visibleProjects.length === 0 && !addingProject && (
          <p className={`${cardCls} text-sm text-muted-foreground px-4 py-5 text-center`}>
            No projects yet. Tap + for anything big — it gets its own card.
          </p>
        )}
        {/* Every card on screen: they wrap onto new rows instead of sliding off to the side. */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 items-start">
          {shownProjects.map((p) => (
            <ProjectCard
              key={p.id}
              project={p}
              tasks={tasksOf(p.id)}
              showDone={showDone}
              today={today}
              run={run}
              projects={projects}
              jump={jump?.id === p.id ? jump.n : 0}
            />
          ))}
        </div>
      </section>}

      {view === "projects" && picking && (
        <ProjectPicker
          projects={shownProjects}
          tasksOf={tasksOf}
          today={today}
          onMove={arrangeProjects}
          onClose={() => setPicking(false)}
          onPick={(id) => { setPicking(false); setJump((j) => ({ id, n: (j?.n ?? 0) + 1 })); }}
        />
      )}

      {quickAdd && (
        <QuickAddSheet
          lists={allLists}
          today={today}
          error={error}
          defaultScope={defaultScopeFor(filter)}
          preset={quickAdd}
          projectName={quickAdd.projectId ? projectNameOf(quickAdd.projectId) : ""}
          onClose={() => setQuickAdd(null)}
          onSave={(input, again, saved) => run(() => createTask(input), again ? saved : () => setQuickAdd(null))}
        />
      )}

      {settingsOpen && <SettingsSheet onClose={() => setSettingsOpen(false)}><PhoneAlertsCard /><SyncCard token={syncToken} onRegenerate={() => {
        if (!confirm("Make a new link? The old Calendar link will stop working until you update it.")) return;
        setError(null);
        startTransition(async () => {
          try {
            const r = await regenerateSyncToken();
            if (r.ok) setSyncToken(r.token); else setError(r.message);
          } catch (e) { setError(actionErrorMessage(e)); }
        });
      }} /></SettingsSheet>}
    </div>
    </NowCtx.Provider>
    </BoardHereCtx.Provider>
    </SideTintCtx.Provider>
    </ListsCtx.Provider>
    </DetailsReadyCtx.Provider>
    </GoogleCtx.Provider>
  );
}

type RunFn = (fn: () => Promise<Result>, after?: () => void, failed?: () => void) => void;

/** How long a ticked to-do shows its checked box before it's saved and leaves
 *  the list — long enough to see it land, and to untick a mis-tap. */
const TICK_SHOW_MS = 1200;

/** Tick a to-do now, save it a beat later. Ticking again inside that beat
 *  cancels it; leaving the page inside it saves straight away. */
function useDelayedDone(id: string, due: string | null, run: RunFn) {
  const [ticked, setTicked] = useState(false);
  // A repeating to-do stays open and jumps to its next date — clear the tick.
  const [seenDue, setSeenDue] = useState(due);
  if (seenDue !== due) { setSeenDue(due); setTicked(false); }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const save = useRef(() => {});
  useEffect(() => {
    save.current = () => run(() => updateTask(id, { done: true }), undefined, () => setTicked(false));
  });
  useEffect(() => () => {
    if (timer.current) { clearTimeout(timer.current); save.current(); }
  }, []);
  function toggle() {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      setTicked(false);
      return;
    }
    setTicked(true);
    timer.current = setTimeout(() => { timer.current = null; save.current(); }, TICK_SHOW_MS);
  }
  return [ticked, toggle] as const;
}

function NewProjectForm({ defaultScope, onSave }: {
  defaultScope: ProjectScope;
  onSave: (v: { name: string; notes: string; scope: ProjectScope; due_date: string | null; due_time: string | null }) => void;
}) {
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [scope, setScope] = useState<ProjectScope>(defaultScope);
  const [due, setDue] = useState("");
  const [time, setTime] = useState("");
  return (
    <form
      className={`${cardCls} p-3 mb-3 grid gap-2`}
      onSubmit={(e) => { e.preventDefault(); onSave({ name, notes, scope, due_date: due || null, due_time: (due && time) || null }); }}
    >
      <input className={inputCls} placeholder="Project name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <textarea className={inputCls} rows={2} placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="flex flex-wrap gap-2 items-center">
        <select className={inputCls} value={scope} onChange={(e) => setScope(e.target.value as ProjectScope)}>
          {PICKER_SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}</option>)}
        </select>
        <label className="text-xs text-muted-foreground flex items-center gap-1.5">
          Due <input type="date" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
          <input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} disabled={!due} aria-label="Due time (optional)" />
        </label>
        <button type="submit" className={`${primaryBtn} ml-auto`}>Save project</button>
      </div>
    </form>
  );
}

/** A project colour mixed into the card's white: pct = how much colour. */
const mixCard = (hex: string, pct: number) => `color-mix(in srgb, ${hex} ${pct}%, var(--card))`;
/** The colour darkened enough for text on its own tint (yellow included). */
const deepOf = (hex: string) => `color-mix(in srgb, ${hex} 62%, #000)`;

/** The card colours as round swatches; the picked one has a ring and a tick. */
function ColorSwatches({ value, onPick }: { value: ProjectColor; onPick: (k: ProjectColor) => void }) {
  return (
    <div role="radiogroup" aria-label="Card color" className="flex flex-wrap gap-2">
      {PROJECT_COLOR_KEYS.map((k) => {
        const { hex, label } = PROJECT_COLORS[k];
        const on = k === value;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={label}
            title={label}
            onClick={() => onPick(k)}
            className="h-8 w-8 shrink-0 rounded-full grid place-items-center text-white cursor-pointer transition-transform hover:scale-110 active:scale-95"
            style={{ background: hex, boxShadow: on ? `0 0 0 2px var(--card), 0 0 0 4px ${hex}` : "0 1px 2px rgba(0,0,0,0.15)" }}
          >
            {on && <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
          </button>
        );
      })}
    </div>
  );
}

// One project card on the board: a coloured header with the name, one line of
// facts and a thin progress bar, and its to-dos underneath once opened. Kept
// plain on purpose — a count badge, a percent and a decorative bubble on top
// of all that made it busy.
function Column({ id, title, subtitle, color, lead, done, total, headerRight, below, collapsed, onToggle, children }: {
  id?: string; title: React.ReactNode; subtitle?: React.ReactNode; color: string; done: number; total: number;
  /** before the name (the colour button) */
  lead?: React.ReactNode;
  /** under the facts line, inside the header (the colour swatches) */
  below?: React.ReactNode;
  headerRight?: React.ReactNode; collapsed?: boolean; onToggle?: () => void; children: React.ReactNode;
}) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <section
      id={id}
      className="min-w-0 scroll-mt-[var(--projects-top,4rem)] overflow-hidden rounded-2xl border bg-card shadow-[0_2px_8px_rgba(60,40,20,0.06)]"
      style={{ borderColor: mixCard(color, 40) }}
    >
      <div
        className={`relative px-4 py-3 ${onToggle ? "cursor-pointer select-none" : ""}`}
        style={{ background: `linear-gradient(135deg, ${mixCard(color, 26)}, ${mixCard(color, 10)})` }}
        onClick={onToggle}
        aria-expanded={onToggle ? !collapsed : undefined}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-1.5 text-base font-bold tracking-tight" style={{ color: deepOf(color) }}>
              {lead}
              <span className="truncate">{title}</span>
            </h2>
            {subtitle && <p className="text-xs text-foreground/70 mt-0.5">{subtitle}</p>}
          </div>
          {headerRight && <div className="shrink-0" onClick={(e) => e.stopPropagation()}>{headerRight}</div>}
        </div>
        {below && <div onClick={(e) => e.stopPropagation()}>{below}</div>}
        {total > 0 && (
          <div role="progressbar" aria-label={`${pct}% done`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
            className="mt-2.5 h-1.5 rounded-full overflow-hidden" style={{ background: "color-mix(in srgb, var(--card) 75%, transparent)" }}>
            <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: color }} />
          </div>
        )}
      </div>
      {!collapsed && <div className="border-t" style={{ borderColor: mixCard(color, 30) }}>{children}</div>}
    </section>
  );
}

function ProjectCard({ project: p, tasks, showDone, today, run, projects, jump }: {
  project: ProjectRow; tasks: TaskRow[]; showDone: boolean; today: string; run: RunFn; projects: ProjectRow[]; jump: number;
}) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Picked from Arrange: open it and scroll down to it.
  const [seenJump, setSeenJump] = useState(jump);
  if (jump !== seenJump) {
    setSeenJump(jump);
    if (jump) setExpanded(true);
  }
  useEffect(() => {
    if (!jump) return;
    requestAnimationFrame(() =>
      document.getElementById(`project-${p.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, [jump, p.id]);
  const [name, setName] = useState(p.name);
  const [notes, setNotes] = useState(p.notes ?? "");
  // The date boxes, and whether they were touched — Save only sends a date you changed.
  const [due, setDue] = useState(p.due_date ?? "");
  const [dueTime, setDueTime] = useState(p.due_time?.slice(0, 5) ?? "");
  const [dueDirty, setDueDirty] = useState(false);
  const total = tasks.length;
  const finished = tasks.filter((t) => t.done).length;
  const late = p.due_date && p.status !== "done" && p.due_date < today;
  const open = tasks.filter((t) => !t.done);
  const now = useContext(NowCtx);
  const lateCount = open.filter((t) => isPastDue(t, today, now)).length;
  // The colour you tap shows straight away; it lets go once the saved one comes back.
  const [picked, setPicked] = useState<ProjectColor | null>(null);
  const [seenColor, setSeenColor] = useState(p.color);
  if (seenColor !== p.color) { setSeenColor(p.color); setPicked(null); }
  const colorKey = picked ?? projectColorKey(p);
  const hex = PROJECT_COLORS[colorKey].hex;
  const [choosing, setChoosing] = useState(false);
  const pickColor = (k: ProjectColor) => {
    if (k === colorKey) return;
    const before = picked;
    setPicked(k);
    run(() => setProjectColor(p.id, k), undefined, () => setPicked(before));
  };

  return (
    <Column
      id={`project-${p.id}`}
      color={hex}
      lead={
        <button
          type="button"
          aria-label={`Change ${p.name}'s color`}
          aria-expanded={choosing}
          title="Change color"
          className="-ml-1.5 h-7 w-7 shrink-0 grid place-items-center rounded-full cursor-pointer hover:bg-card/60"
          onClick={(e) => { e.stopPropagation(); setChoosing((v) => !v); }}
        >
          <span className="h-4 w-4 rounded-full" style={{ background: hex, boxShadow: "0 0 0 2px var(--card), 0 1px 3px rgba(0,0,0,0.25)" }} />
        </button>
      }
      below={choosing && (
        <div className="mt-3 flex items-center gap-2 flex-wrap">
          <ColorSwatches value={colorKey} onPick={pickColor} />
          <button type="button" className="ml-auto rounded-full px-3 py-1 text-xs font-semibold cursor-pointer hover:bg-card/60" style={{ color: deepOf(hex) }} onClick={() => setChoosing(false)}>Done</button>
        </div>
      )}
      title={editing ? <input className={`${inputCls} w-full font-semibold`} value={name} onChange={(e) => setName(e.target.value)} /> : p.name}
      subtitle={
        <>
          {SCOPE_LABEL[p.scope]}{p.status !== "active" && <> · {STATUS_LABEL[p.status]}</>}
          {/* one count — what's left; the bar shows how far along it is */}
          {total > 0 && <> · {open.length > 0 ? `${open.length} left` : "all done"}</>}
          {p.due_date && <> · <span className={late ? "text-neg font-medium" : ""}>due {fmtDay(p.due_date, today)}</span></>}
          {lateCount > 0 && <> · <span className="text-neg font-medium">{lateCount} overdue</span></>}
        </>
      }
      collapsed={!expanded}
      onToggle={() => setExpanded((v) => !v)}
      done={finished}
      total={total}
      headerRight={<button className={`${btnCls} !px-2 hover:bg-card/60`} style={{ color: deepOf(hex) }} onClick={() => {
        // opening: start from the project as it is now (the calendar may have moved its date)
        if (!editing) { setName(p.name); setNotes(p.notes ?? ""); setDue(p.due_date ?? ""); setDueTime(p.due_time?.slice(0, 5) ?? ""); setDueDirty(false); }
        setEditing((v) => !v); setExpanded(true);
      }}>{editing ? "Close" : "Edit"}</button>}
    >
      {editing && (
        <div className="grid gap-2 m-3 p-3 rounded-xl bg-surface-2">
          <textarea className={inputCls} rows={2} placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-xs text-muted-foreground">Color</span>
            <ColorSwatches value={colorKey} onPick={pickColor} />
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <select className={inputCls} value={p.status} onChange={(e) => run(() => updateProject(p.id, { status: e.target.value as ProjectStatus }))}>
              {(Object.keys(STATUS_LABEL) as ProjectStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
            <select className={inputCls} value={p.scope} onChange={(e) => run(() => updateProject(p.id, { scope: e.target.value as ProjectScope }))}>
              {PICKER_SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}</option>)}
            </select>
            <label className="text-xs text-muted-foreground flex items-center gap-1.5">
              Due
              <input type="date" className={inputCls} value={due} onChange={(e) => { setDue(e.target.value); setDueDirty(true); }}
                onBlur={(e) => { if ((e.target.value || null) !== p.due_date) run(() => updateProject(p.id, { due_date: e.target.value || null })); }} />
              <input type="time" className={inputCls} value={dueTime} onChange={(e) => { setDueTime(e.target.value); setDueDirty(true); }} disabled={!due} aria-label="Due time (optional)"
                onBlur={(e) => { if ((e.target.value || null) !== (p.due_time?.slice(0, 5) ?? null)) run(() => updateProject(p.id, { due_time: e.target.value || null })); }} />
            </label>
            {/* Save sends the date too: an iPhone date box may never blur before the panel closes. */}
            <button className={primaryBtn} onClick={() => run(() => updateProject(p.id, { name, notes, ...(dueDirty ? { due_date: due || null, due_time: due ? dueTime || null : null } : {}) }), () => { setDueDirty(false); setEditing(false); })}>Save</button>
            <button
              className={`${btnCls} text-neg hover:bg-neg/10 ml-auto`}
              onClick={() => { if (confirm(`Delete "${p.name}" and its ${total} to-do${total === 1 ? "" : "s"}?`)) run(() => deleteProject(p.id)); }}
            >Delete project</button>
          </div>
        </div>
      )}
      {!editing && p.notes && <p className="px-4 pt-3 text-xs text-muted-foreground whitespace-pre-wrap">{p.notes}</p>}
      <TaskList tasks={tasks} showDone={showDone} today={today} run={run} projects={projects} />
      <AddTask projectId={p.id} defaultScope={p.scope} run={run} />
    </Column>
  );
}

function TaskList({ tasks, showDone, today, run, projects, sort = "due", showProject, showList, empty }: {
  tasks: TaskRow[]; showDone: boolean; today: string; run: RunFn; projects: ProjectRow[];
  sort?: TodoSort | "finished"; showProject?: boolean; showList?: boolean;
  /** what to say when nothing is left, e.g. after a search */
  empty?: string;
}) {
  const projectName = (id: string | null) => (id ? projects.find((p) => p.id === id)?.name ?? "" : "");
  const byDue = (a: TaskRow, b: TaskRow) => whenKey(a.due_date, a.due_time).localeCompare(whenKey(b.due_date, b.due_time));
  const byAdded = (a: TaskRow, b: TaskRow) => (a.created_at ?? "").localeCompare(b.created_at ?? "");
  const order: Record<TodoSort | "finished", (a: TaskRow, b: TaskRow) => number> = {
    due: byDue,
    // most recently finished first
    finished: (a, b) => (b.done_at ?? b.last_done_at ?? "").localeCompare(a.done_at ?? a.last_done_at ?? ""),
    important: (a, b) => Number(!!b.important) - Number(!!a.important) || byDue(a, b),
    // to-dos with no project go last
    project: (a, b) =>
      Number(!a.project_id) - Number(!b.project_id) || projectName(a.project_id).localeCompare(projectName(b.project_id)) || byDue(a, b),
    name: (a, b) => a.title.localeCompare(b.title),
    newest: (a, b) => byAdded(b, a),
    oldest: byAdded,
  };
  const shown = tasks
    .filter((t) => showDone || !t.done)
    // open first, then the chosen order
    .sort((a, b) => Number(a.done) - Number(b.done) || order[sort](a, b));
  if (shown.length === 0) return <p className="text-sm text-muted-foreground px-4 py-6 text-center">{empty ?? (showDone ? "Nothing here." : "All clear — nothing open.")}</p>;
  return <ul className="divide-y divide-border">{shown.map((t) => <TaskItem key={t.id} task={t} today={today} run={run} projects={projects} project={showProject ? projectName(t.project_id) : ""} list={showList ? listOf(t) : ""} />)}</ul>;
}

function TaskItem({ task: t, today, run, projects, project, list }: { task: TaskRow; today: string; run: RunFn; projects: ProjectRow[]; project?: string; list?: string }) {
  // Tapping the title opens the details, and every line there changes in
  // place (drop-downs, date boxes, text) — no separate Edit form. Opening one
  // closes any other that was open.
  const [open, setOpen] = useOneOpenRow(`task:${t.id}`);
  const [toCalendar, setToCalendar] = useState(false);
  const detailsReady = useContext(DetailsReadyCtx);
  const sideTint = useContext(SideTintCtx);
  const [ticked, tick] = useDelayedDone(t.id, t.due_date, run);
  const checked = t.done || ticked;
  const now = useContext(NowCtx);
  const late = !t.done && t.due_date && t.due_date < today;
  // due earlier today: in Overdue (and on the app icon), so it reads red too
  const pastTime = !t.done && !late && isPastDue(t, today, now);
  const nudge = !t.done && !!t.nudge_date;
  const nudgeNow = nudge && t.nudge_date! <= today;
  const meta: React.ReactNode[] = [];
  if (t.done && t.done_at) meta.push(<>Finished {fmtDay(t.done_at.slice(0, 10), today)}</>);
  if (t.due_date) meta.push(
    <span className={late || pastTime ? "text-neg font-medium" : t.due_date === today ? "text-warn font-medium" : ""}>
      {dueLabel(t.due_date, t.due_time, today)}{late ? ` · ${daysLate(t.due_date, today)}d late` : ""}
    </span>,
  );
  if (project) meta.push(<>{project}</>);
  if (list) meta.push(<>{list}</>);
  if (nudge) meta.push(<span className={nudgeNow ? "text-accent font-medium" : ""}>Nudge {fmtDay(t.nudge_date!, today)}</span>);
  if (t.repeat_rule) meta.push(<span title="Repeats">↻ {REPEAT_LABEL[t.repeat_rule]}</span>);
  // so you can tell a note is in there without opening it — just a small mark
  if (t.notes?.trim()) meta.push(
    <span role="img" aria-label="Has notes" title="Has notes" className="inline-flex align-[-1px]">
      <svg aria-hidden="true" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3" /></svg>
    </span>,
  );
  const check = (
    <input
      type="checkbox"
      checked={checked}
      aria-label={`Mark "${t.title}" ${checked ? "not done" : "done"}`}
      className="todo-check mt-px"
      onChange={() => (t.done ? run(() => updateTask(t.id, { done: false })) : tick())}
    />
  );
  return (
    <li data-row={`task:${t.id}`}>
    {/* Swipe right = done, left = quick new date ("Pick a date" opens the
        details, where Date is near the top). Off while the details are open,
        so dragging in a text box doesn't swipe the row. */}
    <SwipeTodoRow
      rounded=""
      today={today}
      due={t.due_date}
      disabled={t.done || ticked || open}
      onDone={tick}
      onMove={(d) => run(() => updateTask(t.id, { due_date: d }))}
      onPickDate={() => setOpen(true)}
    >
    <div className={`px-4 py-2.5 transition-opacity duration-300 ${ticked ? "opacity-50" : ""}`}>
      {open ? (
        // Opened: the details take over the row, starting with this same line
        // (tick box, name, star) — so the name shows once, not twice.
        <TaskDetails
          task={t}
          projects={projects}
          today={today}
          run={run}
          detailsReady={detailsReady}
          check={check}
          checked={checked}
          star={<StarButton task={t} run={run} />}
          onCalendar={() => setToCalendar(true)}
          onClose={() => setOpen(false)}
        />
      ) : (
      <div className="flex items-start gap-3">
        {check}
        <button
          type="button"
          aria-expanded={false}
          title="Show details"
          className="min-w-0 flex-1 text-left cursor-pointer"
          onClick={() => setOpen(true)}
        >
          {/* a long name stops at two lines here; it shows whole once opened */}
          <TaskName task={t} checked={checked} className="line-clamp-2" />
          {(meta.length > 0 || sideTint) && (
            // one line; whatever doesn't fit trails off rather than wrapping
            <span className="block truncate text-xs text-muted-foreground mt-0.5">
              {sideTint && <span aria-label={SCOPE_LABEL[t.scope]} title={SCOPE_LABEL[t.scope]} className="inline-block h-2 w-2 rounded-full mr-1.5 align-[1px]" style={{ background: sideColor(t.scope) }} />}
              {meta.map((m, i) => <span key={i}>{i > 0 && <span aria-hidden className="mx-1.5 opacity-50">·</span>}{m}</span>)}
            </span>
          )}
          {/* notes and tags show once it's opened — the row stays two lines */}
        </button>
        <StarButton task={t} run={run} />
      </div>
      )}
      {/* on <body>, so a project column's scroll box can't clip the pop-up */}
      {toCalendar && createPortal(<TaskToCalendar task={t} today={today} run={run} onClose={() => setToCalendar(false)} />, document.body)}
    </div>
    </SwipeTodoRow>
    </li>
  );
}

/** A to-do's name as its row shows it: priority mark, struck through once done. */
function TaskName({ task: t, checked, className = "" }: { task: TaskRow; checked: boolean; className?: string }) {
  return (
    <span className={`block text-[15px] leading-snug ${checked ? "line-through text-muted-foreground" : "text-foreground"} ${className}`}>
      {t.priority && <span className="text-neg font-semibold mr-1" aria-label={`${PRIORITY_LABEL[t.priority]} priority`}>{PRIORITY_MARK[t.priority]}</span>}
      {t.title}
    </span>
  );
}

/** A details box that looks like plain text until you tap it. */
const cellCls =
  "min-w-0 max-w-full bg-transparent p-0 [font:inherit] text-foreground placeholder:text-muted-foreground/70 focus:outline-none";
/** Right-aligned value text on a details row (inputs, date boxes and drop-downs alike). */
const valueCls = "text-right [text-align-last:right] [&::-webkit-date-and-time-value]:text-right";

/** A details box's own copy of a saved value. Typing stays local; it saves
 *  when you leave the box, after a pause (`delay`, for date boxes), or when
 *  the box goes away — on an iPhone the panel often closes without the box
 *  ever losing focus, and a blur-only save silently dropped the change. */
function useDraft(value: string, save: (v: string) => void, delay?: number) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  const [focused, setFocused] = useState(false);
  // true from a change until it's sent
  const [dirty, setDirty] = useState(false);
  // A newly saved value (this save landing, a ✕, the Reminders sync) replaces
  // the copy — unless you're in the box with a change not sent yet. (Holding it
  // just for being focused left a cleared time still showing 9:45: an iPhone
  // keeps the time box focused after its picker closes.)
  if (value !== seen) {
    setSeen(value);
    if (!focused || !dirty) setDraft(value);
  }
  const latest = useRef({ draft, value, save });
  useEffect(() => { latest.current = { draft, value, save }; });
  const sent = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    setDirty(false);
    const { draft: d, value: v, save: s } = latest.current;
    if (d === v || d === sent.current) return;
    sent.current = d;
    s(d);
  }, []);
  // ...and when the box goes away
  useEffect(() => flush, [flush]);
  return {
    draft,
    set(v: string) {
      setDraft(v);
      setDirty(true);
      latest.current = { ...latest.current, draft: v };
      if (delay !== undefined) {
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, delay);
      }
    },
    /** Empty it and save that now (the ✕). */
    clear() {
      setDraft("");
      latest.current = { ...latest.current, draft: "" };
      flush();
    },
    onFocus: () => setFocused(true),
    onBlur: () => { setFocused(false); flush(); },
  };
}

function TextCell({ value, onSave, label, placeholder = "None", multiline, wrap, required, inputMode, autoFocus, className = "" }: {
  value: string; onSave: (v: string) => void; label: string; placeholder?: string;
  multiline?: boolean; required?: boolean; inputMode?: "url" | "text"; autoFocus?: boolean; className?: string;
  /** one line of text that wraps to show whole (a long name), instead of being cut off */
  wrap?: boolean;
}) {
  const d = useDraft(value, (v) => {
    const c = wrap ? v.replace(/\s*\n\s*/g, " ").trim() : v.trim();
    if ((required && !c) || c === value.trim()) return;
    onSave(c);
  });
  const props = {
    value: d.draft,
    placeholder,
    autoFocus,
    "aria-label": label,
    className: `${cellCls} w-full ${className}`,
    onFocus: d.onFocus,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => d.set(e.target.value),
    // a title can't be blanked — put the old one back
    onBlur: () => { d.onBlur(); if (required && !d.draft.trim()) d.set(value); },
  };
  const done = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
  };
  if (multiline || wrap) {
    return <GrowingTextarea {...props} className={`${props.className} resize-none overflow-hidden`}
      {...(wrap ? { enterKeyHint: "done" as const, onKeyDown: done } : {})} />;
  }
  return <input {...props} inputMode={inputMode} enterKeyHint="done" onKeyDown={done} />;
}

/** A to-do's notes. A long note shows as a two-line preview so the Date and
 *  other fields stay on screen; tap it (or "More") to open the whole note to
 *  read or edit. Short notes edit in place as before. */
function NotesCell({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const long = value.length > 90 || value.split("\n").filter((l) => l.trim()).length > 2;
  const [open, setOpen] = useState(false);
  if (long && !open) {
    return (
      <button type="button" onClick={() => setOpen(true)} aria-label="Show full notes"
        className="block w-full text-left text-sm leading-relaxed break-words">
        <span className="line-clamp-2 whitespace-pre-line">{value}</span>
        <span className="mt-0.5 block text-xs font-medium text-accent">More</span>
      </button>
    );
  }
  return (
    <>
      <TextCell multiline label="Notes" placeholder="Add notes" value={value} autoFocus={open}
        className="text-sm leading-relaxed break-words" onSave={onSave} />
      {long && open && (
        <button type="button" onClick={() => setOpen(false)}
          className="mt-0.5 block text-xs font-medium text-accent">Less</button>
      )}
    </>
  );
}

/** A text box that grows to fit what's in it, so a long note shows whole. */
function GrowingTextarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  // Opened to type in: start at the end, not before the first letter.
  const { autoFocus } = props;
  useLayoutEffect(() => {
    const el = ref.current;
    if (autoFocus && el) el.setSelectionRange(el.value.length, el.value.length);
  }, [autoFocus]);
  return <textarea ref={ref} rows={1} {...props} />;
}

/** A date or time box that saves itself a moment after you pick, with a ✕
 *  to empty it. The box's text is set by hand rather than through React's
 *  `value`: React also writes the value attribute, and the iPhone picker's
 *  Reset button puts the box back to that attribute — so Reset did nothing.
 *  With no attribute, Reset empties the box, which clears it like the ✕. */
function WhenCell({ type, value, onSave, label, autoFocus, clearable, className = "" }: {
  type: "date" | "time"; value: string; onSave: (v: string) => void; label: string; autoFocus?: boolean; clearable?: boolean; className?: string;
}) {
  const d = useDraft(value, onSave, 1000);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.value !== d.draft) ref.current.value = d.draft;
  }, [d.draft]);
  return (
    <>
      <input
        ref={ref}
        type={type}
        aria-label={label}
        autoFocus={autoFocus}
        className={`${cellCls} ${valueCls} min-h-[1.5em] cursor-pointer ${className}`}
        onFocus={d.onFocus}
        onBlur={d.onBlur}
        onChange={(e) => d.set(e.target.value)}
      />
      {clearable && d.draft && (
        // a roomy tap area around a small grey circle
        <button type="button" aria-label={`Clear ${label.toLowerCase()}`} onClick={d.clear}
          className="-my-1.5 -mr-2 grid h-8 w-8 shrink-0 place-items-center rounded-full">
          <span aria-hidden className="grid h-5 w-5 place-items-center rounded-full bg-foreground/10 text-[10px] leading-none text-muted-foreground">✕</span>
        </button>
      )}
    </>
  );
}

/** Little up/down chevrons: "this opens a menu". */
function MenuChevron() {
  return (
    <svg aria-hidden viewBox="0 0 10 16" className="pointer-events-none h-3 w-2 shrink-0 text-muted-foreground/70" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 6l3-3 3 3M2 10l3 3 3-3" />
    </svg>
  );
}

/** A drop-down that reads like plain text; hands over the pick straight away. */
function PickCell({ value, onPick, label, className = "", children }: {
  value: string; onPick: (v: string) => void; label: string; className?: string; children: React.ReactNode;
}) {
  return (
    <span className="flex min-w-0 items-center justify-end gap-1.5">
      <select
        value={value}
        aria-label={label}
        className={`${cellCls} ${valueCls} appearance-none cursor-pointer truncate ${className}`}
        onChange={(e) => onPick(e.target.value)}
      >{children}</select>
      <MenuChevron />
    </span>
  );
}

/** "Nudge me": None, one-tap choices counted from today, or any date. */
function NudgeCell({ value, today, onSave }: { value: string; today: string; onSave: (v: string | null) => void }) {
  const [custom, setCustom] = useState(false);
  if (custom) {
    return <WhenCell type="date" label="Nudge me on" value={value} autoFocus onSave={(v) => { onSave(v || null); setCustom(false); }} />;
  }
  return (
    <PickCell label="Nudge me" value={value} onPick={(v) => (v === "custom" ? setCustom(true) : onSave(v.replace("pick:", "") || null))}>
      <option value="">None</option>
      {value && <option value={value}>{fmtDate(value)}</option>}
      {NUDGE_PICKS.map((p) => <option key={p.label} value={`pick:${addToDay(today, p)}`}>In {p.label}</option>)}
      <option value="custom">Pick a date…</option>
    </PickCell>
  );
}

/** One line of a details card: label on the left, the value (and its control) on the right. */
function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 px-3.5 py-2">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">{children}</div>
    </div>
  );
}

const detailCard = "overflow-hidden rounded-xl bg-surface-2 divide-y divide-foreground/[0.07]";

type TaskPatch = Parameters<typeof updateTask>[1];

/** The opened-up view of a to-do, laid out like a Reminder's details on the
 *  iPhone: every line changes right where it shows, and lines that don't
 *  apply yet (Time before a date) or are empty and rarely used (behind
 *  "More options") stay out of the way. Changes collect here and go out
 *  together on Save, or when the panel closes (Cancel drops them) — saving
 *  each pick straight away closed the panel after picking a date, so you
 *  couldn't change two things. */
function TaskDetails({ task: saved, projects, today, run, detailsReady, check, checked, star, onCalendar, onClose }: {
  task: TaskRow; projects: ProjectRow[]; today: string; run: RunFn; detailsReady: boolean;
  /** the row's own tick box and star, kept on the top line */
  check: React.ReactNode; checked: boolean; star: React.ReactNode;
  onCalendar: () => void; onClose: () => void;
}) {
  const google = useContext(GoogleCtx);
  const lists = useContext(ListsCtx);
  const here = useContext(BoardHereCtx);
  const [more, setMore] = useState(false);
  // Renaming: the name on the top line turns into a box (the pencil), with a
  // Save right beside it while you type.
  const [naming, setNaming] = useState(false);
  // The unsaved changes. The ref is what Save sends: a box still being typed
  // in hands its text over on the blur Save causes, before a re-render.
  const [draft, setDraft] = useState<TaskPatch>({});
  const draftRef = useRef<TaskPatch>({});
  // Bumped by Cancel so every box starts over from the saved values.
  const [resetKey, setResetKey] = useState(0);
  // Off while Cancel throws the boxes away, so their goodbye hand-over is ignored.
  const live = useRef(true);
  useEffect(() => { live.current = true; }, [resetKey]);
  const save = (patch: TaskPatch) => {
    if (!live.current) return;
    draftRef.current = { ...draftRef.current, ...patch };
    setDraft(draftRef.current);
  };
  // Changes not saved with Save go out anyway when the panel closes some other
  // way (tapping the title, opening another to-do, the back arrow) or the app
  // is put away. They used to be dropped, so a note typed without tapping Save
  // silently vanished. Cancel empties the draft first, so it still discards.
  const latest = useRef({ run, id: saved.id });
  useEffect(() => { latest.current = { run, id: saved.id }; });
  const sendPending = useCallback(() => {
    const patch = draftRef.current;
    if (Object.keys(patch).length === 0) return;
    draftRef.current = {};
    setDraft({});
    // if it fails, the changes go back in the boxes (behind any newer ones)
    const putBack = () => { draftRef.current = { ...patch, ...draftRef.current }; setDraft(draftRef.current); };
    latest.current.run(() => updateTask(latest.current.id, patch), undefined, putBack);
  }, []);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== "hidden") return;
      // a box still being typed in hands its text over when it loses focus
      (document.activeElement as HTMLElement | null)?.blur?.();
      sendPending();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      // The boxes hand over their text in their own goodbye, which React runs
      // after this one — so send a tick later, once it's all in.
      setTimeout(sendPending, 0);
    };
  }, [sendPending]);
  const dirty = Object.keys(draft).length > 0;
  function commit() {
    (document.activeElement as HTMLElement | null)?.blur?.();
    const patch = draftRef.current;
    if (Object.keys(patch).length === 0) { onClose(); return; }
    run(() => updateTask(saved.id, patch), () => { draftRef.current = {}; setDraft({}); onClose(); });
  }
  function cancel() {
    live.current = false;
    draftRef.current = {};
    setDraft({});
    setResetKey((k) => k + 1);
  }
  // What the boxes show: the saved to-do with the unsaved changes on top.
  const t = { ...saved, ...draft, tags: saved.tags } as TaskRow;
  const late = !t.done && t.due_date && t.due_date < today;
  const tags = typeof draft.tags === "string" ? draft.tags : (saved.tags ?? []).join(", ");
  // A to-do made from an email: "From …", a tidy line or two and "Open email"
  // stand in for its raw notes and link. The link itself (to change it, or
  // open the email in Gmail) waits under "More options".
  const fromMail = isMailLink(t.url);
  const mailNote = fromMail ? emailNoteOf(t.notes) : null;
  // Shown when they have something, or once "More options" is tapped.
  const showUrl = detailsReady && (more || (!!t.url && !fromMail));
  const showNudge = more || !!t.nudge_date;
  const showTags = detailsReady && (more || !!tags);
  const showLocation = detailsReady && (more || !!t.location);
  const footer = [
    t.created_at && `Added ${fmtDate(t.created_at.slice(0, 10))}`,
    t.last_done_at && `Last done ${fmtDate(t.last_done_at.slice(0, 10))}`,
    t.done && t.done_at && `Finished ${fmtDate(t.done_at.slice(0, 10))}`,
  ].filter(Boolean).join(" · ");
  // One way back to the email. A Gmail one opens in a pop-up over this to-do
  // (a Cmd-click goes to its own page); an Outlook one opens Outlook.
  const openEmail = fromMail && t.url ? (
    <a href={taskLinkHref(t.url) ?? t.url} target="_blank" rel="noopener noreferrer" className="shrink-0 font-medium text-accent">Open email ↗</a>
  ) : null;
  const mailMark = (
    <svg className="h-3.5 w-3.5 shrink-0 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 6h16v12H4zM4 7l8 6 8-6" />
    </svg>
  );
  const renamed = draft.title !== undefined && draft.title !== saved.title;
  return (
    <div className="grid gap-2.5 text-[13px]">
      {/* The row's own line, so the name shows once: tap it to close, or the
          pencil to rename. (A name that only read as plain text didn't look
          changeable — a to-do made from an email kept the email's subject.)
          The panel's Save sits far below on a long to-do, so while renaming
          (or with a new name unsaved) a Save shows right here too. */}
      <div className="flex items-start gap-3">
        {check}
        {naming ? (
          <div className="min-w-0 flex-1" onBlur={() => setNaming(false)}>
            <TextCell wrap autoFocus label="Name" placeholder="Name" value={t.title} required
              className="-mx-1.5 -my-0.5 rounded-md bg-surface-2 px-1.5 py-0.5 text-[15px] leading-snug" onSave={(v) => save({ title: v })} />
          </div>
        ) : (
          <>
            <button type="button" aria-expanded title="Hide details" className="min-w-0 flex-1 text-left cursor-pointer" onClick={onClose}>
              <TaskName task={t} checked={checked} />
            </button>
            <button type="button" aria-label="Rename" title="Rename" onClick={() => setNaming(true)}
              className="shrink-0 -mt-0.5 h-7 w-7 rounded-full grid place-items-center text-muted-foreground hover:bg-surface-2">
              <svg className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4 12.5-12.5z" />
              </svg>
            </button>
          </>
        )}
        {(naming || renamed) && (
          // Pressing it mustn't take focus from the name box first: that
          // would hide the button before the tap landed. commit() itself
          // lets go of the box, which hands the new name over, then saves.
          <button type="button" className={`${primaryBtn} shrink-0 -my-0.5`} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={commit}>
            Save
          </button>
        )}
        {star}
      </div>

      <div key={resetKey} className="grid gap-2.5">
      {/* Notes and link — like the top of a Reminder */}
      <div className={detailCard}>
        {mailNote ? (
          <>
            {/* Made from an email: who sent it, a tidy line or two, one way back to it */}
            <div className="px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                {mailMark}
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  From <span className="font-medium text-foreground">{mailNote.from}</span>
                </span>
                {openEmail}
              </div>
              {mailNote.preview && <p className="mt-1 line-clamp-2 text-muted-foreground">{mailNote.preview}</p>}
            </div>
            {/* Your own notes, in a box of their own under the email (they used
                to hide behind a tap on the email's preview) */}
            <div className="px-3.5 py-2.5">
              <NotesCell value={mailNote.own} onSave={(v) => save({ notes: withOwnNotes(mailNote.head, v) })} />
            </div>
          </>
        ) : (
          <>
            <div className="px-3.5 py-2.5">
              <NotesCell value={t.notes ?? ""} onSave={(v) => save({ notes: v || null })} />
            </div>
            {openEmail && (
              <div className="flex items-center gap-2 px-3.5 py-2.5">
                {mailMark}
                <span className="min-w-0 flex-1 text-muted-foreground">Made from an email</span>
                {openEmail}
              </div>
            )}
          </>
        )}
        {showUrl && (
          <div className="flex items-center gap-2 px-3.5 py-2.5">
            <TextCell label="URL" placeholder="Add a link" value={t.url ?? ""} inputMode="url" onSave={(v) => save({ url: v || null })} />
            {t.url && <a href={taskLinkHref(t.url) ?? t.url} target="_blank" rel="noopener noreferrer" className="shrink-0 font-medium text-accent">Open ↗</a>}
          </div>
        )}
      </div>

      {/* When */}
      <div className={detailCard}>
        <DetailRow label="Date">
          <WhenCell type="date" label="Date" clearable value={t.due_date ?? ""} className={late ? "text-neg font-medium" : ""}
            onSave={(v) => save(v ? { due_date: v } : { due_date: null, due_time: null })} />
        </DetailRow>
        {t.due_date && (
          <DetailRow label="Time">
            <WhenCell type="time" label="Time" clearable value={t.due_time?.slice(0, 5) ?? ""} onSave={(v) => save({ due_time: v || null })} />
          </DetailRow>
        )}
        {detailsReady && t.due_date && (
          <DetailRow label="Repeat">
            <PickCell label="Repeat" value={t.repeat_rule ?? ""} onPick={(v) => save({ repeat_rule: (v || null) as RepeatRule | null })}>
              <option value="">Never</option>
              {(Object.keys(REPEAT_LABEL) as RepeatRule[]).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
            </PickCell>
          </DetailRow>
        )}
        {t.due_date && (
          // The star is the "alert me" mark: only starred to-dos pop up on the
          // phone (lib/task-push.ts). Same switch as the star on the top line,
          // so it saves straight away like the star does.
          <DetailRow label="Phone alert">
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {saved.important
                ? `Pops up at ${t.due_time ? fmtDueTime(t.due_time) : "9:00 AM"}`
                : "Off · still shows when late"}
            </span>
            <AlertSwitch on={!!saved.important} title={t.title} onToggle={() => run(() => updateTask(saved.id, { important: !saved.important }))} />
          </DetailRow>
        )}
        {/* Only a starred to-do pops up, so its Early reminder only matters then. */}
        {detailsReady && t.due_time && saved.important && (
          <DetailRow label="Early reminder">
            <PickCell label="Early reminder" value={String(t.early_reminder_minutes ?? "")}
              onPick={(v) => save({ early_reminder_minutes: v === "" ? null : Number(v) })}>
              <option value="">None</option>
              {EARLY_REMINDER_CHOICES.map((c) => <option key={c.minutes} value={c.minutes}>{c.label}</option>)}
            </PickCell>
          </DetailRow>
        )}
        {showNudge && (
          <DetailRow label="Nudge me">
            <NudgeCell value={t.nudge_date ?? ""} today={today} onSave={(v) => save({ nudge_date: v })} />
          </DetailRow>
        )}
      </div>

      {/* Where it belongs */}
      <div className={detailCard}>
        <DetailRow label="List">
          <PickCell label="List" value={listOf(t)} onPick={(v) => save({ reminder_list: v })}>
            {lists.map((l) => <option key={l} value={l}>{l}</option>)}
          </PickCell>
        </DetailRow>
        <DetailRow label="Project">
          <PickCell label="Project" value={t.project_id ?? ""} onPick={(v) => save({ project_id: v || null })}>
            <option value="">None</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </PickCell>
        </DetailRow>
        {/* Always shown (it used to hide under "More options") — which side a to-do is on matters every time */}
        <DetailRow label="Type">
          <PickCell label="Type" value={t.scope} onPick={(v) => save({ scope: v as ProjectScope })}>
            {PICKER_SCOPES.map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}</option>)}
          </PickCell>
        </DetailRow>
        {detailsReady && (
          <DetailRow label="Priority">
            <PickCell label="Priority" value={t.priority ?? ""} onPick={(v) => save({ priority: (v || null) as Priority | null })}>
              <option value="">None</option>
              {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_MARK[p]} {PRIORITY_LABEL[p]}</option>)}
            </PickCell>
          </DetailRow>
        )}
        {showTags && (
          <DetailRow label="Tags">
            <TextCell label="Tags, split with commas" placeholder="bills, house" value={tags} className={valueCls} onSave={(v) => save({ tags: v })} />
          </DetailRow>
        )}
        {showLocation && (
          <DetailRow label="Location">
            <TextCell label="Location" placeholder="Add" value={t.location ?? ""} className={valueCls} onSave={(v) => save({ location: v || null })} />
          </DetailRow>
        )}
      </div>
      </div>


      <div className="flex items-center gap-2">
        {dirty && <span className="px-1 text-xs text-warn">Unsaved changes</span>}
        <div className="ml-auto flex items-center gap-2">
          {dirty && <button type="button" className={ghostBtn} onClick={cancel}>Cancel</button>}
          {/* nothing changed: it just closes, so it says so */}
          <button type="button" className={primaryBtn} onClick={commit}>{dirty ? "Save" : "Done"}</button>
        </div>
      </div>

      {!detailsReady && (
        <p className="px-1 text-xs text-warn">Repeat, Early reminder, Priority, Tags, URL and Location turn on after a one-time database update.</p>
      )}

      <div className="flex items-center gap-3 px-1">
        <button type="button" className="shrink-0 font-medium text-accent" onClick={() => setMore((v) => !v)}>
          {more ? "Fewer options" : "More options"}
        </button>
        <span className="ml-auto truncate text-[11px] text-muted-foreground">{footer}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {google.email ? (
          <button type="button" className={`${btnCls} bg-accent-soft text-accent hover:bg-accent/15`} onClick={onCalendar}>Add to Google Calendar</button>
        ) : google.configured ? (
          <a href="/api/google/connect" className={`${btnCls} bg-accent-soft text-accent hover:bg-accent/15`}>Connect Google Calendar</a>
        ) : null}
        <button type="button" className={`${btnCls} ml-auto text-neg hover:bg-neg/10`}
          onClick={() => { if (window.confirm(`Delete "${t.title}"?`)) run(() => deleteTask(t.id)); }}>Delete</button>
      </div>
    </div>
  );
}

/** Make a Google Calendar event from a to-do: keep the to-do, or turn it into
 *  the event (the to-do is deleted once Google has the event). */
function TaskToCalendar({ task: t, today, run, onClose }: { task: TaskRow; today: string; run: RunFn; onClose: () => void }) {
  const [keep, setKeep] = useState(true);
  const timed = !!t.due_time;
  return (
    <NewEventEditor
      date={t.due_date ?? today}
      heading="Add to Google Calendar"
      initial={{
        title: t.title,
        description: [t.notes, taskLinkHref(t.url)].filter(Boolean).join("\n\n"),
        location: t.location ?? "",
        // a dated to-do with no time becomes an all-day event
        allDay: !!t.due_date && !timed,
        startTime: t.due_time ?? "09:00",
        endTime: t.due_time ? addMinutes(t.due_time, 60) : "10:00",
        // a timed to-do's Early Reminder carries over as the event's alert
        ...(timed && t.early_reminder_minutes ? { alert: t.early_reminder_minutes } : {}),
      }}
      extra={
        <fieldset className="grid gap-1.5 rounded-lg border border-card-border p-2.5 text-xs text-foreground">
          <legend className="px-1 text-muted-foreground">And the to-do?</legend>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" name={`keep-${t.id}`} checked={keep} onChange={() => setKeep(true)} className="mt-0.5" />
            <span>Keep it on my list too</span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" name={`keep-${t.id}`} checked={!keep} onChange={() => setKeep(false)} className="mt-0.5" />
            <span>Turn it into the event (removes the to-do; its notes go on the event)</span>
          </label>
          {keep && t.due_date && (
            <span className="text-muted-foreground">It already shows on its due date in your Money App Google calendar — this adds a separate event.</span>
          )}
        </fieldset>
      }
      onClose={onClose}
      onCreated={() => {
        onClose();
        window.dispatchEvent(new Event(CALENDAR_REFRESH_EVENT));
        if (!keep) run(() => deleteTask(t.id));
      }}
    />
  );
}

function StarButton({ task: t, run }: { task: TaskRow; run: RunFn }) {
  return (
    <TaskStarButton
      starred={!!t.important}
      title={t.title}
      onToggle={(next) => new Promise((resolve) => run(() => updateTask(t.id, { important: next }), () => resolve(true), () => resolve(false)))}
    />
  );
}

/** The "Phone alert" switch in a to-do's details. On = starred. */
function AlertSwitch({ on, title, onToggle }: { on: boolean; title: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={on ? `Turn off the phone alert for "${title}"` : `Alert my phone when "${title}" is due`}
      onClick={onToggle}
      className={`shrink-0 inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? "bg-warn" : "bg-foreground/20"}`}
    >
      <span className={`inline-block h-5 w-5 transform rounded-full bg-card shadow transition-transform ${on ? "translate-x-5" : "translate-x-0.5"}`} />
    </button>
  );
}

/** To-dos whose nudge day has come. Each one stays here until it's done,
 *  pushed out again, or its nudge is cleared. */
function NudgeBox({ tasks, today, run }: { tasks: TaskRow[]; today: string; run: RunFn }) {
  return (
    // Amber wash + a stripe down the left so it stands apart from the plain rows below.
    <div
      className="px-4 py-3 border-b border-border"
      style={{
        background: "color-mix(in srgb, var(--warn) 14%, var(--card))",
        boxShadow: "inset 4px 0 0 var(--warn)",
      }}
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-warn mb-2">
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0a3 3 0 11-6 0" /></svg>
        Nudges · {tasks.length} to check on
      </p>
      <ul className="space-y-2.5">
        {tasks.map((t) => <NudgeRow key={t.id} t={t} today={today} run={run} />)}
      </ul>
    </div>
  );
}

function NudgeRow({ t, today, run }: { t: TaskRow; today: string; run: RunFn }) {
  const [ticked, tick] = useDelayedDone(t.id, t.due_date, run);
  return (
    <li className={`flex flex-wrap items-center gap-2 transition-opacity duration-300 ${ticked ? "opacity-60" : ""}`}>
      <input
        type="checkbox"
        checked={ticked}
        aria-label={ticked ? `Untick "${t.title}"` : `Mark "${t.title}" done`}
        className="todo-check"
        onChange={tick}
      />
      <span className={`min-w-0 flex-1 text-sm text-foreground ${ticked ? "line-through" : ""}`}>
        {t.important && <span className="text-warn" aria-label="Important">★ </span>}
        {t.title}
        <span className="block text-xs text-muted-foreground">
          {listOf(t)} · nudge set for {fmtDate(t.nudge_date!)}{t.due_date ? ` · due ${fmtDate(t.due_date)}` : ""}
        </span>
      </span>
      <button type="button" className={`${btnCls} border border-card-border bg-card text-foreground hover:bg-surface-2`}
        onClick={() => run(() => updateTask(t.id, { nudge_date: addToDay(today, { months: 1 }) }))}>Again in 1 month</button>
      <button type="button" className={ghostBtn} onClick={() => run(() => updateTask(t.id, { nudge_date: null }))}>Clear nudge</button>
    </li>
  );
}

/** Rename a list in place of its title. */
function RenameListForm({ name, onSave, onCancel }: { name: string; onSave: (to: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(name);
  const ok = !!v.trim() && v.trim() !== name;
  return (
    <form className="mb-3 flex flex-wrap items-center gap-2 px-1" onSubmit={(e) => { e.preventDefault(); if (ok) onSave(v); else onCancel(); }}>
      <input
        autoFocus
        enterKeyHint="done"
        maxLength={60}
        aria-label="List name"
        className="min-w-0 flex-1 rounded-lg border border-card-border bg-card px-2.5 py-1.5 text-xl font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}
      />
      <button type="submit" className={primaryBtn}>Save</button>
      <button type="button" className={ghostBtn} onClick={onCancel}>Cancel</button>
    </form>
  );
}

/** Where "New to-do" at the foot of a list puts it. */
/** Where a new to-do goes from a list: its project, side, list, and (day lists) its day. */

/** "Add List": a name box under My Lists. */
function NewListForm({ existing, onSave, onCancel }: { existing: string[]; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const clash = existing.some((l) => l.toLowerCase() === name.trim().toLowerCase());
  return (
    <form
      className={`${cardCls} mb-3 flex flex-wrap items-center gap-2 p-3`}
      onSubmit={(e) => { e.preventDefault(); if (name.trim() && !clash) onSave(name); }}
    >
      <input
        autoFocus
        enterKeyHint="done"
        maxLength={60}
        // 16px so the iPhone doesn't zoom in
        className="min-w-0 flex-1 rounded-lg border border-card-border bg-card px-2.5 py-1.5 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40"
        placeholder="List name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}
      />
      <button type="submit" disabled={!name.trim() || clash} className={`${primaryBtn} disabled:opacity-40`}>Add</button>
      <button type="button" className={ghostBtn} onClick={onCancel}>Cancel</button>
      {clash && <p className="basis-full text-xs text-muted-foreground">There&apos;s already a list called that.</p>}
    </form>
  );
}

function AddTask({ projectId, defaultScope, list, due: startDue = "", run }: { projectId: string | null; defaultScope: ProjectScope; list?: string; due?: string; run: RunFn }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [due, setDue] = useState(startDue);
  const [time, setTime] = useState("");
  const reset = () => { setTitle(""); setNotes(""); setDue(startDue); setTime(""); };
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-3 px-4 py-3 border-t border-border text-[15px] font-medium text-accent hover:bg-surface-2 cursor-pointer"
      >
        <span className="h-[1.375rem] w-[1.375rem] shrink-0 rounded-full bg-accent text-white flex items-center justify-center" aria-hidden="true">
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeWidth={3.5} d="M12 5v14M5 12h14" /></svg>
        </span>
        New to-do
      </button>
    );
  }
  return (
    <form
      className="flex flex-wrap gap-2 px-4 py-3 border-t border-border"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        run(() => createTask({ title, notes, project_id: projectId, due_date: due || null, due_time: (due && time) || null, scope: defaultScope, reminder_list: list ?? null }), reset);
      }}
    >
      <input
        autoFocus
        className={`${inputCls} flex-1 min-w-[10rem]`}
        placeholder="What needs doing?"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
      />
      <textarea
        rows={2}
        className={`${inputCls} basis-full resize-y`}
        placeholder="Notes (optional)"
        aria-label="Notes"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
      <input type="date" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due date" />
      <input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} disabled={!due} aria-label="Due time (optional)" />
      <button type="submit" className={primaryBtn}>Add</button>
      <button type="button" className={ghostBtn} onClick={() => { setOpen(false); reset(); }}>Cancel</button>
    </form>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-3">
      <p className="text-xs font-medium text-foreground mb-1">{label}</p>
      <div className="flex gap-2">
        <input readOnly className={`${inputCls} flex-1 min-w-0 font-mono text-xs`} value={value} onFocus={(e) => e.currentTarget.select()} />
        <button
          className={ghostBtn}
          onClick={async () => {
            try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* user can select the field */ }
          }}
        >{copied ? "Copied" : "Copy"}</button>
      </div>
    </div>
  );
}

/** The smart lists on the Tasks home, with their colour and icon. */
type SmartKey = "today" | "overdue" | "week" | "starred" | "all" | "finished" | "boxingrx";
type OpenList = { kind: "smart"; key: SmartKey } | { kind: "list"; name: string } | { kind: "project"; id: string } | null;
const SMART: Record<SmartKey, { label: string; color: string; icon: React.ReactNode }> = {
  today: { label: "Today", color: "#2f7de1", icon: <><rect x="4" y="5" width="16" height="15" rx="2" /><path strokeLinecap="round" d="M8 3v4M16 3v4M4 10h16" /></> },
  overdue: { label: "Overdue", color: "#d64545", icon: <><circle cx="12" cy="12" r="8" /><path strokeLinecap="round" d="M12 8v4l2.5 2.5" /></> },
  week: { label: "Next 7 Days", color: "#0f8f83", icon: <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 6l6 6-6 6" /> },
  starred: { label: "Starred", color: "#e08a1e", icon: <path strokeLinejoin="round" d="M12 4l2.4 5 5.4.6-4 3.7 1.1 5.3L12 16l-4.9 2.6 1.1-5.3-4-3.7 5.4-.6z" /> },
  all: { label: "All", color: "#56606b", icon: <path strokeLinecap="round" strokeLinejoin="round" d="M4 13l2-7h12l2 7M4 13v5h16v-5M4 13h5l1 2h4l1-2h5" /> },
  finished: { label: "Finished", color: "#8b9099", icon: <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /> },
  boxingrx: { label: "BoxingRX", color: "#1f5fa8", icon: <path strokeLinecap="round" strokeLinejoin="round" d="M6.5 7v10M17.5 7v10M3.5 10v4M20.5 10v4M6.5 12h11" /> },
};
const SMART_KEYS = Object.keys(SMART) as SmartKey[];
/** ?list= ↔ the open list: a smart list's key, "list:<name>" or "project:<id>". */
function openListFromParam(v: string | null | undefined): OpenList {
  if (!v) return null;
  if ((SMART_KEYS as string[]).includes(v)) return { kind: "smart", key: v as SmartKey };
  if (v.startsWith("list:") && v.length > 5) return { kind: "list", name: v.slice(5) };
  if (v.startsWith("project:") && v.length > 8) return { kind: "project", id: v.slice(8) };
  return null;
}
function openListParam(l: NonNullable<OpenList>): string {
  return l.kind === "smart" ? l.key : l.kind === "list" ? `list:${l.name}` : `project:${l.id}`;
}
const LIST_COLORS = ["#2f7de1", "#d64545", "#e08a1e", "#0f8f83", "#8a4fd1", "#c2477e", "#56606b"];
const LIST_ICON = <path strokeLinecap="round" strokeLinejoin="round" d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />;

/** One opened list: back to the home, a big coloured title and count, then
 *  the rows (our to-dos in full; BoxingRX tasks open their own editor). */
function ListView({ title, color, tasks, gymTasks, projects, today, run, gymEdit, onBack, backLabel = "Lists", finished, add, onAdd, listActions, searchable = true }: {
  title: string; color: string; tasks: TaskRow[]; gymTasks: GymTask[]; projects: ProjectRow[]; today: string; run: RunFn; gymEdit: GymTaskEdit;
  onBack?: () => void; backLabel?: string; finished?: boolean; add?: AddTo; searchable?: boolean;
  /** the + by the title: opens New Task set up for this list */
  onAdd?: () => void;
  /** One of My Lists: Rename and Delete under ⋯ by its title. */
  listActions?: { rename: (to: string) => void; remove: () => void };
}) {
  const [renaming, setRenaming] = useState(false);
  const [q, setQ] = useState("");
  const [show, setShow] = useState("all"); // "all" | "important" | "none" | "boxingrx" | project id
  const [sort, setSort] = useState<TodoSort>("due");
  const nameOf = new Map(projects.map((p) => [p.id, p.name]));
  const all = [
    ...tasks.map((t) => {
      const project = t.project_id ? nameOf.get(t.project_id) ?? "Project" : "";
      return {
        id: `t-${t.id}`, due: t.due_date, time: t.due_time, title: t.title, project, projectId: t.project_id, done: t.done,
        doneAt: t.done_at ?? t.last_done_at ?? "", important: !!t.important, added: t.created_at ?? "", text: taskText(t, project),
        node: <TaskItem key={`t-${t.id}`} task={t} today={today} run={run} projects={projects} project={project} />,
      };
    }),
    ...gymTasks.map((t) => ({
      id: `g-${t.id}`, due: t.due ? t.due.slice(0, 10) : null, time: null, title: t.title, project: "BoxingRX", projectId: "boxingrx", done: false,
      doneAt: "", important: t.priority === "urgent" || t.priority === "high", added: "", text: [t.contact_name, t.title, notesText(t.notes), t.project, t.category, t.priority, "BoxingRX"],
      node: <GymTaskRow key={`g-${t.id}`} t={t} today={today} tag="BoxingRX" edit={gymEdit} />,
    })),
  ];
  type Row = (typeof all)[number];
  const byDue = (a: Row, b: Row) => whenKey(a.due, a.time).localeCompare(whenKey(b.due, b.time));
  const order: Record<TodoSort, (a: Row, b: Row) => number> = {
    due: byDue,
    important: (a, b) => Number(b.important) - Number(a.important) || byDue(a, b),
    // no project goes last
    project: (a, b) => Number(!a.project) - Number(!b.project) || a.project.localeCompare(b.project) || byDue(a, b),
    name: (a, b) => a.title.localeCompare(b.title),
    newest: (a, b) => b.added.localeCompare(a.added),
    oldest: (a, b) => a.added.localeCompare(b.added),
  };
  // Only projects that have something in this list are worth offering.
  const projectChoices = [...new Map(all.filter((r) => r.projectId && r.projectId !== "boxingrx").map((r) => [r.projectId!, r.project])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const hasGym = all.some((r) => r.projectId === "boxingrx");
  const activeShow = show === "all" || show === "important" || show === "none" || (show === "boxingrx" && hasGym) || projectChoices.some(([id]) => id === show) ? show : "all";
  const rows = all
    .filter((r) =>
      (activeShow === "all" ? true
        : activeShow === "important" ? r.important
        : activeShow === "none" ? !r.projectId
        : r.projectId === activeShow) &&
      matchesQuery(q, ...r.text))
    // open first; finished lists show the latest finished first
    .sort((a, b) => Number(a.done) - Number(b.done) || (finished ? b.doneAt.localeCompare(a.doneAt) : order[sort](a, b)));
  const narrowed = q.trim() !== "" || activeShow !== "all";
  return (
    <div className="mb-8">
      {onBack && (
        <button type="button" onClick={onBack} className="-ml-1.5 mb-1 inline-flex items-center gap-0.5 rounded-full px-1.5 py-1 text-[15px] font-medium text-accent hover:bg-accent-soft cursor-pointer">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
          {backLabel}
        </button>
      )}
      {renaming && listActions ? (
        <RenameListForm name={title} onSave={(to) => { listActions.rename(to); setRenaming(false); }} onCancel={() => setRenaming(false)} />
      ) : (
        <div className="flex items-center justify-between gap-3 px-1 mb-3">
          <h2 className="min-w-0 truncate text-[28px] leading-tight font-bold tracking-tight" style={{ color }}>{title}</h2>
          <span className="ml-auto shrink-0 text-[28px] leading-tight font-bold tabular-nums" style={{ color }}>{narrowed ? `${rows.length}/${all.length}` : all.length}</span>
          {onAdd && (
            <button
              type="button"
              onClick={onAdd}
              aria-label={`New task in ${title}`}
              title="New task"
              className="h-9 w-9 shrink-0 rounded-full bg-accent text-white flex items-center justify-center shadow-[0_1px_3px_rgba(60,40,20,0.2)] hover:bg-accent-hover cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeWidth={2.8} d="M12 5v14M5 12h14" /></svg>
            </button>
          )}
          {listActions && (
            <Dropdown
              label={`${title} list options`}
              align="right"
              buttonClass="-mr-1 h-9 w-9 shrink-0 rounded-full flex items-center justify-center text-muted-foreground hover:bg-surface-2 cursor-pointer"
              button={<svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>}
            >
              {(close) => <>
                <MenuButton onClick={() => { close(); setRenaming(true); }}>Rename list</MenuButton>
                <MenuButton onClick={() => { close(); listActions.remove(); }}><span className="text-neg">Delete list</span></MenuButton>
              </>}
            </Dropdown>
          )}
        </div>
      )}
      {searchable && all.length > 1 && (
        <FilterBar
          query={q}
          onQuery={setQ}
          placeholder={`Search ${title}`}
          active={Number(activeShow !== "all") + Number(!finished && sort !== "due")}
          onReset={() => { setShow("all"); setSort("due"); }}
        >
          <FilterField label="Show" value={activeShow} onChange={setShow}>
            <option value="all">Everything</option>
            <option value="important">★ Starred</option>
            <option value="none">No project</option>
            {hasGym && <option value="boxingrx">BoxingRX</option>}
            {projectChoices.length > 0 && <optgroup label="Project">
              {projectChoices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </optgroup>}
          </FilterField>
          {!finished && (
            <FilterField label="Sort by" value={sort} onChange={(v) => setSort(v as TodoSort)}>
              {(Object.keys(TODO_SORT_LABEL) as TodoSort[]).map((k) => <option key={k} value={k}>{TODO_SORT_LABEL[k]}</option>)}
            </FilterField>
          )}
        </FilterBar>
      )}
      <div className={`overflow-hidden ${cardCls}`}>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground px-4 py-6 text-center">{narrowed ? "Nothing matches." : finished ? "Nothing finished yet." : "Nothing here — all clear."}</p>
        ) : (
          <ul className="divide-y divide-border">{rows.map((r) => r.node)}</ul>
        )}
        {add && <AddTask projectId={add.projectId} defaultScope={add.scope} list={add.list} due={add.due} run={run} />}
      </div>
    </div>
  );
}

/** Arrange: drag the grip or tap ↑ ↓ to set the cards' order; tap a name to go to it. */
function ProjectPicker({ projects, tasksOf, today, onMove, onClose, onPick }: {
  projects: ProjectRow[]; tasksOf: (id: string) => TaskRow[]; today: string; onMove: (ids: string[]) => void; onClose: () => void; onPick: (id: string) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // iPhone: a 200ms hold reads as a drag; a finger that slides sooner is a scroll.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const ids = projects.map((p) => p.id);
  const move = (from: number, to: number) => { if (to >= 0 && to < ids.length && from !== to) onMove(arrayMove(ids, from, to)); };
  function onDragEnd({ active, over }: DragEndEvent) {
    if (over) move(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
  }
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label="Arrange projects">
      <div
        className="w-full sm:max-w-md max-h-[75vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 flex items-center justify-between border-b border-border">
          <div>
            <h3 className="text-base font-semibold text-foreground">Arrange projects</h3>
            <p className="text-[11px] text-muted-foreground">Tap ↑ ↓ to move one · hold the grip to drag</p>
          </div>
          <button className={ghostBtn} onClick={onClose}>Done</button>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={ids} strategy={verticalListSortingStrategy}>
            <ul className="overflow-y-auto divide-y divide-border">
              {projects.map((p, i) => (
                <ArrangeRow
                  key={p.id}
                  project={p}
                  tasks={tasksOf(p.id)}
                  today={today}
                  first={i === 0}
                  last={i === projects.length - 1}
                  onUp={() => move(i, i - 1)}
                  onDown={() => move(i, i + 1)}
                  onPick={() => onPick(p.id)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      </div>
    </div>
  );
}

function ArrangeRow({ project: p, tasks, today, first, last, onUp, onDown, onPick }: {
  project: ProjectRow; tasks: TaskRow[]; today: string; first: boolean; last: boolean; onUp: () => void; onDown: () => void; onPick: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: p.id });
  const open = tasks.filter((t) => !t.done);
  const now = useContext(NowCtx);
  const late = open.filter((t) => isPastDue(t, today, now)).length;
  const arrow = "h-9 w-9 shrink-0 grid place-items-center rounded-lg text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-25 disabled:pointer-events-none cursor-pointer";
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, background: mixCard(projectHex(p), 8) }}
      className={`flex items-center gap-1 pl-2 pr-2 ${isDragging ? "relative z-10 shadow-lg" : ""}`}
    >
      {/* the card's colour, so you can spot it in the list */}
      <span aria-hidden="true" className="self-stretch w-1.5 my-2 shrink-0 rounded-full" style={{ background: projectHex(p) }} />
      <button
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        className="h-9 w-8 shrink-0 grid place-items-center text-muted-foreground cursor-grab active:cursor-grabbing touch-none"
        aria-label={`Drag ${p.name}`}
      >
        <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="3" r="1.5" /><circle cx="9" cy="3" r="1.5" />
          <circle cx="3" cy="8" r="1.5" /><circle cx="9" cy="8" r="1.5" />
          <circle cx="3" cy="13" r="1.5" /><circle cx="9" cy="13" r="1.5" />
        </svg>
      </button>
      <button className="flex-1 min-w-0 text-left py-3 pr-2" onClick={onPick}>
        <span className="block text-sm font-medium text-foreground truncate">{p.name}</span>
        <span className="block text-xs text-muted-foreground">
          {STATUS_LABEL[p.status]} · {open.length} open
          {p.due_date && <> · due {fmtDate(p.due_date)}</>}
          {late > 0 && <> · <span className="text-neg font-medium">{late} overdue</span></>}
        </span>
      </button>
      <button className={arrow} onClick={onUp} disabled={first} aria-label={`Move ${p.name} up`}>↑</button>
      <button className={arrow} onClick={onDown} disabled={last} aria-label={`Move ${p.name} down`}>↓</button>
    </li>
  );
}

/** Sync & settings, from the ⋯ menu: a sheet over the page. */
function SettingsSheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const backdrop = useBackdropClose(onClose);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label="Sync and settings">
      <div
        className="w-full sm:max-w-lg max-h-[85vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 flex items-center justify-between border-b border-border">
          <h3 className="text-base font-semibold text-foreground">Sync &amp; settings</h3>
          <button className={ghostBtn} onClick={onClose}>Done</button>
        </div>
        <div className="overflow-y-auto px-4 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** iPhone alerts for to-dos: how many phones get them, and a test button. */
function PhoneAlertsCard() {
  const [info, setInfo] = useState<{ phones: number; configured: boolean } | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/push/register", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setInfo({ phones: j.phones ?? 0, configured: !!j.configured }))
      .catch(() => {});
  }, []);
  async function test() {
    setTesting(true);
    setResult(null);
    try {
      const r = await fetch("/api/push/test", { method: "POST" });
      const j = await r.json().catch(() => ({}));
      setResult(j.ok ? `Sent to ${j.sent} phone${j.sent === 1 ? "" : "s"} — it should show in a few seconds.` : j.error ?? `Didn't send${j.failed?.length ? ` (${j.failed.join(", ")})` : ""}.`);
    } catch (e) {
      setResult(actionErrorMessage(e));
    } finally {
      setTesting(false);
    }
  }
  return (
    <div className="mb-5 pb-5 border-b border-border">
      <h2 className="text-base font-semibold text-foreground">Phone alerts</h2>
      <p className="text-xs text-muted-foreground mb-2">
        The MoneyApp iPhone app buzzes with a banner and sound when a starred (★) to-do is due (all-day ones at 9:00 AM), and again at its Early reminder.
        Other to-dos stay quiet: they still show in Overdue and in the 7 AM morning summary. Tap a to-do&apos;s star to get its alert.
        Open the iPhone app once and tap Allow when it asks about notifications.
      </p>
      <p className="text-xs text-foreground mb-2">
        {info == null ? "Checking…"
          : !info.configured ? "Not switched on yet — the Apple push key still needs adding in Vercel."
          : info.phones === 0 ? "No phone set up yet."
          : `${info.phones} phone${info.phones === 1 ? "" : "s"} set up.`}
      </p>
      <button className={ghostBtn} disabled={testing} onClick={test}>{testing ? "Sending…" : "Send a test alert"}</button>
      {result && <p role="status" className="text-xs text-muted-foreground mt-2">{result}</p>}
    </div>
  );
}

function SyncCard({ token, onRegenerate }: { token: string; onRegenerate: () => void }) {
  const origin = typeof window === "undefined" ? "https://moneyapp-two.vercel.app" : window.location.origin;
  const calUrl = `${origin}/api/projects/calendar/${token}.ics`;
  const webcal = calUrl.replace(/^https?:/, "webcal:");
  return (
    <div>
      <h2 className="text-base font-semibold text-foreground">Sync with Apple</h2>
      <p className="text-xs text-muted-foreground mb-3">These links are private — anyone with them can see your to-do titles. Don&apos;t share them.</p>

      <h3 className="text-sm font-semibold text-foreground mb-1">Calendar (shows due dates)</h3>
      <p className="text-xs text-muted-foreground mb-2">
        On your iPhone, tap <a className="text-accent underline" href={webcal}>this link</a> and choose Subscribe. Or in Calendar:
        Calendars → Add Calendar → Add Subscribed Calendar, and paste the address. One-way: edit here, it shows up there.
      </p>
      <p className="text-xs text-muted-foreground mb-2">
        Skip this if Google Calendar is connected: your to-dos already reach the phone through Google&apos;s
        &ldquo;Money App – Projects &amp; To-Dos&rdquo; calendar, and subscribing here too shows every to-do twice.
      </p>
      <CopyField label="Calendar address" value={calUrl} />

      <h3 className="text-sm font-semibold text-foreground mb-1 mt-4">Siri</h3>
      <p className="text-xs text-muted-foreground mb-2">
        Say <b>&ldquo;Hey Siri, add a task in Money App&rdquo;</b> or <b>&ldquo;Hey Siri, add an event in Money App&rdquo;</b>. Siri asks what, and you
        answer with the day and time, like &ldquo;call the bank tomorrow at 3&rdquo; or &ldquo;dentist Tuesday 2 to 3&rdquo;. Tasks land in
        the Money App list. Events go on your main Google calendar, with no guests invited. Needs the latest iPhone app.
      </p>
      <p className="text-xs text-muted-foreground mb-2">
        To use your own words, like &ldquo;Hey Siri, add a task&rdquo;: in the Shortcuts app tap +, add Money App&apos;s <i>Add Task</i> (or <i>Add
        Calendar Event</i>) action, and name the Shortcut what you want to say. Siri&apos;s own &ldquo;remind me&rdquo; and &ldquo;add to my
        calendar&rdquo; still go to Apple&apos;s apps.
      </p>
      <p className="text-xs text-muted-foreground mb-2">
        From a Shortcut without the app (or on an iPad): <i>Dictate Text</i>, then <i>Get Contents of URL</i>, method POST, header
        Authorization = <code>Bearer</code> + the key below, JSON body <code>kind</code> = task or event and <code>text</code> = Dictated Text.
        Then <i>Get Dictionary Value</i> &ldquo;say&rdquo; and <i>Speak Text</i>.
      </p>
      <CopyField label="Siri address" value={`${origin}/api/siri`} />
      <CopyField label="Siri key (private)" value={token} />

      <h3 className="text-sm font-semibold text-foreground mb-1 mt-4">Reminders sync: off</h3>
      <p className="text-xs text-muted-foreground mb-3">
        To-dos live in this app now. The iPhone Reminders Shortcut no longer changes anything here, so you can delete its
        automation in Shortcuts → Automation.
      </p>
      <button className={`${btnCls} text-neg hover:bg-neg/10`} onClick={onRegenerate}>Make new links and Siri key (old ones stop working)</button>
    </div>
  );
}
