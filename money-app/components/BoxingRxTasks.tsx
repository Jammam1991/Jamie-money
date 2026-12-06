"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { GYM_PRIORITIES, GYM_TASKS_URL, notesText, type GymTask, type GymTaskPatch } from "@/lib/gym-tasks";
import type { GymTaskEdit } from "./useGymTasks";
import { OPEN_SECTION_EVENT, SectionHead } from "@/app/projects/Section";
import { dueLabel } from "@/lib/projects";
import { useOneOpenRow } from "@/lib/one-open-row";

// BoxingRX's open tasks: one column per gym project plus a column for tasks
// with no project. Shown only while "Show BoxingRX" is on. Each column carries
// a blue dot so it never reads as one of your own lists. Changes are saved in
// the gym dashboard.
const BLUE = "var(--info, #1f5fa8)";

function daysLate(due: string, today: string): number {
  return Math.max(1, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 86400000));
}

// One BoxingRX task. With `edit`, tapping it opens the details right there —
// title, date, priority, notes — and the round tick finishes it; every change
// is saved in the gym dashboard (and from there in GHL). Without it, read-only.
export function GymTaskRow({ t, today, pad = "px-4", tag, edit }: {
  t: GymTask; today: string; pad?: string; tag?: string; edit?: GymTaskEdit;
}) {
  const [open, setOpen] = useOneOpenRow(`gym:${t.id}`);
  const [ticked, setTicked] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const late = t.due && t.due < today;
  const notes = notesText(t.notes);
  const meta: { text: string; cls?: string }[] = [];
  if (tag) meta.push({ text: tag });
  if (t.due) meta.push({ text: `${dueLabel(t.due.slice(0, 10), null, today)}${late ? ` · ${daysLate(t.due, today)}d late` : ""}`, cls: late ? "text-neg font-medium" : "" });
  if (t.priority) meta.push({ text: t.priority, cls: "capitalize" });
  if (tag && t.project) meta.push({ text: t.project });

  // Same beat as a to-do: the tick shows before the row leaves.
  async function finish() {
    setErr(null);
    setTicked(true);
    await new Promise((r) => setTimeout(r, 1200));
    try { await edit!(t.id, { completed: true }); } catch (e) { setTicked(false); setErr(e instanceof Error ? e.message : "Couldn't save."); }
  }

  return (
    <li className={`${pad} py-3 transition-opacity duration-300 ${ticked ? "opacity-50" : ""}`}>
      <div className="flex items-start gap-3">
        {edit ? (
          <input
            type="checkbox"
            checked={ticked}
            disabled={ticked}
            aria-label={`Mark "${t.contact_name ? `${t.contact_name} · ${t.title}` : t.title}" done in the gym dashboard`}
            className="todo-check mt-px"
            style={ticked ? undefined : { borderColor: `color-mix(in srgb, ${BLUE} 55%, transparent)` }}
            onChange={() => void finish()}
          />
        ) : (
          <span className="mt-1.5 h-2 w-2 rounded-full shrink-0" style={{ background: BLUE }} aria-hidden="true" />
        )}
        <button
          type="button"
          disabled={!edit}
          aria-expanded={edit ? open : undefined}
          onClick={() => setOpen((v) => !v)}
          className={`min-w-0 flex-1 text-left ${edit ? "cursor-pointer" : "cursor-default"}`}
        >
          {/* Led by the person, like the gym's own list: most titles are "Fw"
              or "Follow up", so the name is what tells one row from the next. */}
          <span className={`block text-[15px] leading-snug ${ticked ? "line-through text-muted-foreground" : "text-foreground"}`}>
            {t.contact_name ? (
              <>
                <span className="capitalize">{t.contact_name}</span>
                <span className="text-muted-foreground"> · {t.title}</span>
              </>
            ) : t.title}
          </span>
          {meta.length > 0 && (
            <span className="block truncate text-xs text-muted-foreground mt-0.5">
              {meta.map((m, i) => (
                <span key={i}>
                  {i > 0 && <span aria-hidden className="mx-1.5 opacity-50">·</span>}
                  <span className={m.cls}>{m.text}</span>
                </span>
              ))}
            </span>
          )}
          {!open && notes && <span className="block truncate text-xs text-muted-foreground/80 mt-0.5">{notes.replace(/\s*\n+\s*/g, " · ")}</span>}
        </button>
      </div>
      {open && edit && <GymTaskEditor key={t.id + (t.due_at ?? "")} t={t} edit={edit} onDone={() => setOpen(false)} />}
      {err && <p role="alert" className="mt-1 ml-[2.125rem] text-xs text-neg">{err}</p>}
    </li>
  );
}

const field = "w-full px-2.5 py-2 rounded-lg border border-card-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40";

