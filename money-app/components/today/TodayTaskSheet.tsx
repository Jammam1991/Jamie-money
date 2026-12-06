"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import { addToDay, ghostBtn, inputCls, pickDayAndOpen, primaryBtn } from "@/app/projects/QuickAddSheet";
import { TaskStarButton } from "@/components/TaskStarButton";
import { dueLabel } from "@/lib/projects";
import type { TodayTask } from "@/lib/today";
import { ScopeTag } from "./ScopeTag";

/** What the sheet's Save changes. A field left out stays as it is. */
export type TodayTaskPatch = { title?: string; notes?: string | null; due_date?: string };

type When = "keep" | "today" | "tomorrow" | "nextweek" | "pick";

/** The pop-up a tap on a Today card task opens: its name, notes and date to
 *  change right here, a ★, Done and Delete — and a link out to the Tasks page
 *  for everything else. BoxingRX tasks keep their name and notes in the gym
 *  dashboard, so those show read-only and only the date moves. */
export function TodayTaskSheet({ task: t, today, starred, mixed, tasksHref, saving, error, onClose, onSave, onStar, onDone, onDelete }: {
  task: TodayTask;
  today: string;
  starred: boolean;
  /** say whose it is (the card mixes both sides) */
  mixed: boolean;
  /** the Tasks page with this task open */
  tasksHref: string;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (patch: TodayTaskPatch) => void;
  onStar: (next: boolean) => Promise<boolean>;
  onDone: () => void;
  onDelete: () => void;
}) {
  const own = t.source === "moneyapp";
  const late = t.dueDate < today;
  const [title, setTitle] = useState(t.title);
  const [notes, setNotes] = useState(t.notes ?? "");
  const [when, setWhen] = useState<When>(t.dueDate === today ? "today" : "keep");
  const [picked, setPicked] = useState(t.dueDate);
  const dateRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const due =
    when === "today" ? today
    : when === "tomorrow" ? addToDay(today, { days: 1 })
    : when === "nextweek" ? addToDay(today, { days: 7 })
    : when === "pick" ? picked
    : t.dueDate;

  const patch: TodayTaskPatch = {};
  if (own && title.trim() && title.trim() !== t.title) patch.title = title.trim();
  if (own && notes.trim() !== (t.notes ?? "").trim()) patch.notes = notes.trim() || null;
  if (due && due !== t.dueDate) patch.due_date = due;
  const changed = Object.keys(patch).length > 0;

  const chip = (on: boolean) => `rounded-full px-3 py-1.5 text-sm font-medium border cursor-pointer ${on ? "bg-accent text-white border-accent" : "bg-card text-foreground border-card-border hover:bg-surface-2"}`;
  const backdrop = useBackdropClose(onClose);

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label={t.title}>
      <form
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl"
        style={{ paddingBottom: "max(env(safe-area-inset-bottom), 0.75rem)" }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); if (changed && !saving) onSave(patch); }}
      >
        <div className="sticky top-0 z-10 bg-card px-4 py-3 flex items-center justify-between border-b border-border">
          <button type="button" className={ghostBtn} onClick={onClose}>{changed ? "Cancel" : "Close"}</button>
          <h3 className="text-base font-semibold text-foreground">Task</h3>
          <button type="submit" disabled={!changed || saving} className={`${primaryBtn} disabled:opacity-40`}>{saving ? "Saving…" : "Save"}</button>
        </div>

        <div className="px-4 py-4 grid gap-4">
          {error && <p role="alert" className="rounded-xl bg-neg/10 text-neg text-sm px-3 py-2">{error}</p>}

          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              {own ? (
                <Growing
                  value={title}
                  onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
                  aria-label="Task name"
                  className="w-full resize-none bg-transparent text-lg font-semibold leading-snug text-foreground focus:outline-none"
                />
              ) : (
                <p className="text-lg font-semibold leading-snug text-foreground">{t.title}</p>
              )}
              <p className="text-xs mt-1 flex flex-wrap items-center gap-1.5">
                <span className={late ? "text-neg font-semibold" : "text-faint"}>
                  {late ? `Late · ${dueLabel(t.dueDate, null, today)}` : t.dueTime ? dueLabel(t.dueDate, t.dueTime, today) : "Today"}
                </span>
                {mixed && <ScopeTag scope={t.business ? "business" : "personal"} />}
                {!own && (
                  <span className="text-[10px] font-bold uppercase tracking-wide px-1 py-px rounded" style={{ color: "#1f5fa8", background: "rgba(31,95,168,0.10)" }}>
                    BoxingRX
                  </span>
                )}
              </p>
            </div>
            {own && <TaskStarButton starred={starred} title={t.title} onToggle={onStar} />}
          </div>

          {own ? (
            <Growing
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add notes"
              aria-label="Notes"
              className={`${inputCls} w-full min-h-[3.5rem] resize-none`}
            />
          ) : t.notes ? (
            <p className="text-sm text-foreground whitespace-pre-wrap rounded-lg bg-surface px-3 py-2">{t.notes}</p>
          ) : null}

          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">Due date</p>
            <div className="flex flex-wrap gap-1.5">
              {t.dueDate !== today && (
                <button type="button" className={chip(when === "keep")} onClick={() => setWhen("keep")}>{dueLabel(t.dueDate, null, today)}</button>
              )}
              <button type="button" className={chip(when === "today")} onClick={() => setWhen("today")}>Today</button>
              <button type="button" className={chip(when === "tomorrow")} onClick={() => setWhen("tomorrow")}>Tomorrow</button>
              <button type="button" className={chip(when === "nextweek")} onClick={() => setWhen("nextweek")}>Next week</button>
              <button type="button" className={chip(when === "pick")} onClick={() => pickDayAndOpen(() => setWhen("pick"), dateRef)}>Pick a day</button>
            </div>
            {when === "pick" && (
              <input ref={dateRef} type="date" className={`${inputCls} mt-2`} value={picked} onChange={(e) => setPicked(e.target.value)} aria-label="Due date" />
            )}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onDone}
              disabled={saving}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
              style={{ background: "#2f6f4e" }}
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.6} aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
              Mark done
            </button>
            {own && (
              <button
                type="button"
                onClick={onDelete}
                disabled={saving}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-neg bg-neg/10 disabled:opacity-40"
              >
                Delete
              </button>
            )}
          </div>

          <Link href={tasksHref} className="text-center text-sm font-semibold text-accent py-1">
            Open in Tasks →
          </Link>
        </div>
      </form>
    </div>,
    document.body,
  );
}

/** A text box that grows with what's typed in it, so a long name or note
 *  shows in full without scrolling inside the box. */
function Growing(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [props.value]);
  return <textarea ref={ref} rows={1} {...props} />;
}
