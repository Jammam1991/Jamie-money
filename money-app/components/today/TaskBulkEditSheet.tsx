"use client";

import { useRef, useState } from "react";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import { createPortal } from "react-dom";
import { addToDay, ghostBtn, inputCls, pickDayAndOpen, primaryBtn } from "@/app/projects/QuickAddSheet";
import { PRIORITY_LABEL, SCOPE_LABEL, SCOPES, type Priority, type ProjectScope } from "@/lib/projects";

/** What a group edit changes. A field left out stays as each task has it. */
export type BulkTaskPatch = {
  /** null = take the date off */
  due_date?: string | null;
  important?: boolean;
  /** null = no priority */
  priority?: Priority | null;
  scope?: ProjectScope;
};

type When = "keep" | "today" | "tomorrow" | "nextweek" | "pick" | "none";

/** The sheet the Today card's "Edit" opens with several tasks picked: every
 *  field starts at "Leave as is", so only what's changed here is saved to all
 *  of them. BoxingRX tasks live in the gym dashboard, which only takes a date
 *  and a priority, so the other fields say they skip those. */
export function TaskBulkEditSheet({ count, gymCount, today, saving, error, onClose, onSave }: {
  count: number;
  /** how many of the picked tasks are BoxingRX ones */
  gymCount: number;
  today: string;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (patch: BulkTaskPatch) => void;
}) {
  const [when, setWhen] = useState<When>("keep");
  const [picked, setPicked] = useState(today);
  const dateRef = useRef<HTMLInputElement>(null);
  const [important, setImportant] = useState<"keep" | "yes" | "no">("keep");
  const [priority, setPriority] = useState<"keep" | "none" | Priority>("keep");
  const [scope, setScope] = useState<"keep" | ProjectScope>("keep");

  const due: string | null | undefined =
    when === "today" ? today
    : when === "tomorrow" ? addToDay(today, { days: 1 })
    : when === "nextweek" ? addToDay(today, { days: 7 })
    : when === "pick" ? picked || undefined
    : when === "none" ? null
    : undefined;

  const patch: BulkTaskPatch = {};
  if (due !== undefined) patch.due_date = due;
  if (important !== "keep") patch.important = important === "yes";
  if (priority !== "keep") patch.priority = priority === "none" ? null : priority;
  if (scope !== "keep") patch.scope = scope;
  const changed = Object.keys(patch).length > 0;

  const chip = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium border cursor-pointer ${on ? "bg-accent text-white border-accent" : "bg-card text-foreground border-card-border hover:bg-surface-2"}`;
  const ownOnly = gymCount > 0 ? <span className="block text-[11px] font-normal text-faint">Skips the {gymCount} BoxingRX {gymCount === 1 ? "task" : "tasks"}</span> : null;

  const backdrop = useBackdropClose(onClose);
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label={`Edit ${count} tasks`}>
      <form
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl"
        style={{ paddingBottom: "max(env(safe-area-inset-bottom), 0.75rem)" }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (changed && !saving) onSave(patch); }}
      >
        <div className="sticky top-0 bg-card px-4 py-3 flex items-center justify-between border-b border-border">
          <button type="button" className={ghostBtn} onClick={onClose}>Cancel</button>
          <h3 className="text-base font-semibold text-foreground">Edit {count} {count === 1 ? "task" : "tasks"}</h3>
          <button type="submit" disabled={!changed || saving} className={`${primaryBtn} disabled:opacity-40`}>{saving ? "Saving…" : "Save"}</button>
        </div>
        <div className="px-4 py-4 grid gap-5">
          {error && <p role="alert" className="rounded-xl bg-neg/10 text-neg text-sm px-3 py-2">{error}</p>}
          <p className="text-xs text-muted-foreground -mb-2">Only what you change here is saved. Everything else stays as each task has it.</p>

          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Due date</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(when === "keep")} onClick={() => setWhen("keep")}>Leave as is</button>
              <button type="button" className={chip(when === "today")} onClick={() => setWhen("today")}>Today</button>
              <button type="button" className={chip(when === "tomorrow")} onClick={() => setWhen("tomorrow")}>Tomorrow</button>
              <button type="button" className={chip(when === "nextweek")} onClick={() => setWhen("nextweek")}>Next week</button>
              <button type="button" className={chip(when === "pick")} onClick={() => pickDayAndOpen(() => setWhen("pick"), dateRef)}>Pick a day</button>
              <button type="button" className={chip(when === "none")} onClick={() => setWhen("none")}>No date</button>
            </div>
            {when === "pick" && (
              <input ref={dateRef} type="date" className={`${inputCls} mt-2`} value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Due date" />
            )}
            {when === "none" && gymCount > 0 && (
              <p className="mt-1.5 text-[11px] text-faint">BoxingRX tasks always need a date, so they keep theirs.</p>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Important (!){ownOnly}</p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(important === "keep")} onClick={() => setImportant("keep")}>Leave as is</button>
              <button type="button" className={chip(important === "yes")} onClick={() => setImportant("yes")}>Important</button>
              <button type="button" className={chip(important === "no")} onClick={() => setImportant("no")}>Not important</button>
            </div>
          </div>

          <label className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-foreground">Priority</span>
            <select className={inputCls} value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)}>
              <option value="keep">Leave as is</option>
              <option value="none">None</option>
              {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </label>

          <label className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-foreground">Whose{ownOnly}</span>
            <select className={inputCls} value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
              <option value="keep">Leave as is</option>
              {SCOPES.map((x) => <option key={x} value={x}>{SCOPE_LABEL[x]}</option>)}
            </select>
          </label>
        </div>
      </form>
    </div>,
    document.body,
  );
}
