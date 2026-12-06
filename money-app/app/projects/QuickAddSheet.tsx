"use client";

import { useRef, useState } from "react";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import { createPortal, flushSync } from "react-dom";
import { APP_REMINDER_LIST, fmtDueTime, PICKER_SCOPES, SCOPE_LABEL, type ProjectScope } from "@/lib/projects";

export const inputCls =
  "px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40";
export const btnCls = "px-3 py-1.5 rounded-lg text-xs font-medium transition";
export const primaryBtn = `${btnCls} bg-accent text-white hover:bg-accent-hover`;
export const ghostBtn = `${btnCls} text-accent hover:bg-accent-soft`;

/** What a new to-do starts with: the list / day / side / project of the + that opened it. */
export type AddTo = { projectId: string | null; scope: ProjectScope; list?: string; due?: string };

/** today + n days / months, as "YYYY-MM-DD" (a month from Jan 31 lands on the last of Feb). */
export function addToDay(today: string, { days = 0, months = 0 }: { days?: number; months?: number }): string {
  const [y, m, d] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last) + days)).toISOString().slice(0, 10);
}

/** "Pick a day" chip: show the date box and open its picker in the same tap.
 *  flushSync renders the box before showPicker, which only works inside the tap. */
export function pickDayAndOpen(setPick: () => void, dateInput: React.RefObject<HTMLInputElement | null>) {
  flushSync(setPick);
  const el = dateInput.current;
  if (!el) return;
  try { el.showPicker(); } catch { el.focus(); }
}

/** New task in a sheet over the page — from the + on the Tasks home, the
 *  app icon's "New Task" (hard press) which lands on /projects/tasks?new=1,
 *  or the Today card's "+ New" (which stays on the Today tab). */
export function QuickAddSheet({ lists = [APP_REMINDER_LIST], today, error, defaultScope, preset = {}, projectName = "", onClose, onSave }: {
  /** every list a to-do can go in; just "Money App" when the page doesn't know the others */
  lists?: string[];
  today: string; error: string | null; defaultScope: ProjectScope;
  /** filled in by the list whose + opened it: its list, day, side or project */
  preset?: Partial<AddTo>; projectName?: string; onClose: () => void;
  onSave: (input: { title: string; notes: string; due_date: string | null; due_time: string | null; scope: ProjectScope; reminder_list: string | null; project_id: string | null; important: boolean }, again: boolean, saved: () => void) => void;
}) {
  const [list, setList] = useState(preset.list ?? APP_REMINDER_LIST);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [when, setWhen] = useState<"none" | "today" | "tomorrow" | "pick">(
    !preset.due ? "none" : preset.due === today ? "today" : preset.due === addToDay(today, { days: 1 }) ? "tomorrow" : "pick");
  const [picked, setPicked] = useState(preset.due ?? today);
  const [time, setTime] = useState("");
  // "Alert me" = starred: only starred to-dos pop up on the phone when due.
  const [alertOn, setAlertOn] = useState(false);
  const dateRef = useRef<HTMLInputElement>(null);
  const [scope, setScope] = useState<ProjectScope>(preset.scope ?? defaultScope);
  const due = when === "today" ? today : when === "tomorrow" ? addToDay(today, { days: 1 }) : when === "pick" ? picked || null : null;
  const save = (again: boolean) => {
    if (!title.trim()) return;
    onSave({ title, notes, due_date: due, due_time: due ? time || null : null, scope, reminder_list: list === APP_REMINDER_LIST ? null : list, project_id: preset.projectId ?? null, important: !!due && alertOn }, again, () => { setTitle(""); setNotes(""); setAlertOn(false); });
  };
  const chip = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium border cursor-pointer ${on ? "bg-accent text-white border-accent" : "bg-card text-foreground border-card-border hover:bg-surface-2"}`;
  const backdrop = useBackdropClose(onClose);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label="New task">
      <form
        className="w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl"
        style={{ paddingBottom: "max(env(safe-area-inset-bottom), 0.75rem)" }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); save(false); }}
      >
        <div className="px-4 py-3 flex items-center justify-between border-b border-border">
          <button type="button" className={ghostBtn} onClick={onClose}>Cancel</button>
          <h3 className="text-base font-semibold text-foreground">New Task</h3>
          <button type="submit" disabled={!title.trim()} className={`${primaryBtn} disabled:opacity-40`}>Add</button>
        </div>
        <div className="px-4 pt-4 grid gap-4">
          {/* the page's own error line sits behind this sheet, so repeat it here */}
          {error && <p role="alert" className="rounded-xl bg-neg/10 text-neg text-sm px-3 py-2">{error}</p>}
          <input
            autoFocus
            enterKeyHint="done"
            // 16px so the iPhone doesn't zoom in
            className="w-full rounded-xl border border-card-border bg-surface-2 px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent/40"
            placeholder="What needs doing?"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            rows={2}
            // 16px so the iPhone doesn't zoom in
            className="-mt-2 w-full rounded-xl border border-card-border bg-surface-2 px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent/40 resize-y"
            placeholder="Notes (optional)"
            aria-label="Notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Due</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(when === "none")} onClick={() => setWhen("none")}>No date</button>
              <button type="button" className={chip(when === "today")} onClick={() => setWhen("today")}>Today</button>
              <button type="button" className={chip(when === "tomorrow")} onClick={() => setWhen("tomorrow")}>Tomorrow</button>
              <button type="button" className={chip(when === "pick")} onClick={() => pickDayAndOpen(() => setWhen("pick"), dateRef)}>Pick a day</button>
            </div>
            {due && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {when === "pick" && <input ref={dateRef} type="date" className={inputCls} value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Due date" />}
                <input type="time" className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time (optional)" />
                {!time && <span className="text-xs text-muted-foreground">Time is optional</span>}
              </div>
            )}
            {due && (
              <label className="mt-3 flex cursor-pointer items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">★ Alert me on my phone</span>
                  <span className="block text-xs text-muted-foreground">
                    {alertOn ? `Pops up at ${time ? fmtDueTime(time) : "9:00 AM"}${when === "today" ? " today" : ""}.` : "Off: no pop-up. It still shows when it's late."}
                  </span>
                </span>
                <input type="checkbox" className="todo-check shrink-0" checked={alertOn} onChange={(e) => setAlertOn(e.target.checked)} />
              </label>
            )}
          </div>
          {projectName && (
            <p className="flex items-center justify-between gap-3 text-xs font-medium text-muted-foreground">
              Project <span className="text-sm text-foreground">{projectName}</span>
            </p>
          )}
          <label className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-foreground">List</span>
            <select className={inputCls} value={list} onChange={(e) => setList(e.target.value)}>
              {lists.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-foreground">Whose</span>
            <select className={inputCls} value={scope} onChange={(e) => setScope(e.target.value as ProjectScope)}>
              {PICKER_SCOPES.map((x) => <option key={x} value={x}>{SCOPE_LABEL[x]}</option>)}
            </select>
          </label>
          <button type="button" disabled={!title.trim()} onClick={() => save(true)} className={`${ghostBtn} justify-self-start disabled:opacity-40`}>Add and start another</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
