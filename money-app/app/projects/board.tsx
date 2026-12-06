import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ReadingCard } from "@/components/today/ReadingCard";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { todayLocalISO } from "@/lib/date-utils";
import { TASK_COLUMNS, TASK_COLUMNS_BASE, type ProjectRow, type TaskRow } from "@/lib/projects";

// ?side= from the top bar's Tasks menu or the page switcher — the board opens on that side.
// No ?side= means Chris's own side; "Everyone" is ?side=all.
const BOARD_SIDES = ["all", "personal", "jamie", "business"] as const;
type BoardSide = (typeof BOARD_SIDES)[number];
const isBoardSide = (v: unknown): v is BoardSide => BOARD_SIDES.includes(v as BoardSide);
import type { CalendarFeed } from "./ProjectsCalendar";
import { getOrCreateSyncToken } from "./actions";
import { getAccount, googleConfigured } from "@/lib/google-calendar";
import { ProjectsClient, type BoardView } from "./ProjectsClient";

const NOTICES: Record<string, string> = {
  connected: "Connected to Google. Your events will appear here.",
  denied: "Google sign-in was cancelled. Nothing was connected.",
  "not-configured": "Google isn't set up in the app yet.",
};

export type BoardSearchParams = Promise<{ google?: string; why?: string; side?: string; new?: string; list?: string; open?: string; from?: string }>;

// Calendar, Tasks and Projects are three pages over the same data, so each
// route is just this with its own `view`.
export async function BoardPage({ view, searchParams }: { view: BoardView; searchParams: BoardSearchParams }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // The Reminders details (repeat, priority, tags...) need projects_reminder_fields.sql;
  // until it's run, read the to-dos without them rather than show nothing.
  // Every page: finished to-dos stay in the table, so the total only grows, and
  // one read stops at 1,000 rows — past that, the newest to-dos just didn't show.
  const readTasks = async () => {
    const page = (cols: string) => fetchAllRows<TaskRow>((from, to) =>
      supabase.from("project_tasks").select(cols).eq("user_id", user.id).order("sort_order").order("created_at").order("id").range(from, to) as unknown as PromiseLike<{ data: TaskRow[] | null; error: { message: string } | null }>);
    const full = await page(TASK_COLUMNS);
    if (!full.error) return { data: full.data ?? [], detailsReady: true };
    const base = await page(TASK_COLUMNS_BASE);
    return { data: base.data ?? [], detailsReady: false };
  };
  // Card colours need projects_color.sql; until it's run, read the projects
  // without it (each card then gets a colour from its id).
  const readProjects = async () => {
    const cols = "id,name,notes,scope,status,due_date,due_time,sort_order";
    const full = await supabase.from("projects").select(`${cols},color`).eq("user_id", user.id).order("sort_order").order("created_at");
    if (!full.error) return { data: full.data as ProjectRow[] };
    const base = await supabase.from("projects").select(cols).eq("user_id", user.id).order("sort_order").order("created_at");
    return { data: (base.data ?? []) as ProjectRow[] };
  };
  const [{ data: projects }, { data: tasks, detailsReady }, { data: feeds }, googleAcc, token, { data: lists }] = await Promise.all([
    readProjects(),
    readTasks(),
    supabase.from("calendar_feeds").select("id,name,color").eq("user_id", user.id).order("created_at"),
    getAccount(user.id).catch(() => null),
    getOrCreateSyncToken(),
    // Lists made in the app (empty ones too). Missing table = none yet.
    supabase.from("task_lists").select("name").eq("user_id", user.id).order("name").then((r) => r, () => ({ data: null })),
  ]);

  return (
    <ProjectsClient
      projects={(projects ?? []) as ProjectRow[]}
      tasks={tasks}
      savedLists={((lists ?? []) as { name: string }[]).map((l) => l.name)}
      detailsReady={detailsReady}
      feeds={(feeds ?? []) as CalendarFeed[]}
      google={{ configured: googleConfigured(), email: googleAcc ? googleAcc.email ?? "your Google account" : null }}
      notice={sp.google === "error" ? `Google connection failed: ${sp.why ?? "unknown error"}` : NOTICES[sp.google ?? ""] ?? null}
      today={todayLocalISO()}
      token={token}
      initialFilter={isBoardSide(sp.side) ? sp.side : "personal"}
      view={view}
      // ?new=1 (the app icon's "New Task") opens quick add; ?list=today opens that list
      startNew={sp.new === "1"}
      // ?new=event (the top bar's + → New event) opens a new calendar event
      startEvent={view === "calendar" && sp.new === "event"}
      // (or any list, e.g. "list:Errands" — back from a to-do's email; ProjectsClient checks it)
      initialList={sp.list ?? null}
      // ?open=<to-do id> (or gym:<id>) opens that task's details (Today tab: tap a task)
      initialOpen={sp.open ?? null}
      // ?from=today (a Today panel's project or to-do): the list's back button returns there
      fromToday={sp.from === "today"}
      // Projects board: bookmarks, follow-ups and highlights in every Estate / Contracts document.
      reading={view === "projects" ? <Suspense fallback={null}><ReadingCard page="global" /></Suspense> : null}
    />
  );
}