/** "YYYY-MM-DD" in this browser's time zone (the gym stores a timestamp). */
function dayOf(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function GymTaskEditor({ t, edit, onDone }: { t: GymTask; edit: GymTaskEdit; onDone: () => void }) {
  const startDay = t.due_at ? dayOf(t.due_at) : t.due ?? "";
  const [title, setTitle] = useState(t.title);
  const [day, setDay] = useState(startDay);
  const [priority, setPriority] = useState(t.priority ?? "");
  // The box shows the notes as plain text, not GHL's HTML. They're only sent
  // back if you actually change them, so opening a task and saving its date
  // leaves GHL's formatted notes alone.
  const startNotes = notesText(t.notes);
  const [notes, setNotes] = useState(startNotes);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(extra?: GymTaskPatch) {
    const patch: GymTaskPatch = { ...extra };
    if (title.trim() !== t.title) patch.title = title.trim();
    if (notes !== startNotes) patch.body = notes;
    if ((priority || null) !== (t.priority ?? null)) patch.priority = priority || null;
    if (day && day !== startDay) {
      // keep the time of day it had; a task with no time yet gets the gym's 5 PM
      const was = t.due_at ? new Date(t.due_at) : null;
      const [y, m, d] = day.split("-").map(Number);
      patch.due_date = new Date(y, m - 1, d, was ? was.getHours() : 17, was ? was.getMinutes() : 0).toISOString();
    }
    if (!title.trim()) { setErr("A task needs a title."); return; }
    if (Object.keys(patch).length === 0) { onDone(); return; }
    setBusy(true);
    setErr(null);
    try { await edit(t.id, patch); onDone(); } catch (e) { setErr(e instanceof Error ? e.message : "Couldn't save."); }
    setBusy(false);
  }

  return (
    <div className="mt-3 ml-[2.125rem] grid gap-2 rounded-xl bg-surface-2 p-3">
      <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-[11px] font-medium text-muted-foreground">
          Due
          <input type="date" className={field} value={day} required={t.has_contact} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label className="grid gap-1 text-[11px] font-medium text-muted-foreground">
          Priority
          <select className={field} value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">None</option>
            {GYM_PRIORITIES.map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
          </select>
        </label>
      </div>
      <textarea className={field} rows={3} placeholder="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Notes" />
      {err && <p role="alert" className="text-xs text-neg">{err}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className="px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-white hover:bg-accent-hover disabled:opacity-60">
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" disabled={busy} onClick={() => void save({ completed: true })} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-card-border bg-card text-foreground hover:bg-surface-2">
          Mark done
        </button>
        <button type="button" onClick={onDone} className="px-3 py-1.5 rounded-lg text-xs font-medium text-accent hover:bg-accent-soft">Cancel</button>
        <Link href={GYM_TASKS_URL} target="_blank" rel="noopener" className="ml-auto text-xs font-medium text-muted-foreground hover:text-foreground">Open in gym ↗</Link>
      </div>
      <p className="text-[11px] text-muted-foreground">Saved in the gym dashboard and GoHighLevel.</p>
    </div>
  );
}

export function BoxingRxTasks({ tasks, loading, error, today, edit }: {
  tasks: GymTask[] | null; loading: boolean; error: string | null; today: string; edit?: GymTaskEdit;
}) {
  const sorted = [...(tasks ?? [])].sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  const groups = new Map<string, GymTask[]>();
  for (const t of sorted) {
    const k = t.project ?? "";
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const [open, setOpen] = useState(true);
  // the jump bar's BoxingRX chip opens it
  useEffect(() => {
    const onJump = (e: Event) => { if ((e as CustomEvent).detail === "boxingrx") setOpen(true); };
    window.addEventListener(OPEN_SECTION_EVENT, onJump);
    return () => window.removeEventListener(OPEN_SECTION_EVENT, onJump);
  }, []);
  // named projects first (most overdue first), loose tasks last
  const cols = [...groups.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));

  return (
    <section className="mb-10">
      <SectionHead
        k="boxingrx"
        count={tasks?.length}
        open={open}
        onToggle={() => setOpen((v) => !v)}
        sub={tasks ? "open · from the gym dashboard" : "From the gym dashboard"}
        right={
          <Link href={GYM_TASKS_URL} target="_blank" rel="noopener" className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent-soft">
            Open ↗
          </Link>
        }
      />
      {open && <>
      {error && <p role="alert" className="mb-2 rounded-xl bg-neg/10 px-3 py-2 text-xs text-neg">Couldn&apos;t load BoxingRX tasks ({error}).</p>}
      {loading && !tasks && <p className="px-1 text-sm text-muted-foreground">Loading BoxingRX tasks…</p>}
      {tasks && tasks.length === 0 && <p className="px-1 text-sm text-muted-foreground">Nothing open in the gym dashboard.</p>}
      <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 sm:mx-0 sm:px-0 snap-x items-start [scrollbar-width:none]">
        {cols.map(([project, list]) => {
          const late = list.filter((t) => t.due && t.due < today).length;
          return (
            <section
              key={project || "__none"}
              className="w-[19rem] max-w-[85vw] shrink-0 snap-start rounded-2xl overflow-hidden bg-card border border-card-border shadow-[0_1px_2px_rgba(60,40,20,0.05)]"
            >
              <div className="px-4 py-3 flex items-start justify-between gap-2 border-b border-border">
                <div className="min-w-0">
                  <h3 className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
                    <span className="h-2 w-2 rounded-full shrink-0" style={{ background: BLUE }} aria-hidden="true" />
                    <span className="truncate">{project || "To-dos"}</span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {project ? "Project" : "Not part of a project"}
                    {late > 0 && <> · <span className="text-neg font-medium">{late} overdue</span></>}
                  </p>
                </div>
                <span className="min-w-6 text-center rounded-full px-2 py-0.5 text-xs font-semibold text-foreground bg-surface-2">{list.length}</span>
              </div>
              <ul className="divide-y divide-border max-h-[32rem] overflow-y-auto">
                {list.map((t) => <GymTaskRow key={t.id} t={t} today={today} edit={edit} />)}
              </ul>
            </section>
          );
        })}
      </div>
      </>}
    </section>
  );
}
