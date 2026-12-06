import type { SupabaseClient } from "@supabase/supabase-js";
import { pastDueTasks, type OverdueTask } from "@/lib/task-push";

// Where the iPhone app icon's red number comes from, for the bell and the
// Notifications page. That number is overdue STARRED to-dos (lib/task-push.ts) — not
// bell alerts — so without this the icon could say 20 while the bell shows
// one and the Today card (Personal only) shows ten. Built from the very same
// rule as the badge, so the groups always add up to the icon's number.
//
// Under it, a second line: every past-due to-do, starred or not, so the quiet
// late ones can be cleared from each side's Overdue list while the starred
// alert stays (Chris, 12/02/2026).

export type AppBadgeGroup = {
  key: "personal" | "business" | "both";
  label: string;
  count: number;
  /** The oldest few, so it's clear which to-dos these are. */
  titles: string[];
  /** That side's Tasks page, opened on its Starred list. */
  href: string;
};
export type PastDueGroup = {
  key: "personal" | "business" | "both";
  label: string;
  count: number;
  /** That side's Tasks page, opened on its Overdue list. */
  href: string;
};
export type AppBadgeSummary = {
  /** Starred past-due to-dos: the icon's red number. */
  total: number;
  groups: AppBadgeGroup[];
  /** Every past-due to-do, starred ones included (what the Overdue lists hold). */
  pastDue: { total: number; groups: PastDueGroup[] };
};

export const EMPTY_APP_BADGE: AppBadgeSummary = { total: 0, groups: [], pastDue: { total: 0, groups: [] } };

/** Anything to show: a starred late to-do, or any late one at all. */
export function hasAppBadgeInfo(s: AppBadgeSummary | null | undefined): s is AppBadgeSummary {
  return !!s && (s.total > 0 || (s.pastDue?.total ?? 0) > 0);
}

const GROUPS: { key: AppBadgeGroup["key"]; label: string; side: string }[] = [
  { key: "personal", label: "Personal", side: "personal" },
  { key: "business", label: "Business", side: "business" },
  // Personal's Tasks page shows the shared ones too.
  { key: "both", label: "Personal + Business", side: "personal" },
];

const TITLES_SHOWN = 3;

const inGroup = (key: AppBadgeGroup["key"], t: OverdueTask) =>
  key === "personal" ? t.scope !== "business" && t.scope !== "both" : t.scope === key;

/** `tasks` = every past-due to-do; the starred ones make the icon's number. */
export function summarizeAppBadge(tasks: OverdueTask[]): AppBadgeSummary {
  const oldestFirst = [...tasks].sort((a, b) =>
    a.due_date.localeCompare(b.due_date) || (a.due_time ?? "99").localeCompare(b.due_time ?? "99") || a.title.localeCompare(b.title),
  );
  const starred = oldestFirst.filter((t) => !!t.important);
  const groups = GROUPS.flatMap(({ key, label, side }) => {
    const mine = starred.filter((t) => inGroup(key, t));
    if (mine.length === 0) return [];
    // Only starred to-dos count, so open the Starred list: it holds every one
    // of them (late today or earlier) and none of the quiet unstarred ones.
    return [{
      key,
      label,
      count: mine.length,
      titles: mine.slice(0, TITLES_SHOWN).map((t) => t.title),
      href: `/projects/tasks?side=${side}&list=starred`,
    }];
  });
  const pastDueGroups = GROUPS.flatMap(({ key, label, side }) => {
    const count = oldestFirst.filter((t) => inGroup(key, t)).length;
    return count === 0 ? [] : [{ key, label, count, href: `/projects/tasks?side=${side}&list=overdue` }];
  });
  return { total: starred.length, groups, pastDue: { total: oldestFirst.length, groups: pastDueGroups } };
}

export async function loadAppBadgeSummary(supabase: SupabaseClient, userId: string, todayIso: string): Promise<AppBadgeSummary> {
  return summarizeAppBadge(await pastDueTasks(supabase, userId, todayIso));
}
