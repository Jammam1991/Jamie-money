// Two-way reconcile between the app's tasks and Apple Reminders (every list),
// run by an iPhone Shortcut. Pure on purpose: no database, no
// clock — the route feeds it rows and applies what it returns.
//
// Rules (agreed with Chris):
//   • Newest edit wins. A Reminder edited AFTER the task's last change pushes
//     its title / due date / done-state into the app; otherwise the app wins and
//     the Shortcut is told to update the Reminder.
//   • But a Reminder that still says exactly what it said last run hasn't been
//     changed on the phone, whatever its clock says — the app wins. (Applying
//     an update moves the Reminder's clock even when a step of it doesn't take,
//     and the stale Reminder then looked "newer" and undid the app's change.)
//   • A Reminder seen for the first time never overrules the app's due date:
//     it's usually one the Shortcut just made, and the date may not have
//     taken on the phone. (Its title and done-state still follow the rule above.)
//   • A Reminder deleted on the phone does NOT delete the task.
//   • A task deleted in the app is reported as an orphan so the Shortcut can
//     complete its leftover Reminder.
//   • A Reminder with no tag (typed by hand) is matched to a task by list +
//     title, then by title alone (so moving it to another list on the phone
//     doesn't make a copy), or becomes a new task — never a duplicate on the
//     next run. "Title" includes the name the phone last sent (reminder_title),
//     so renaming the to-do in the app doesn't cut it loose from its Reminder.
//   • The star (important) follows the Reminder's flag: newest of the flag's
//     Reminder edit and the star's last change in the app wins; a star never
//     touched in the app takes the phone's flag.
//   • The app owns which list a to-do is in (Chris, 2026-11-07). The phone's
//     list is only taken while the to-do has none yet (a new Reminder, or one
//     made in the app before it first synced). A to-do moved, or a list
//     renamed, in the app goes out in `update` with its `list`, so a Shortcut
//     that reads it can move the Reminder. Tasks made in the app go to the
//     "Money App" list unless they were made inside another list.
//   • Priority, tags and URL are set in the app and sent to the phone. The
//     phone's value only fills one the app doesn't have yet (or comes in with a
//     brand-new Reminder) — a Shortcut that can't write them back must never
//     wipe what was typed here.
import { listOf, normalizeDueDate, normTitle, parseLooseDate, reminderTag, taskIdFromNotes, type Priority } from "./projects";

/** The Pacific "HH:MM" in a Reminder's due text, or null when it has no time
 *  (or midnight, which is how a date-only Reminder comes through). */
export function reminderTime(v: unknown): string | null {
  if (typeof v !== "string" || !/\d:\d{2}/.test(v)) return null;
  const ms = parseLooseDate(v);
  if (ms === null) return null;
  const t = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
  return t === "00:00" || t === "24:00" ? null : t;
}

export type SyncTask = {
  id: string;
  title: string;
  notes: string | null;
  due_date: string | null;
  due_time?: string | null;
  done: boolean;
  updated_at: string;
  reminder_list?: string | null;
  /** The Reminder's name as the phone last sent it. */
  reminder_title?: string | null;
  /** The Reminder's due day, time and done-state as the phone last sent them. */
  reminder_seen?: ReminderSeen | null;
  important?: boolean;
  important_at?: string | null;
  priority?: Priority | null;
  tags?: string[] | null;
  url?: string | null;
};

export type SyncReminder = {
  title: string;
  notes?: string | null;
  due?: string | null;
  done?: boolean;
  modified?: string | null;
  /** The Reminders list it sits in. Null when an older Shortcut doesn't send it. */
  list?: string | null;
  /** Flagged on the phone. Null when the Shortcut doesn't send it. */
  flagged?: boolean | null;
  /** 1-based place in the list the phone sent. */
  index?: number;
  /** Undefined = the Shortcut doesn't send it; null = sent but empty. */
  priority?: Priority | null;
  tags?: string[] | null;
  url?: string | null;
};

export type TaskPatch = { id: string; title: string; due_date: string | null; due_time: string | null; done: boolean };
export type NewTask = {
  title: string; notes: string | null; list: string | null; due_date: string | null; due_time: string | null; done: boolean; important: boolean;
  priority: Priority | null; tags: string[] | null; url: string | null;
};
/** Details the phone has and the app doesn't: filled in, updated_at left alone. */
export type DetailFill = { id: string; priority?: Priority; tags?: string[]; url?: string };
/** A task whose Reminder sits in a different list now. Applied without touching
 *  updated_at, so it never decides "newest edit wins". */
export type ListMove = { id: string; list: string };
/** The phone's flag wins: set the star. Also applied without touching updated_at. */
export type FlagChange = { id: string; important: boolean };
/** What the phone said besides the name, kept to tell a real phone edit from a stale Reminder. */
export type ReminderSeen = { due: string | null; time: string | null; done: boolean };
/** The Reminder as the phone sent it this run. Applied without touching updated_at. */
export type ReminderName = { id: string; reminder_title: string; reminder_seen: ReminderSeen };

