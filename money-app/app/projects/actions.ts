"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { APP_REMINDER_LIST, isProjectColor, isRepeatRule, nextProjectColor, nextProjectSortOrder, isScope, isStatus, nextRepeatAfter, normalizeDueDate, normalizeDueTime, normalizeUrl, parsePriority, parseTags, type Priority, type ProjectScope, type ProjectStatus, type RepeatRule } from "@/lib/projects";
import { newToken, syncTokenFor } from "@/lib/projects-token";
import { normalizeFeedUrl } from "@/lib/calendar-feed-url";
import { createGoogleEvent, deleteGoogleEvent, disconnectGoogle, getGoogleEvent, googleConfigured, googleShownCalendars, googleWritableCalendars, MAX_ALERT_MINUTES, moveGoogleEvent, syncTasksWithGoogle, updateGoogleEvent, type GoogleEventDetail, type ShownCalendar, type WritableCalendar } from "@/lib/google-calendar";
import { todayLocalISO } from "@/lib/date-utils";

type Result = { ok: true } | { ok: false; message: string };

async function ctx() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  return { supabase, userId: user.id };
}

// After a successful change, quietly bring the Google "Money App" calendar up to date.
const done = (error: { message: string } | null, userId?: string): Result => {
  if (error) return { ok: false, message: error.message };
  revalidatePath("/projects", "layout");
  if (userId && googleConfigured()) after(() => syncTasksWithGoogle(userId).then(() => {}, () => {}));
  return { ok: true };
};

const clean = (s: unknown) => (typeof s === "string" ? s.trim() : "");

export async function createProject(input: {
  name: string; notes?: string; scope: ProjectScope; due_date?: string | null; due_time?: string | null;
}): Promise<Result> {
  const { supabase, userId } = await ctx();
  const name = clean(input.name);
  if (!name) return { ok: false, message: "Give the project a name." };
  // A colour no other card has yet. No colour column yet (projects_color.sql) = skip it.
  const colors = await supabase.from("projects").select("color").eq("user_id", userId);
  return done((await supabase.from("projects").insert({
    user_id: userId,
    name,
    notes: clean(input.notes) || null,
    scope: isScope(input.scope) ? input.scope : "personal",
    due_date: normalizeDueDate(input.due_date),
    due_time: normalizeDueDate(input.due_date) ? normalizeDueTime(input.due_time) : null,
    sort_order: await nextProjectSortOrder(supabase, userId),
    ...(colors.error ? {} : { color: nextProjectColor((colors.data ?? []).map((r) => r.color as string | null)) }),
  })).error, userId);
}

/** Save the order picked in Projects → Arrange: `ids` top to bottom. */
export async function reorderProjects(ids: string[]): Promise<Result> {
  const { supabase, userId } = await ctx();
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string")) return { ok: false, message: "Couldn't read the new order." };
  const results = await Promise.all(ids.map((id, i) =>
    supabase.from("projects").update({ sort_order: i + 1 }).eq("id", id).eq("user_id", userId)));
  // No Google sync: the order isn't on the calendar.
  return done(results.find((r) => r.error)?.error ?? null);
}

/** A card's colour, picked on Projects. Not on Google, so no calendar sync. */
export async function setProjectColor(id: string, color: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  if (!isProjectColor(color)) return { ok: false, message: "That colour isn't one of the choices." };
  const { error } = await supabase.from("projects").update({ color }).eq("id", id).eq("user_id", userId);
  // No colour column yet: say what's missing instead of a database error.
  if (error && /color/i.test(error.message)) return { ok: false, message: "Card colours need a one-time database update first." };
  return done(error);
}

export async function updateProject(id: string, patch: {
  name?: string; notes?: string | null; scope?: ProjectScope; status?: ProjectStatus; due_date?: string | null; due_time?: string | null;
}): Promise<Result> {
  const { supabase, userId } = await ctx();
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) {
    if (!clean(patch.name)) return { ok: false, message: "A project needs a name." };
    row.name = clean(patch.name);
  }
  if (patch.notes !== undefined) row.notes = clean(patch.notes) || null;
  if (patch.scope !== undefined && isScope(patch.scope)) row.scope = patch.scope;
  if (patch.status !== undefined && isStatus(patch.status)) row.status = patch.status;
  if (patch.due_date !== undefined) row.due_date = normalizeDueDate(patch.due_date);
  if (patch.due_time !== undefined) row.due_time = normalizeDueTime(patch.due_time);
  if (row.due_date === null) row.due_time = null; // no day, no time
  return done((await supabase.from("projects").update(row).eq("id", id).eq("user_id", userId)).error, userId);
}

