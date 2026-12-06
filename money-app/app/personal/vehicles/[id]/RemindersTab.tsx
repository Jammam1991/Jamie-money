"use client";

import { useRef } from "react";
import { REMINDER_KINDS, dueText, reminderDue, type VehicleReminder } from "@/lib/vehicles";
import { addReminder, deleteReminder, setReminderDone } from "../detail-actions";
import { BTN, DeleteButton, ErrorText, INPUT, LABEL, Section, fmtDay, useAct } from "./shared";

const KIND_LABEL: Record<string, string> = Object.fromEntries(REMINDER_KINDS.map((k) => [k.value, k.label]));
const LEVEL_STYLE = {
  overdue: "border-red-300 bg-red-50 dark:bg-red-950/30",
  soon: "border-amber-300 bg-amber-50 dark:bg-amber-950/30",
  later: "border-border bg-card",
  none: "border-border bg-card opacity-60",
} as const;

export function RemindersTab({ vehicleId, reminders, today }: { vehicleId: string; reminders: VehicleReminder[]; today: string }) {
  const { pending, error, act } = useAct();
  const formRef = useRef<HTMLFormElement>(null);
  const open = reminders.filter((r) => !r.done);
  const done = reminders.filter((r) => r.done);

  return (
    <div className="space-y-4">
      <Section title="Add a reminder">
        <form
          ref={formRef}
          className="grid grid-cols-1 sm:grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            act(() => addReminder(vehicleId, fd), () => formRef.current?.reset());
          }}
        >
          <div>
            <label className={LABEL}>What</label>
            <input name="title" required placeholder="e.g. Registration renewal, 2-year service" className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>Type</label>
            <select name="kind" defaultValue="service" className={INPUT}>
              {REMINDER_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>Due date</label>
              <input name="due_date" type="date" required className={INPUT} />
            </div>
            <div>
              <label className={LABEL}>Or at miles</label>
              <input name="due_miles" inputMode="numeric" placeholder="optional" className={INPUT} />
            </div>
          </div>
          <div>
            <label className={LABEL}>Alert me this many days before</label>
            <input name="remind_days" type="number" min={0} max={365} defaultValue={30} className={INPUT} />
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL}>Notes</label>
            <input name="notes" className={INPUT} />
          </div>
          <div className="sm:col-span-2 flex items-center justify-between gap-3">
            <p className="text-[11px] text-faint">When it&apos;s close you get a bell alert and a to-do. Urgent ones are starred, so they pop up on your iPhone.</p>
            <div className="flex items-center gap-3">
              <ErrorText error={error} />
              <button type="submit" disabled={pending} className={BTN}>{pending ? "Saving…" : "Add reminder"}</button>
            </div>
          </div>
        </form>
      </Section>

      <Section title={`Coming up (${open.length})`}>
        {open.length === 0 ? (
          <p className="text-sm text-muted">Nothing coming up. Warranty end dates from uploaded documents and &quot;next due&quot; service dates show here too.</p>
        ) : (
          <ul className="space-y-2">
            {open.map((r) => {
              const { level, days } = reminderDue(r, today);
              return (
                <li key={r.id} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${LEVEL_STYLE[level]}`}>
                  <input
                    type="checkbox"
                    disabled={pending}
                    onChange={() => act(() => setReminderDone(r.id, true))}
                    title="Mark done"
                    className="w-5 h-5 rounded accent-green-600"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-foreground">{r.title}</p>
                    <p className="text-xs text-muted">
                      {KIND_LABEL[r.kind] ?? r.kind} · {fmtDay(r.due_date)}
                      {r.due_miles != null && ` or ${r.due_miles.toLocaleString()} mi`}
                      {" · "}
                      <span className={level === "overdue" ? "text-red-700 font-semibold" : level === "soon" ? "text-amber-800 font-semibold" : ""}>{dueText(days)}</span>
                      {` · alerts ${r.remind_days} days before`}
                    </p>
                    {r.notes && <p className="text-xs text-faint">{r.notes}</p>}
                  </div>
                  <DeleteButton disabled={pending} onClick={() => act(() => deleteReminder(r.id))} label="Delete reminder" />
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {done.length > 0 && (
        <Section title={`Done (${done.length})`}>
          <ul className="space-y-1">
            {done.map((r) => (
              <li key={r.id} className="flex items-center gap-3 text-sm text-faint">
                <input type="checkbox" checked disabled={pending} onChange={() => act(() => setReminderDone(r.id, false))} className="w-4 h-4 accent-green-600" />
                <span className="line-through flex-1">{r.title} · {fmtDay(r.due_date)}</span>
                <DeleteButton disabled={pending} onClick={() => act(() => deleteReminder(r.id))} label="Delete reminder" />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