export type SyncOutItem = {
  id: string;
  tag: string; // goes in the Reminder's notes
  title: string;
  due: string | null;
  done: boolean;
  notes: string | null;
  flagged: boolean;
  /** "low" | "medium" | "high", or null for none. */
  priority: Priority | null;
  tags: string[];
  url: string | null;
  /** The Reminders list it belongs in (the app decides). */
  list: string;
  /** The Reminder's current title, so the Shortcut can find an untagged one. */
  reminder_title?: string;
  /** The Reminder's 1-based place in the list the phone sent: "Get Item at Index". */
  index?: number;
};

export type SyncResult = {
  /** Apply to the database. */
  patches: TaskPatch[];
  inserts: NewTask[];
  lists: ListMove[];
  flags: FlagChange[];
  details: DetailFill[];
  names: ReminderName[];
  /** Tell the Shortcut. */
  create: SyncOutItem[]; // open tasks with no Reminder yet
  update: SyncOutItem[]; // Reminder exists but the app's version is newer
  orphans: string[]; // tags of Reminders whose task no longer exists
  orphanIndexes: number[]; // and their places in the phone's list
};

const toMs = (v: string | null | undefined) => parseLooseDate(v) ?? 0;

function out(t: SyncTask): SyncOutItem {
  // A timed to-do goes out as a phone-local timestamp so the Reminder alerts then.
  const due = t.due_date && t.due_time ? `${t.due_date}T${t.due_time}:00` : t.due_date;
  return {
    id: t.id, tag: reminderTag(t.id), title: t.title, due, done: t.done, notes: t.notes, flagged: !!t.important,
    priority: t.priority ?? null, tags: t.tags ?? [], url: t.url ?? null, list: listOf(t),
  };
}