export async function deleteProject(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  return done((await supabase.from("projects").delete().eq("id", id).eq("user_id", userId)).error, userId);
}

export async function createTask(input: {
  title: string; project_id?: string | null; due_date?: string | null; due_time?: string | null; scope?: ProjectScope; notes?: string;
  reminder_list?: string | null;
  /** Starred: the "alert me" mark — only starred to-dos pop up on the phone. */
  important?: boolean;
}): Promise<Result> {
  const { supabase, userId } = await ctx();
  const title = clean(input.title);
  if (!title) return { ok: false, message: "Type what needs doing." };
  return done((await supabase.from("project_tasks").insert({
    user_id: userId,
    project_id: input.project_id || null,
    title,
    notes: clean(input.notes) || null,
    // null = the default "Money App" list
    ...(listName(input.reminder_list) ? { reminder_list: listName(input.reminder_list) } : {}),
    scope: isScope(input.scope) ? input.scope : "personal",
    due_date: normalizeDueDate(input.due_date),
    due_time: normalizeDueDate(input.due_date) ? normalizeDueTime(input.due_time) : null,
    // the star's own clock against the Reminder's flag, as updateTask sets it
    ...(input.important === true ? { important: true, important_at: new Date().toISOString() } : {}),
  })).error, userId);
}

/** A list name as typed: trimmed, one line, at most 60 characters. */
const listName = (v: unknown) => clean(v).replace(/\s+/g, " ").slice(0, 60);
const LISTS_MISSING = "Lists need a one-time database update first (supabase/projects_task_lists.sql).";

/** A new, empty list under My Lists. */
export async function createList(name: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const n = listName(name);
  if (!n) return { ok: false, message: "Give the list a name." };
  const { error } = await supabase.from("task_lists").upsert({ user_id: userId, name: n }, { onConflict: "user_id,name", ignoreDuplicates: true });
  if (error) return { ok: false, message: /task_lists/.test(error.message) ? LISTS_MISSING : error.message };
  revalidatePath("/projects", "layout");
  return { ok: true };
}

/** Rename a list; every to-do in it (open or finished) moves with it. Naming it
 *  after a list that already exists merges the two. */
