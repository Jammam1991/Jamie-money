"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import { dueLabel } from "@/lib/projects";
import type { TodayProject } from "@/lib/today";

/** A row on the Today Projects panel. A tap opens the project in a pop-up
 *  right here (its date, notes and open to-dos) instead of leaving the page;
 *  the pop-up links out to the full project. */
export function ProjectLine({ p, today }: { p: TodayProject; today: string }) {
  const [open, setOpen] = useState(false);
  const late = !!p.dueDate && p.dueDate < today;
  const gym = p.source === "boxingrx";
  const bits = [
    p.onHold ? "On hold" : null,
    p.dueDate ? `${late ? "Was due" : "Due"} ${fullDate(p.dueDate)}` : null,
    p.openTasks > 0 ? plural(p.openTasks, "open task") : "No open tasks",
    gym ? "Gym" : null,
  ].filter(Boolean);
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.03] active:bg-black/[0.05]"
      >
        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[15px] font-semibold ${p.onHold ? "text-muted" : "text-foreground"}`}>{p.name}</span>
          <span className={`block truncate text-xs ${late ? "font-semibold text-neg" : "text-muted"}`}>{bits.join(" · ")}</span>
        </span>
        <span aria-hidden className="shrink-0 text-faint">›</span>
      </button>
      {open && <ProjectSheet p={p} today={today} onClose={() => setOpen(false)} />}
    </li>
  );
}

function ProjectSheet({ p, today, onClose }: { p: TodayProject; today: string; onClose: () => void }) {
  const gym = p.source === "boxingrx";
  const late = !!p.dueDate && p.dueDate < today;
  const backdrop = useBackdropClose(onClose);

  useEffect(() => {
    // Capture, so Escape closes only this pop-up, not the Projects panel under it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const status = [
    p.onHold ? "On hold" : null,
    p.dueDate ? `${late ? "Was due" : "Due"} ${fullDate(p.dueDate)}` : null,
    gym ? "Gym" : null,
  ].filter(Boolean);

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" {...backdrop} role="dialog" aria-modal="true" aria-label={p.name}>
      <div
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl"
        style={{ paddingBottom: "max(env(safe-area-inset-bottom), 0.75rem)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 bg-card px-4 py-3 flex items-center gap-3 border-b border-border">
          <span aria-hidden className="h-3 w-3 shrink-0 rounded-full" style={{ background: p.color }} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-base font-semibold text-foreground">{p.name}</h3>
            {status.length > 0 && <p className={`text-xs ${late ? "font-semibold text-neg" : "text-muted"}`}>{status.join(" · ")}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 rounded-full p-1.5 text-muted hover:bg-black/[0.05] hover:text-foreground">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden>
              <path strokeLinecap="round" d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>

        <div className="px-4 py-4 grid gap-4">
          {p.notes && <p className="text-sm text-foreground whitespace-pre-wrap rounded-lg bg-surface px-3 py-2">{p.notes}</p>}

          <div>
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">
              {p.tasks.length > 0 ? plural(p.tasks.length, "open task") : "No open tasks"}
            </p>
            {p.tasks.length > 0 && (
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-card-border">
                {p.tasks.map((t) => {
                  const tLate = !!t.dueDate && t.dueDate < today;
                  return (
                    <li key={t.id} className="flex items-start gap-2 px-3 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-foreground">
                          {t.important && <span className="mr-1 text-amber-500" aria-label="Starred">★</span>}
                          {t.title}
                        </span>
                        {t.dueDate && (
                          <span className={`block text-xs ${tLate ? "font-semibold text-neg" : "text-muted"}`}>
                            {tLate ? "Late · " : ""}{dueLabel(t.dueDate, t.dueTime, today)}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {gym ? (
            <a href={p.href} target="_blank" rel="noopener" className="text-center text-sm font-semibold text-accent py-1">
              Open on the gym dashboard ↗
            </a>
          ) : (
            <Link href={p.href} className="text-center text-sm font-semibold text-accent py-1">
              Open project →
            </Link>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function fullDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
}