export function reconcile(tasks: SyncTask[], reminders: SyncReminder[]): SyncResult {
  const byId = new Map(tasks.map((t) => [t.id.toLowerCase(), t]));
  const claimed = new Set<string>();
  const res: SyncResult = { patches: [], inserts: [], lists: [], flags: [], details: [], names: [], create: [], update: [], orphans: [], orphanIndexes: [] };

  // Untagged Reminders match by title against tasks, oldest-claim-first — the
  // app's title or the name the phone last sent, so a rename here keeps the link.
  const byTitle = new Map<string, SyncTask[]>();
  for (const t of tasks) {
    for (const k of new Set([t.title, t.reminder_title].filter((x): x is string => !!x).map(normTitle))) {
      byTitle.set(k, [...(byTitle.get(k) ?? []), t]);
    }
  }
  const listKey = (l: string | null | undefined) => (l ?? "").trim().toLowerCase();

  // Pass 1 settles tagged Reminders and exact list + title matches, so the
  // title-only fallback in pass 2 can't steal a task from its own Reminder.
  // A repeating Reminder leaves finished copies under the same name, so open
  // Reminders go first and pair with open tasks before a finished copy can.
  type Item = { r: SyncReminder; title: string; tagId: string | null };
  const items: Item[] = reminders
    .map((r) => ({ r, title: (r.title ?? "").trim(), tagId: taskIdFromNotes(r.notes) }))
    .filter((i) => i.title)
    .sort((a, b) => Number(!!a.r.done) - Number(!!b.r.done));
  // Two Reminders can share a name ("Hector debt" on the 8th and the 23rd):
  // pair each with the task on its own due date, or they swap every run.
  const pick = (i: Item, ok: (t: SyncTask) => boolean) => {
    const c = (byTitle.get(normTitle(i.title)) ?? []).filter((t) => !claimed.has(t.id) && ok(t));
    const due = normalizeDueDate(i.r.due);
    const sameState = (t: SyncTask) => t.done === !!i.r.done;
    return c.find((t) => sameState(t) && t.due_date === due) ?? c.find(sameState) ?? c[0];
  };
  const matched = new Map<Item, SyncTask>();
  const pending: Item[] = [];
  for (const i of items) {
    if (i.tagId) {
      const task = byId.get(i.tagId);
      if (!task || claimed.has(task.id)) {
        if (!task && !i.r.done) {
          res.orphans.push(reminderTag(i.tagId));
          if (i.r.index) res.orphanIndexes.push(i.r.index);
        }
        continue;
      }
      claimed.add(task.id);
      matched.set(i, task);
      continue;
    }
    const want = listKey(i.r.list);
    const task = want ? pick(i, (t) => listKey(t.reminder_list) === want) : undefined;
    if (task) {
      claimed.add(task.id);
      matched.set(i, task);
    } else pending.push(i);
  }
  for (const i of pending) {
    const task = pick(i, () => true);
    if (task) {
      claimed.add(task.id);
      matched.set(i, task);
    } else if (!i.r.done) {
      // Brand-new Reminder typed on the phone. A finished one is history,
      // not a to-do — don't import it.
      const rDue = normalizeDueDate(i.r.due);
      res.inserts.push({
        title: i.title,
        notes: i.r.notes?.trim() || null,
        list: i.r.list?.trim() || null,
        due_date: rDue,
        due_time: rDue ? reminderTime(i.r.due) : null,
        done: false,
        important: i.r.flagged === true,
        priority: i.r.priority ?? null,
        tags: i.r.tags?.length ? i.r.tags : null,
        url: i.r.url ?? null,
      });
    }
  }

  for (const [{ r, title }, task] of matched) {
    const rDone = !!r.done;
    const rDueParsed = normalizeDueDate(r.due);
    const rTime = rDueParsed ? reminderTime(r.due) : null;
    const hasDueText = typeof r.due === "string" && r.due.trim() !== "";
    const rList = r.list?.trim();
    // The phone's list only fills one the app doesn't have yet.
    if (rList && !task.reminder_list?.trim()) res.lists.push({ id: task.id, list: rList });
    const listDiffers = !!rList && !!task.reminder_list?.trim() && rList !== task.reminder_list.trim();

    // Details the app is missing and the phone has: fill them in.
    const fill: DetailFill = { id: task.id };
    if (r.priority && !task.priority) fill.priority = r.priority;
    if (r.tags?.length && !task.tags?.length) fill.tags = r.tags;
    if (r.url && !task.url) fill.url = r.url;
    if (fill.priority || fill.tags || fill.url) res.details.push(fill);

    // The star: a phone flag that differs wins unless the app starred/unstarred more recently.
    let starNewerInApp = false;
    if (typeof r.flagged === "boolean" && r.flagged !== !!task.important) {
      if (!task.important_at || toMs(r.modified) > toMs(task.important_at)) res.flags.push({ id: task.id, important: r.flagged });
      else starNewerInApp = true;
    }

    // A date we can't read must never wipe the real one: treat it as unchanged.
    const rDue = rDueParsed ?? (hasDueText ? task.due_date : null);

    // Same rule for the time: unreadable due text leaves the task's time alone.
    const rDueTime = rDueParsed ? rTime : hasDueText ? (task.due_time ?? null) : null;

    // Remember what the phone said, and whether it said the same last run.
    const seen: ReminderSeen = { due: rDue, time: rDue ? rDueTime : null, done: rDone };
    const prev = task.reminder_seen;
    const phoneUnchanged = !!prev && task.reminder_title === title && prev.due === seen.due && prev.time === seen.time && prev.done === seen.done;
    if (title !== (task.reminder_title ?? null) || !prev || prev.due !== seen.due || prev.time !== seen.time || prev.done !== seen.done) {
      res.names.push({ id: task.id, reminder_title: title, reminder_seen: seen });
    }

    const same = task.title === title && task.due_date === rDue && (task.due_time ?? null) === rDueTime && task.done === rDone;
    if (same) {
      if (starNewerInApp || listDiffers) res.update.push({ ...out(task), reminder_title: title, index: r.index });
      continue;
    }

    const phoneNewer = !phoneUnchanged && toMs(r.modified) > toMs(task.updated_at);
    // First time this Reminder is seen (reminder_seen still null; undefined
    // means the column isn't there yet). It's almost always one the Shortcut
    // just made from `create`: its clock reads "just now", so it always looks
    // newer, but the date often doesn't take when the phone makes it. Letting
    // it win wiped the day off to-dos made here (money to-dos, ones added in
    // Today), so they dropped out of Today on the next reload. Its date can't
    // overrule the app's; a rename or tick done on the phone still comes in.
    if (phoneNewer && task.reminder_seen === null) {
      const appTime = task.due_date ? (task.due_time ?? null) : null;
      if (task.title !== title || task.done !== rDone) {
        res.patches.push({ id: task.id, title, due_date: task.due_date, due_time: appTime, done: rDone });
      }
      if (task.due_date !== rDue || appTime !== (rDue ? rDueTime : null)) {
        res.update.push({ ...out({ ...task, title, done: rDone }), reminder_title: title, index: r.index });
      }
    } else if (phoneNewer) {
      res.patches.push({ id: task.id, title, due_date: rDue, due_time: rDue ? rDueTime : null, done: rDone });
    } else {
      res.update.push({ ...out(task), reminder_title: title, index: r.index });
    }
  }

  // Open tasks the phone has never seen. (Done ones don't need a Reminder.)
  for (const t of tasks) {
    if (!claimed.has(t.id) && !t.done) res.create.push(out(t));
  }
  return res;
}