export async function renameList(from: string, to: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const old = listName(from);
  const n = listName(to);
  if (!n) return { ok: false, message: "Give the list a name." };
  if (old === APP_REMINDER_LIST) return { ok: false, message: `"${APP_REMINDER_LIST}" is where new to-dos land, so it keeps its name.` };
  if (n === old) return { ok: true };
  // updated_at moves so the next Reminders sync sends the new list to the phone.
  const { error } = await supabase.from("project_tasks").update({ reminder_list: n, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("reminder_list", old);
  if (error) return { ok: false, message: error.message };
  await supabase.from("task_lists").delete().eq("user_id", userId).eq("name", old);
  await supabase.from("task_lists").upsert({ user_id: userId, name: n }, { onConflict: "user_id,name", ignoreDuplicates: true });
  return done(null, userId);
}

/** Delete a list. Its to-dos aren't deleted: they move to "Money App". */
export async function deleteList(name: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const n = listName(name);
  if (n === APP_REMINDER_LIST) return { ok: false, message: `"${APP_REMINDER_LIST}" is where new to-dos land, so it can't be deleted.` };
  const { error } = await supabase.from("project_tasks").update({ reminder_list: APP_REMINDER_LIST, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("reminder_list", n);
  if (error) return { ok: false, message: error.message };
  await supabase.from("task_lists").delete().eq("user_id", userId).eq("name", n);
  return done(null, userId);
}

/** A save that touched a details column before projects_reminder_fields.sql was run. */
const DETAILS_MISSING = "Repeat, Early Reminder, Priority, Tags, URL and Location need a one-time database update first (supabase/projects_reminder_fields.sql).";
const detailsMissing = (m: string) => /repeat_rule|early_reminder_minutes|priority|tags|\burl\b|location|last_done_at/.test(m) && /column|schema cache/i.test(m);

export async function updateTask(id: string, patch: {
  title?: string; notes?: string | null; scope?: ProjectScope; due_date?: string | null; due_time?: string | null;
  done?: boolean; project_id?: string | null; important?: boolean; nudge_date?: string | null;
  repeat_rule?: RepeatRule | null; early_reminder_minutes?: number | null; priority?: Priority | null;
  tags?: string[] | string | null; url?: string | null; location?: string | null; reminder_list?: string | null;
}): Promise<Result> {
  const { supabase, userId } = await ctx();
  const now = new Date().toISOString();
  // Ticking a repeating to-do works like Reminders: it moves to its next date
  // and stays open. (Before the details columns exist this read fails and the
  // tick is an ordinary one.)
  if (patch.done === true) {
    const { data: cur } = await supabase.from("project_tasks").select("repeat_rule,due_date").eq("id", id).eq("user_id", userId).maybeSingle();
    const rule = (cur as { repeat_rule?: unknown } | null)?.repeat_rule;
    const due = (cur as { due_date?: string | null } | null)?.due_date;
    if (isRepeatRule(rule) && due) {
      return done((await supabase.from("project_tasks").update({
        due_date: nextRepeatAfter(due, rule, todayLocalISO()), done: false, done_at: null, last_done_at: now, nudge_date: null, updated_at: now,
      }).eq("id", id).eq("user_id", userId)).error, userId);
    }
  }
  // updated_at is the clock the Reminders sync uses to decide whose edit is newer.
  const row: Record<string, unknown> = { updated_at: now };
  if (patch.title !== undefined) {
    if (!clean(patch.title)) return { ok: false, message: "A to-do needs a title." };
    row.title = clean(patch.title);
  }
  if (patch.notes !== undefined) row.notes = clean(patch.notes) || null;
  if (patch.scope !== undefined && isScope(patch.scope)) row.scope = patch.scope;
  if (patch.due_date !== undefined) row.due_date = normalizeDueDate(patch.due_date);
  if (patch.due_time !== undefined) row.due_time = normalizeDueTime(patch.due_time);
  if (row.due_date === null) row.due_time = null; // no day, no time
  if (patch.project_id !== undefined) row.project_id = patch.project_id || null;
  // The app decides a to-do's list (the phone no longer moves it back).
  if (patch.reminder_list !== undefined) row.reminder_list = listName(patch.reminder_list) || APP_REMINDER_LIST;
  if (patch.important !== undefined) {
    row.important = !!patch.important;
    row.important_at = now; // the star's own clock against the Reminder's flag
  }
  if (patch.nudge_date !== undefined) row.nudge_date = normalizeDueDate(patch.nudge_date);
  if (patch.repeat_rule !== undefined) row.repeat_rule = isRepeatRule(patch.repeat_rule) ? patch.repeat_rule : null;
  if (patch.early_reminder_minutes !== undefined) {
    const m = patch.early_reminder_minutes;
    row.early_reminder_minutes = typeof m === "number" && Number.isFinite(m) && m >= 0 && m <= 60 * 24 * 60 ? Math.round(m) : null;
  }
  if (patch.priority !== undefined) row.priority = parsePriority(patch.priority) ?? null;
  if (patch.tags !== undefined) row.tags = parseTags(patch.tags);
  if (patch.url !== undefined) {
    row.url = normalizeUrl(patch.url);
    if (clean(patch.url) && !row.url) return { ok: false, message: "That doesn't look like a web link." };
  }
  if (patch.location !== undefined) row.location = clean(patch.location).slice(0, 200) || null;
  if (patch.done !== undefined) {
    row.done = patch.done;
    row.done_at = patch.done ? now : null;
  }
  const { error } = await supabase.from("project_tasks").update(row).eq("id", id).eq("user_id", userId);
  if (error && detailsMissing(error.message)) return { ok: false, message: DETAILS_MISSING };
  return done(error, userId);
}

export async function deleteTask(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  return done((await supabase.from("project_tasks").delete().eq("id", id).eq("user_id", userId)).error, userId);
}

/** Returns the sync token, making one the first time. */
export async function getOrCreateSyncToken(): Promise<string> {
  const { supabase, userId } = await ctx();
  return syncTokenFor(supabase, userId);
}

/** New token = every old Calendar link and Shortcut stops working. */
export async function regenerateSyncToken(): Promise<{ ok: true; token: string } | { ok: false; message: string }> {
  const { supabase, userId } = await ctx();
  const token = newToken();
  const { error } = await supabase.from("project_sync_tokens").upsert({ user_id: userId, token, created_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/projects", "layout");
  return { ok: true, token };
}

export async function addCalendarFeed(input: { name: string; url: string; color: string }): Promise<Result> {
  const { supabase, userId } = await ctx();
  const url = normalizeFeedUrl(input.url);
  if (!url) return { ok: false, message: "Paste the calendar's private iCal link (it starts with https:// or webcal://)." };
  const name = clean(input.name).slice(0, 60) || "Calendar";
  const color = /^#[0-9a-f]{6}$/i.test(input.color) ? input.color : "#3b82f6";
  const { error } = await supabase.from("calendar_feeds").insert({ user_id: userId, name, url, color });
  if (error) {
    return { ok: false, message: /calendar_feeds/.test(error.message) ? "The calendar list isn't set up in the database yet." : error.message };
  }
  revalidatePath("/projects", "layout");
  return { ok: true };
}

export async function removeCalendarFeed(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  return done((await supabase.from("calendar_feeds").delete().eq("id", id).eq("user_id", userId)).error);
}

export async function moveGoogleEventAction(calendarId: string, eventId: string, fromDate: string, toDate: string): Promise<Result> {
  const { userId } = await ctx();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return { ok: false, message: "Bad date." };
  try {
    await moveGoogleEvent(userId, calendarId, eventId, fromDate, toDate);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Google wouldn't move it: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

export async function getGoogleEventAction(calendarId: string, eventId: string): Promise<{ ok: true; event: GoogleEventDetail } | { ok: false; message: string }> {
  const { userId } = await ctx();
  try {
    return { ok: true, event: await getGoogleEvent(userId, calendarId, eventId) };
  } catch (e) {
    return { ok: false, message: `Couldn't open it from Google: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

/** What's wrong with an event form, or null when it's fine. */
function eventProblem(v: GoogleEventDetail): string | null {
  const timeOk = (t: string) => /^\d{2}:\d{2}$/.test(t);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) return "Pick a date.";
  if (!v.title.trim()) return "Give it a title.";
  if (!v.allDay && (!timeOk(v.startTime) || !timeOk(v.endTime))) return "Pick a start and end time.";
  if (v.alert != null && (!Number.isInteger(v.alert) || v.alert < 0 || v.alert > MAX_ALERT_MINUTES)) return "Pick an alert from the list.";
  if (v.guests !== undefined) {
    if (!Array.isArray(v.guests) || v.guests.length > 50) return "That's too many guests.";
    const bad = v.guests.find((e) => typeof e !== "string" || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e.trim()));
    if (bad !== undefined) return `"${bad}" isn't an email address.`;
  }
  return null;
}

export async function listShownGoogleCalendarsAction(): Promise<{ ok: true; calendars: ShownCalendar[] } | { ok: false; message: string }> {
  const { userId } = await ctx();
  try {
    return { ok: true, calendars: await googleShownCalendars(userId) };
  } catch (e) {
    return { ok: false, message: `Couldn't load your Google calendars: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

export async function listGoogleCalendarsAction(): Promise<{ ok: true; calendars: WritableCalendar[] } | { ok: false; message: string }> {
  const { userId } = await ctx();
  try {
    return { ok: true, calendars: await googleWritableCalendars(userId) };
  } catch (e) {
    return { ok: false, message: `Couldn't load your Google calendars: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

export async function createGoogleEventAction(calendarId: string, v: GoogleEventDetail): Promise<Result> {
  const { userId } = await ctx();
  const bad = eventProblem(v);
  if (bad) return { ok: false, message: bad };
  if (!calendarId) return { ok: false, message: "Pick a calendar." };
  try {
    await createGoogleEvent(userId, calendarId, { ...v, title: v.title.trim() });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Google wouldn't add it: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

export async function updateGoogleEventAction(calendarId: string, eventId: string, v: GoogleEventDetail): Promise<Result> {
  const { userId } = await ctx();
  const bad = eventProblem(v);
  if (bad) return { ok: false, message: bad };
  try {
    await updateGoogleEvent(userId, calendarId, eventId, { ...v, title: v.title.trim() });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Google wouldn't save it: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

export async function deleteGoogleEventAction(calendarId: string, eventId: string): Promise<Result> {
  const { userId } = await ctx();
  try {
    await deleteGoogleEvent(userId, calendarId, eventId);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `Google wouldn't delete it: ${e instanceof Error ? e.message : "unknown error"}` };
  }
}

export async function disconnectGoogleAction(): Promise<Result> {
  const { userId } = await ctx();
  await disconnectGoogle(userId);
  revalidatePath("/projects", "layout");
  return { ok: true };
}
