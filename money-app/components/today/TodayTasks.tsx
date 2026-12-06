"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createTask, deleteTask, updateTask } from "@/app/projects/actions";
import { QuickAddSheet } from "@/app/projects/QuickAddSheet";
import { SwipeActionsRow } from "@/components/SwipeActionsRow";
import { TaskStarButton } from "@/components/TaskStarButton";
import { dueLabel, type ProjectScope } from "@/lib/projects";
import { useUndo } from "@/lib/undo-context";
import type { TodayTask } from "@/lib/today";
import { CountPill, SectionCard } from "./SectionCard";
import { ScopeTag } from "./ScopeTag";
import { TaskBulkEditSheet, type BulkTaskPatch } from "./TaskBulkEditSheet";
import { TodayTaskSheet, type TodayTaskPatch } from "./TodayTaskSheet";

const GREEN = "#2f6f4e";

// The to-dos on the Today tab: tick one and it's done (a repeating one moves
// to its next date, same as on the Tasks page). BoxingRX tasks are saved in
// the gym dashboard. Tap a task (or swipe one of your own left to Edit) and
// it opens in a pop-up right here: change its name, notes or date, star it,
// tick it off or delete it, with a link out to the Tasks page for the rest.
// Swipe left to Delete too. The ☆ on the right stars it
// (starred ones pop up on the phone when due, sit at the top of the card and
// get a gold bar and wash so they stand out). A tick can be taken back: the "Undo" toast that pops up,
// the little undo arrow in the card's header, or the app's undo history all
// reopen it (a repeating one goes back to the date it was on).
//
// The empty box in the header turns on "select": every row gets a checkbox,
// "Select all" picks the lot, and the bar along the bottom marks the picked
// ones done, deletes them, or opens one sheet that changes their date,
// priority, importance or whose they are all at once.

/** Undo kind tagged on every to-do ticked off on the Today tab. */
const TODAY_TASK_UNDO_KIND = "today-task";

