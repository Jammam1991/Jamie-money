import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { userIdForToken } from "@/lib/projects-token";
import { reconcile, type SyncReminder, type SyncTask } from "@/lib/projects-sync";
import { normalizeUrl, parsePriority, parseTags, scopeForName } from "@/lib/projects";

export const dynamic = "force-dynamic";

/** Shortcuts sends a yes/no as true, "Yes", "No" or "true". Anything else = not sent. */
function yesNo(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  return s === "yes" || s === "true" || s === "1" ? true : s === "no" || s === "false" || s === "0" ? false : null;
}

/** The Reminders sync is off: the Shortcut's runs are answered with "nothing to do". */
const REMINDERS_SYNC_OFF = true;

// Every list, open ones plus a month of finished ones, fits well under this.
const MAX_REMINDERS = 5000;


// POST /api/projects/sync   Authorization: Bearer <token>
// Body: { reminders: [{ title, notes, due, done, modified, list, flagged?,
// priority?, tags?, url? }] } — every
// open Reminder in every list, plus recently finished ones.
// Reply: { create, update, orphans, orphan_indexes } — what the Shortcut should
// do on the phone. update items and orphan_indexes carry `index`: the Reminder's
// 1-based place in the list the phone sent.
// See lib/projects-sync.ts for the rules.
export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const userId = await userIdForToken(/^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim());
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Turned off (Chris, 2026-11-07: "I'll just use my app"). The phone's
  // Reminders no longer change anything here, and the Shortcut is told there's
  // nothing to do, so it finishes quietly instead of showing an error. The
  // token stays valid because the Calendar link uses it too.
  if (REMINDERS_SYNC_OFF) {
    return NextResponse.json({ create: [], update: [], orphans: [], orphan_indexes: [], saved_from_reminders: 0, off: true });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON: { reminders: [...] }" }, { status: 400 });
  }
  // Shortcuts is loose about shapes: the list can arrive as a plain array, as an
  // array holding the list (nested), or as JSON text. Accept all three.
  let raw: unknown = (body as { reminders?: unknown })?.reminders;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch {
      // A list of Dictionaries dropped into a Text field arrives as one JSON
      // object per line. A newline inside a value is escaped, so a real
      // newline between "}" and "{" only ever separates two reminders.
      try { raw = JSON.parse(`[${(raw as string).trim().replace(/}\s*\n\s*{/g, "},{")}]`); } catch { /* falls through to the 400 below */ }
    }
  }
  // A list of exactly one item arrives as that bare item, not a one-item list.
  if (raw && typeof raw === "object" && !Array.isArray(raw)) raw = [raw];
  if (Array.isArray(raw)) raw = raw.flat(2);
  if (!Array.isArray(raw) || raw.length > MAX_REMINDERS) {
    // Say what actually arrived — the Shortcut is built by hand on a phone and
    // "must be a list" alone doesn't say whether it sent text, an object or nothing.
    let sample = "";
    try { sample = (typeof raw === "string" ? raw : JSON.stringify(raw) ?? "").slice(0, 300); } catch { /* ignore */ }
    return NextResponse.json(
      { error: `reminders must be a list of up to ${MAX_REMINDERS}`, got: typeof raw, sample },
      { status: 400 },
    );
  }
  // index = 1-based place in what the phone sent, so the Shortcut can pick that
  // exact Reminder back out of its list (names can repeat).
  const reminders: SyncReminder[] = (raw as unknown[])
    .map((r, n) => [r, n + 1] as const)
    .filter((p): p is readonly [Record<string, unknown>, number] => !!p[0] && typeof p[0] === "object")
    .map(([r, index]) => ({
      index,
      title: typeof r.title === "string" ? r.title : "",
      notes: typeof r.notes === "string" ? r.notes : null,
      due: typeof r.due === "string" ? r.due : null,
      done: r.done === true || r.done === "true" || r.done === "Yes" || r.done === "yes",
      modified: typeof r.modified === "string" ? r.modified : null,
      list: typeof r.list === "string" ? r.list : null,
      flagged: yesNo(r.flagged),
      // left undefined when the Shortcut doesn't send them
      ...("priority" in r ? { priority: parsePriority(r.priority) ?? null } : {}),
      ...("tags" in r ? { tags: parseTags(r.tags) } : {}),
      ...("url" in r ? { url: normalizeUrl(r.url) } : {}),
    }));

  const db = createServiceClient();
  const BASE = "id,title,notes,due_date,due_time,done,updated_at,reminder_list,important,important_at";
  // priority/tags/url need projects_reminder_fields.sql and reminder_title +
  // reminder_seen need projects_reminder_title.sql; sync without whichever is missing.
  let detailsReady = true;
  let namesReady = true;
  // Every page: one read stops at 1,000 rows, and a to-do past that would look
  // missing to the matching below (so the phone's copy could be added again).
  const read = (cols: string) => fetchAllRows<Record<string, unknown>>((from, to) =>
    // The columns are picked at run time, so the row type is given here.
    db.from("project_tasks").select(cols).eq("user_id", userId).order("id").range(from, to) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null }>);
  let { data: rows, error } = await read(`${BASE},priority,tags,url,reminder_title,reminder_seen`);
  if (error) {
    namesReady = false;
    ({ data: rows, error } = await read(`${BASE},priority,tags,url`));
  }
  if (error) {
    detailsReady = false;
    ({ data: rows, error } = await read(BASE));
  }
  if (error) return NextResponse.json({ error: "Could not read tasks" }, { status: 500 });

  const result = reconcile((rows ?? []) as unknown as SyncTask[], reminders);
  const nowIso = new Date().toISOString();

  for (const p of result.patches) {
    const { error: e } = await db
      .from("project_tasks")
      .update({
        title: p.title,
        due_date: p.due_date,
        due_time: p.due_time,
        done: p.done,
        done_at: p.done ? nowIso : null,
        updated_at: nowIso,
      })
      .eq("id", p.id)
      .eq("user_id", userId);
    if (e) return NextResponse.json({ error: "Could not save a change from Reminders" }, { status: 500 });
  }
  // The phone moved it to another list. Not an edit: updated_at stays put.
  for (const m of result.lists) {
    const { error: e } = await db.from("project_tasks").update({ reminder_list: m.list }).eq("id", m.id).eq("user_id", userId);
    if (e) return NextResponse.json({ error: "Could not save a Reminders list change" }, { status: 500 });
  }
  // The phone's flag won: set the star, leave updated_at and important_at alone.
  for (const f of result.flags) {
    const { error: e } = await db.from("project_tasks").update({ important: f.important }).eq("id", f.id).eq("user_id", userId);
    if (e) return NextResponse.json({ error: "Could not save a flag from Reminders" }, { status: 500 });
  }
  // The Reminder as the phone has it, so a rename here stays linked and a
  // Reminder the phone didn't change can't undo an edit made here. Not an edit.
  if (namesReady) {
    for (const n of result.names) {
      const { id, ...fill } = n;
      const { error: e } = await db.from("project_tasks").update(fill).eq("id", id).eq("user_id", userId);
      if (e) return NextResponse.json({ error: "Could not save a Reminder name" }, { status: 500 });
    }
  }
  if (detailsReady) {
    for (const d of result.details) {
      const { id, ...fill } = d;
      const { error: e } = await db.from("project_tasks").update(fill).eq("id", id).eq("user_id", userId);
      if (e) return NextResponse.json({ error: "Could not save details from Reminders" }, { status: 500 });
    }
  }
  if (result.inserts.length) {
    const { error: e } = await db.from("project_tasks").insert(
      result.inserts.map((t) => ({
        user_id: userId,
        title: t.title,
        notes: t.notes,
        reminder_list: t.list,
        ...(namesReady ? { reminder_title: t.title, reminder_seen: { due: t.due_date, time: t.due_time, done: false } } : {}),
        scope: scopeForName(t.list),
        important: t.important,
        due_date: t.due_date,
        due_time: t.due_time,
        done: false,
        ...(detailsReady ? { priority: t.priority, tags: t.tags, url: t.url } : {}),
      })),
    );
    if (e) return NextResponse.json({ error: "Could not add new Reminders as tasks" }, { status: 500 });
  }

  // Tasks just imported from the phone have no Reminder tag yet — but they DO
  // have a matching Reminder (untagged, matched by title next run), so they must
  // not be sent back in `create`. reconcile() never lists them there.
  return NextResponse.json({
    create: result.create,
    update: result.update,
    orphans: result.orphans,
    orphan_indexes: result.orphanIndexes,
    saved_from_reminders: result.patches.length + result.inserts.length + result.lists.length + result.flags.length + (detailsReady ? result.details.length : 0),
  });
}