export function TodayTasks({ tasks, today, tasksHref, businessTasksHref, mixed = false, collapsed = false, defaultScope = "personal" }: { tasks: TodayTask[]; today: string; tasksHref: string; businessTasksHref: string; mixed?: boolean; collapsed?: boolean;
  /** whose a task made with "+ New" starts as (the side this Today tab shows) */
  defaultScope?: ProjectScope }) {
  // "+ New" opens the New Task sheet right here instead of leaving for the Tasks page.
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const router = useRouter();
  const { stack, recordUndo, undoLatestOfKind } = useUndo();
  // The "tidy it away" timers, so an undo inside that moment can stop one.
  const hideTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // The Today tab's Tasks tile (the count and the first few) is drawn on the
  // server, so after a tick, star or delete the page is read again once things
  // settle: one refresh for a run of quick ticks, not one each.
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const timers = hideTimers.current;
    return () => {
      timers.forEach(clearTimeout);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    };
  }, []);
  function refreshSoon() {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      router.refresh();
    }, 1500);
  }
  // Select mode: the picked tasks (by key) and the group-edit sheet.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkEditing, setBulkEditing] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const undoable = stack.filter((e) => !e.pending && e.kind === TODAY_TASK_UNDO_KIND).length;
  // The task open in the pop-up (by key), and its save.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [detailSaving, setDetailSaving] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  // A pop-up save shows right away. Each entry remembers the task as it was
  // saved at the time, so a fresh load (or a change made elsewhere) wins after.
  const [edits, setEdits] = useState<Map<string, { base: Pick<TodayTask, "title" | "notes" | "dueDate">; patch: Partial<TodayTask> }>>(new Map());
  const withEdit = (t: TodayTask): TodayTask => {
    const e = edits.get(key(t));
    return e && e.base.title === t.title && (e.base.notes ?? null) === (t.notes ?? null) && e.base.dueDate === t.dueDate
      ? { ...t, ...e.patch }
      : t;
  };
  // A ★ tap shows (and re-sorts) right away, before the save comes back. Each
  // entry remembers the saved value at the tap, so a fresh load wins after.
  const [starTaps, setStarTaps] = useState<Map<string, { from: boolean; to: boolean }>>(new Map());
  const isStarred = (t: TodayTask) => {
    if (t.source !== "moneyapp") return false;
    const tap = starTaps.get(key(t));
    return tap && tap.from === t.important ? tap.to : t.important;
  };

  // Starred to-dos at the top (each side keeps its late-first order under them).
  const visible = tasks.filter((t) => !gone.has(key(t))).map(withEdit);
  const shown = [...visible.filter(isStarred), ...visible.filter((t) => !isStarred(t))];
  const overdue = shown.filter((t) => t.dueDate < today).length;
  // Business (and BoxingRX) to-dos get their own section, each with its own
  // count, so "10 late" can't read as ten personal ones when the Tasks page's
  // Chris list shows four.
  const personal = shown.filter((t) => !t.business);
  const business = shown.filter((t) => t.business);
  const split = personal.length > 0 && business.length > 0;

  function tick(t: TodayTask) {
    const k = key(t);
    setError(null);
    setTicked((s) => new Set(s).add(k));
    start(async () => {
      let ok = true;
      let message = "Couldn't save that.";
      try {
        if (t.source === "moneyapp") {
          const r = await updateTask(t.id, { done: true });
          if (!r.ok) { ok = false; message = r.message; }
        } else {
          const res = await fetch(`/api/projects/gym-tasks/${encodeURIComponent(t.id)}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ completed: true }),
          });
          if (!res.ok) {
            ok = false;
            message = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? message;
          }
        }
      } catch {
        ok = false;
      }
      if (!ok) {
        setTicked((s) => { const n = new Set(s); n.delete(k); return n; });
        setError(message);
        return;
      }
      // Leave the tick on screen for a moment so it reads as done, then tidy up.
      hideTimers.current.set(k, setTimeout(() => {
        hideTimers.current.delete(k);
        setGone((s) => new Set(s).add(k));
      }, 700));
      recordUndo(`Done · ${t.title}`, () => reopen(t), TODAY_TASK_UNDO_KIND);
      refreshSoon();
    });
  }

  /** Takes a tick back: the to-do comes straight back on screen, then the save. */
  async function reopen(t: TodayTask) {
    const k = key(t);
    const timer = hideTimers.current.get(k);
    if (timer) { clearTimeout(timer); hideTimers.current.delete(k); }
    setError(null);
    setTicked((s) => { const n = new Set(s); n.delete(k); return n; });
    setGone((s) => { const n = new Set(s); n.delete(k); return n; });
    let ok = true;
    let message = "Couldn't undo that.";
    try {
      if (t.source === "moneyapp") {
        // A repeating to-do moved on to its next date when ticked, so put the
        // date back too (for any other one it's the date it already has).
        const r = await updateTask(t.id, { done: false, due_date: t.dueDate });
        if (!r.ok) { ok = false; message = r.message; }
      } else {
        const res = await fetch(`/api/projects/gym-tasks/${encodeURIComponent(t.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ completed: false }),
        });
        if (!res.ok) {
          ok = false;
          message = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? message;
        }
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      setGone((s) => new Set(s).add(k));
      setError(message);
      return;
    }
    // Picks it up even if the Today tab was left and opened again since the tick.
    router.refresh();
  }

  // ── Select mode ────────────────────────────────────────────────────────
  function startSelecting() {
    setError(null);
    setPicked(new Set());
    setSelecting(true);
  }
  function stopSelecting() {
    setSelecting(false);
    setPicked(new Set());
    setBulkEditing(false);
    setBulkError(null);
  }
  function togglePick(t: TodayTask) {
    const k = key(t);
    setPicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  }
  const pickedTasks = shown.filter((t) => picked.has(key(t)));
  const allPicked = shown.length > 0 && pickedTasks.length === shown.length;

  /** One task's save for a group change; BoxingRX ones go to the gym dashboard. */
  async function saveOne(t: TodayTask, own: Parameters<typeof updateTask>[1], gym: Record<string, unknown>): Promise<string | null> {
    try {
      if (t.source === "moneyapp") {
        if (Object.keys(own).length === 0) return null;
        const r = await updateTask(t.id, own);
        return r.ok ? null : r.message;
      }
      if (Object.keys(gym).length === 0) return null;
      const res = await fetch(`/api/projects/gym-tasks/${encodeURIComponent(t.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(gym),
      });
      if (res.ok) return null;
      return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't save that.";
    } catch {
      return "Couldn't save that.";
    }
  }

  /** "Couldn't save 2 of 5: <first reason>" — or null when every save went through. */
  function failSummary(results: (string | null)[], verb: string) {
    const fails = results.filter((r): r is string => r !== null);
    return fails.length ? `Couldn't ${verb} ${fails.length} of ${results.length}: ${fails[0]}` : null;
  }

  /** The bottom bar's "Edit": one sheet's changes saved to every picked task. */
  async function applyBulk(patch: BulkTaskPatch) {
    const list = pickedTasks;
    setBulkSaving(true);
    setBulkError(null);
    const own: Parameters<typeof updateTask>[1] = {};
    const gym: Record<string, unknown> = {};
    if (patch.due_date !== undefined) {
      own.due_date = patch.due_date;
      if (patch.due_date) gym.due_date = patch.due_date; // gym tasks always keep a date
    }
    if (patch.important !== undefined) own.important = patch.important;
    if (patch.priority !== undefined) { own.priority = patch.priority; gym.priority = patch.priority; }
    if (patch.scope !== undefined) own.scope = patch.scope;
    const results = await Promise.all(list.map((t) => saveOne(t, own, gym)));
    setBulkSaving(false);
    const msg = failSummary(results, "save");
    if (msg) { setBulkError(msg); router.refresh(); return; }
    stopSelecting();
    router.refresh();
  }

  /** The bottom bar's "Done": ticks every picked task, with one undo for the lot. */
  function bulkDone() {
    const list = pickedTasks;
    if (list.length === 0) return;
    const keys = list.map(key);
    setError(null);
    setTicked((s) => { const n = new Set(s); keys.forEach((k) => n.add(k)); return n; });
    stopSelecting();
    start(async () => {
      const results = await Promise.all(list.map((t) => saveOne(t, { done: true }, { completed: true })));
      const okOnes = list.filter((_, i) => results[i] === null);
      const bad = list.filter((_, i) => results[i] !== null).map(key);
      if (bad.length) setTicked((s) => { const n = new Set(s); bad.forEach((k) => n.delete(k)); return n; });
      const msg = failSummary(results, "tick");
      if (msg) setError(msg);
      if (okOnes.length === 0) return;
      for (const t of okOnes) {
        const k = key(t);
        hideTimers.current.set(k, setTimeout(() => {
          hideTimers.current.delete(k);
          setGone((s) => new Set(s).add(k));
        }, 700));
      }
      recordUndo(
        okOnes.length === 1 ? `Done · ${okOnes[0].title}` : `Done · ${okOnes.length} tasks`,
        () => Promise.all(okOnes.map(reopen)).then(() => {}),
        TODAY_TASK_UNDO_KIND,
      );
    });
  }

  /** The bottom bar's "Delete": your own picked tasks (BoxingRX ones can't be deleted from here). */
  function bulkDelete() {
    const list = pickedTasks.filter((t) => t.source === "moneyapp");
    if (list.length === 0) return;
    const skipped = pickedTasks.length - list.length;
    if (!confirm(`Delete ${list.length} ${list.length === 1 ? "task" : "tasks"}?${skipped ? ` (${skipped} BoxingRX ${skipped === 1 ? "task stays" : "tasks stay"} — delete those in the gym dashboard.)` : ""}`)) return;
    const keys = list.map(key);
    setError(null);
    setGone((s) => { const n = new Set(s); keys.forEach((k) => n.add(k)); return n; });
    stopSelecting();
    start(async () => {
      const results = await Promise.all(list.map((t) =>
        deleteTask(t.id).then((r) => (r.ok ? null : r.message), () => "Couldn't delete that.")));
      const bad = list.filter((_, i) => results[i] !== null).map(key);
      if (bad.length) setGone((s) => { const n = new Set(s); bad.forEach((k) => n.delete(k)); return n; });
      const msg = failSummary(results, "delete");
      if (msg) setError(msg);
    });
  }

  /** The Tasks page, on the list this to-do is in, with its details open.
   *  (A BoxingRX task's id is marked "gym:" so the page opens its editor.) */
  function editHref(t: TodayTask) {
    const base = t.business ? businessTasksHref : tasksHref;
    const open = t.source === "boxingrx" ? `gym:${t.id}` : t.id;
    return `${base}${base.includes("?") ? "&" : "?"}list=${t.dueDate < today ? "overdue" : "today"}&open=${encodeURIComponent(open)}&from=today`;
  }

  function openTask(t: TodayTask) {
    setDetailError(null);
    setOpenKey(key(t));
  }

  /** The pop-up's Save: name and notes for your own tasks, the date for any.
   *  Moved past today, it leaves the card. */
  async function saveDetails(t: TodayTask, patch: TodayTaskPatch) {
    const k = key(t);
    setDetailSaving(true);
    setDetailError(null);
    let message: string | null = null;
    try {
      if (t.source === "moneyapp") {
        const r = await updateTask(t.id, patch);
        if (!r.ok) message = r.message;
      } else if (patch.due_date) {
        const res = await fetch(`/api/projects/gym-tasks/${encodeURIComponent(t.id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ due_date: patch.due_date }),
        });
        if (!res.ok) message = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't save that.";
      }
    } catch {
      message = "Couldn't save that.";
    }
    setDetailSaving(false);
    if (message) { setDetailError(message); return; }
    const orig = tasks.find((x) => key(x) === k) ?? t;
    setEdits((m) => {
      const n = new Map(m);
      const prev = m.get(k);
      n.set(k, {
        base: { title: orig.title, notes: orig.notes ?? null, dueDate: orig.dueDate },
        patch: {
          ...prev?.patch,
          ...(patch.title !== undefined && { title: patch.title }),
          ...(patch.notes !== undefined && { notes: patch.notes }),
          ...(patch.due_date !== undefined && { dueDate: patch.due_date }),
        },
      });
      return n;
    });
    if (patch.due_date && patch.due_date > today) setGone((s) => new Set(s).add(k));
    setOpenKey(null);
    refreshSoon();
  }

  /** The row's ★: starred to-dos pop up on the phone and count on the app icon. */
  async function setStar(t: TodayTask, next: boolean): Promise<boolean> {
    const k = key(t);
    const undoTap = () => setStarTaps((m) => { const n = new Map(m); n.delete(k); return n; });
    setError(null);
    setStarTaps((m) => new Map(m).set(k, { from: t.important, to: next }));
    try {
      const r = await updateTask(t.id, { important: next });
      if (!r.ok) { undoTap(); setError(r.message); return false; }
    } catch {
      undoTap();
      setError("Couldn't save that.");
      return false;
    }
    // The app icon's number counts starred late to-dos; the app re-reads it on this.
    window.dispatchEvent(new Event("money-alerts:refresh"));
    refreshSoon();
    return true;
  }

  function remove(t: TodayTask, confirmed = false) {
    if (!confirmed && !confirm(`Delete "${t.title}"?`)) return;
    const k = key(t);
    setError(null);
    setGone((s) => new Set(s).add(k));
    start(async () => {
      const r = await deleteTask(t.id).catch(() => ({ ok: false as const, message: "Couldn't delete that." }));
      if (r.ok) { refreshSoon(); return; }
      setGone((s) => { const n = new Set(s); n.delete(k); return n; });
      setError(r.message);
    });
  }

  function row(t: TodayTask) {
    const k = key(t);
    const done = ticked.has(k);
    const late = t.dueDate < today;
    const starred = isStarred(t);
    if (selecting) return selectRow(t, late, starred);
    return (
      <li key={k} className="border-t border-border first:border-t-0">
      <SwipeActionsRow
        rounded=""
        actions={t.source === "moneyapp" && !done
          ? [{ label: "Edit", tone: "edit", onClick: () => openTask(t) }, { label: "Delete", tone: "delete", onClick: () => remove(t) }]
          : []}
      >
      {/* Starred: a gold bar down the left and a gold wash, so it stands out. */}
      <div className={`flex items-start gap-3 px-4 py-2.5 ${starred && !done ? "bg-warn/10 shadow-[inset_4px_0_0_0_var(--warn)]" : ""}`}>
        <button
          type="button"
          onClick={() => !done && tick(t)}
          aria-label={done ? `${t.title} done` : `Mark ${t.title} done`}
          className="mt-0.5 shrink-0 w-[22px] h-[22px] rounded-full border-2 flex items-center justify-center transition-colors"
          style={{
            borderColor: done ? GREEN : late ? "var(--neg)" : "var(--ring)",
            background: done ? GREEN : "transparent",
          }}
        >
          {done && (
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="white" strokeWidth={3.2} aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="m5 12.5 4.5 4.5L19 7.5" />
            </svg>
          )}
        </button>
        {/* Tap the task to open it in a pop-up (with a link to the Tasks page). */}
        <button
          type="button"
          onClick={() => { if (!done) openTask(t); }}
          aria-disabled={done || undefined}
          className="min-w-0 flex-1 -my-2.5 py-2.5 text-left"
        >
          <p className={`text-[15px] leading-snug ${done ? "line-through text-faint" : starred ? "text-foreground font-semibold" : "text-foreground"}`}>
            {/* BoxingRX tasks have no star (theirs is the gym dashboard's priority), so urgent/high ones keep the "!". */}
            {t.source === "boxingrx" && t.important && !done && <span className="text-warn font-bold mr-1">!</span>}
            {t.title}
          </p>
          <p className="text-xs mt-0.5 flex items-center gap-1.5">
            <span className={late ? "text-neg font-semibold" : "text-faint"}>
              {late ? `Late · ${dueLabel(t.dueDate, null, today)}` : t.dueTime ? dueLabel(t.dueDate, t.dueTime, today) : "Today"}
            </span>
            {/* Split into Personal / Business sections, the headings say whose
                each is; in a mixed view with only one kind, the tag does. */}
            {mixed && !split && <ScopeTag scope={t.business ? "business" : "personal"} />}
            {t.source === "boxingrx" && (
              <span className="text-[10px] font-bold uppercase tracking-wide px-1 py-px rounded" style={{ color: "#1f5fa8", background: "rgba(31,95,168,0.10)" }}>
                BoxingRX
              </span>
            )}
          </p>
        </button>
        {t.source === "moneyapp" && !done && (
          <TaskStarButton starred={starred} title={t.title} onToggle={(next) => setStar(t, next)} />
        )}
      </div>
      </SwipeActionsRow>
      </li>
    );
  }

  /** A row in select mode: the whole row taps the checkbox on and off. */
  function selectRow(t: TodayTask, late: boolean, starred: boolean) {
    const k = key(t);
    const on = picked.has(k);
    return (
      <li key={k} className="border-t border-border first:border-t-0">
        <button
          type="button"
          role="checkbox"
          aria-checked={on}
          onClick={() => togglePick(t)}
          className={`w-full flex items-start gap-3 px-4 py-2.5 text-left transition-colors ${starred && !on ? "bg-warn/10 shadow-[inset_4px_0_0_0_var(--warn)]" : ""}`}
          style={{ background: on ? "rgba(47,111,78,0.08)" : undefined }}
        >
          <Box on={on} />
          <span className="min-w-0 flex-1">
            <span className={`block text-[15px] leading-snug text-foreground ${starred ? "font-semibold" : ""}`}>
              {starred && <span className="text-warn mr-1" aria-label="Starred">★</span>}
              {t.source === "boxingrx" && t.important && <span className="text-warn font-bold mr-1">!</span>}
              {t.title}
            </span>
            <span className="text-xs mt-0.5 flex items-center gap-1.5">
              <span className={late ? "text-neg font-semibold" : "text-faint"}>
                {late ? `Late · ${dueLabel(t.dueDate, null, today)}` : t.dueTime ? dueLabel(t.dueDate, t.dueTime, today) : "Today"}
              </span>
              {t.source === "boxingrx" && (
                <span className="text-[10px] font-bold uppercase tracking-wide px-1 py-px rounded" style={{ color: "#1f5fa8", background: "rgba(31,95,168,0.10)" }}>
                  BoxingRX
                </span>
              )}
            </span>
          </span>
        </button>
      </li>
    );
  }

  const openTaskRow = openKey ? shown.find((t) => key(t) === openKey) ?? null : null;
  const n = pickedTasks.length;
  const gymPicked = pickedTasks.filter((t) => t.source === "boxingrx").length;
  const barBtn = "flex flex-col items-center justify-center gap-0.5 min-w-[56px] px-2 py-1 rounded-lg text-[11px] font-semibold disabled:opacity-35 transition-opacity";

  return (
    <SectionCard
      tone="tasks"
      title="Tasks"
      defaultCollapsed={collapsed}
      meta={
        <>
          {!split && shown.length > 0 && <CountPill n={shown.length} />}
          {!split && overdue > 0 && <LateBadge n={overdue} />}
          {/* Split: one count per side, so the header still says something when folded. */}
          {split && (
            <>
              <span className="text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-full" style={{ color: "#2f6f4e", background: "rgba(47,111,78,0.12)" }} title="Personal">
                Personal {personal.length}
              </span>
              <span className="text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-full" style={{ color: "#1f5fa8", background: "rgba(31,95,168,0.12)" }} title="Business">
                Business {business.length}
              </span>
            </>
          )}
        </>
      }
      actions={selecting ? (
        <button type="button" onClick={stopSelecting} className="text-xs font-semibold" style={{ color: GREEN }}>Cancel</button>
      ) : (
        <>
          {shown.length > 0 && (
            // An empty box: tap it to start picking tasks to change together.
            <button
              type="button"
              onClick={startSelecting}
              title="Select tasks"
              aria-label="Select tasks to edit together"
              className="-my-1 p-1 rounded-md hover:bg-black/5 transition-colors"
            >
              <Box on={false} small />
            </button>
          )}
          {undoable > 0 && (
            <button
              type="button"
              onClick={() => void undoLatestOfKind(TODAY_TASK_UNDO_KIND).catch(() => {})}
              title="Undo the last task you ticked off"
              aria-label="Undo the last task you ticked off"
              className="-my-1 p-1 rounded-full hover:bg-black/5 transition-colors"
              style={{ color: GREEN }}
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.4} aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h10a5 5 0 0 1 0 10h-3M3 10l4-4M3 10l4 4" />
              </svg>
            </button>
          )}
          <button type="button" onClick={() => { setAddError(null); setAdding(true); }} className="text-xs font-semibold" style={{ color: GREEN }} aria-label="New task">+ New</button>
          {!split && <Link href={tasksHref} className="text-xs font-semibold" style={{ color: GREEN }}>All tasks</Link>}
        </>
      )}
    >
      {selecting && shown.length > 0 && (
        <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-border bg-surface">
          <button
            type="button"
            role="checkbox"
            aria-checked={allPicked ? true : n > 0 ? "mixed" : false}
            onClick={() => setPicked(allPicked ? new Set() : new Set(shown.map(key)))}
            className="flex items-center gap-3 text-sm font-semibold text-foreground"
          >
            <Box on={allPicked} partial={!allPicked && n > 0} />
            {allPicked ? "Deselect all" : "Select all"}
          </button>
          <span className="text-xs text-muted tabular-nums">{n} selected</span>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">Nothing due today. 🎉</p>
      ) : split ? (
        <>
          <Group title="Personal" tasks={personal} today={today} href={tasksHref}>{personal.map(row)}</Group>
          <Group title="Business" tasks={business} today={today} href={businessTasksHref}>{business.map(row)}</Group>
        </>
      ) : (
        <ul>{shown.map(row)}</ul>
      )}
      {error && <p className="px-4 pb-3 text-xs text-neg">{error}</p>}
      {/* Room so the last task isn't hidden behind the bar. */}
      {selecting && <div className="h-20 lg:h-0" aria-hidden />}
      {/* z-[64]: above a Today tile's panel (z-[62]), below the sheets it opens. */}
      {selecting && createPortal(
        <div
          data-bulk-action-bar
          className="fixed bottom-0 left-0 right-0 z-[64] bg-card border-t border-border shadow-2xl px-3 pt-2 flex items-center justify-between gap-1 sm:bottom-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:rounded-2xl sm:border sm:pb-2"
          style={{ paddingBottom: "max(env(safe-area-inset-bottom), 0.5rem)" }}
        >
          <span className="px-2 text-sm font-semibold text-foreground tabular-nums whitespace-nowrap">{n} selected</span>
          <div className="flex items-center gap-1">
            <button type="button" disabled={n === 0} onClick={() => { setBulkError(null); setBulkEditing(true); }} className={barBtn} style={{ color: GREEN }}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.86 4.49a2.1 2.1 0 1 1 2.97 2.97L8.5 18.79l-4 1 1-4L16.86 4.49Z" />
              </svg>
              Edit
            </button>
            <button type="button" disabled={n === 0} onClick={bulkDone} className={barBtn} style={{ color: GREEN }}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
              Done
            </button>
            <button type="button" disabled={n === 0 || n === gymPicked} onClick={bulkDelete} className={`${barBtn} text-neg`}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
              </svg>
              Delete
            </button>
          </div>
        </div>,
        document.body,
      )}
      {bulkEditing && (
        <TaskBulkEditSheet
          count={n}
          gymCount={gymPicked}
          today={today}
          saving={bulkSaving}
          error={bulkError}
          onClose={() => !bulkSaving && setBulkEditing(false)}
          onSave={(patch) => void applyBulk(patch)}
        />
      )}
      {openTaskRow && (
        <TodayTaskSheet
          // A fresh sheet per task, so its boxes start from that task.
          key={openKey}
          task={openTaskRow}
          today={today}
          starred={isStarred(openTaskRow)}
          mixed={mixed}
          tasksHref={editHref(openTaskRow)}
          saving={detailSaving}
          error={detailError}
          onClose={() => { if (!detailSaving) setOpenKey(null); }}
          onSave={(patch) => void saveDetails(openTaskRow, patch)}
          onStar={(next) => setStar(openTaskRow, next)}
          onDone={() => { setOpenKey(null); tick(openTaskRow); }}
          onDelete={() => {
            if (!confirm(`Delete "${openTaskRow.title}"?`)) return;
            setOpenKey(null);
            remove(openTaskRow, true);
          }}
        />
      )}
      {adding && (
        <QuickAddSheet
          today={today}
          error={addError}
          defaultScope={defaultScope}
          // Made from the Today card, so it starts due today and shows up here.
          preset={{ due: today }}
          onClose={() => setAdding(false)}
          onSave={(input, again, saved) => {
            setAddError(null);
            start(async () => {
              try {
                const r = await createTask(input);
                if (!r.ok) { setAddError(r.message); return; }
              } catch {
                setAddError("Couldn't save that.");
                return;
              }
              if (again) saved(); else setAdding(false);
              router.refresh();
            });
          }}
        />
      )}
    </SectionCard>
  );
}

const key = (t: TodayTask) => `${t.source}:${t.id}`;

/** A square checkbox: empty, ticked, or a dash when only some are picked. */
function Box({ on, partial = false, small = false }: { on: boolean; partial?: boolean; small?: boolean }) {
  const size = small ? "w-[18px] h-[18px]" : "w-[22px] h-[22px]";
  return (
    <span
      className={`mt-0.5 shrink-0 ${size} rounded-[6px] border-2 flex items-center justify-center transition-colors`}
      style={{ borderColor: on || partial ? GREEN : small ? GREEN : "var(--ring)", background: on || partial ? GREEN : "transparent" }}
      aria-hidden
    >
      {on && (
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="white" strokeWidth={3.2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      )}
      {!on && partial && <span className="w-2.5 h-[2.5px] rounded bg-white" />}
    </span>
  );
}

function LateBadge({ n }: { n: number }) {
  return <span className="text-[11px] font-bold px-1.5 py-0.5 rounded-full bg-neg/10 text-neg">{n} late</span>;
}

/** One section of the card (Personal or Business): its own count, late count
 *  and a link to that side of the Tasks page. */
function Group({ title, tasks, today, href, children }: { title: string; tasks: TodayTask[]; today: string; href: string; children: React.ReactNode }) {
  const late = tasks.filter((t) => t.dueDate < today).length;
  return (
    <div className="border-t border-border first:border-t-0">
      <div className="flex items-center justify-between px-4 pt-3 pb-1">
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
          <span className="text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-full bg-surface text-muted">{tasks.length}</span>
          {late > 0 && <LateBadge n={late} />}
        </div>
        <Link href={href} className="text-xs font-semibold text-accent">See all</Link>
      </div>
      <ul className="pb-1">{children}</ul>
    </div>
  );
}
