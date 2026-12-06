"use client";

// Small pieces every Career tab uses: the priority toggle and badge, form
// fields, checklist rows, and the save plumbing's types.

import { useState, type ReactNode } from "react";
import { Check, Copy, Plus, X } from "lucide-react";
import { PRIORITY_LEVELS, type PlanOp, type PriorityLevel } from "@/lib/careerPlan";
import type { ActionResult } from "@/lib/actions";

/** Runs a save; puts things back and says why if the server says no. */
export type Run = (
  action: () => Promise<ActionResult>,
  opts?: { onFail?: () => void; onDone?: (res: ActionResult) => void }
) => void;

/** Makes one change to the career plan, on screen first, then saved. */
export type Act = (op: PlanOp) => void;

export type TabKey = "plan" | "roles" | "jobs" | "prep" | "people";

export const money = (n: number) => "$" + Math.round(n).toLocaleString("en-US");

export const shortDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

/** Today as YYYY-MM-DD in Jamie's own time zone. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// ── Priority ─────────────────────────────────────────────────────────────────
// One colour per level, the same everywhere on the page, so "the red one" is
// always Priority 1.

export const PRIO: Record<PriorityLevel, { solid: string; soft: string; bar: string; word: string }> = {
  1: { solid: "bg-rose-600 text-white", soft: "bg-rose-50 text-rose-700 ring-1 ring-rose-200", bar: "bg-rose-500", word: "Top priority" },
  2: { solid: "bg-amber-500 text-white", soft: "bg-amber-50 text-amber-800 ring-1 ring-amber-200", bar: "bg-amber-400", word: "Second priority" },
  3: { solid: "bg-blue-600 text-white", soft: "bg-blue-50 text-blue-700 ring-1 ring-blue-200", bar: "bg-blue-500", word: "Third priority" },
  4: { solid: "bg-violet-600 text-white", soft: "bg-violet-50 text-violet-700 ring-1 ring-violet-200", bar: "bg-violet-500", word: "Fourth priority" },
  5: { solid: "bg-slate-500 text-white", soft: "bg-slate-100 text-slate-700 ring-1 ring-slate-200", bar: "bg-slate-400", word: "Fifth priority" },
};

export function PriorityBadge({ level, solid = false }: { level: PriorityLevel | null; solid?: boolean }) {
  if (!level) return null;
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-extrabold tracking-wide ${
        solid ? PRIO[level].solid : PRIO[level].soft
      }`}
    >
      P{level}
    </span>
  );
}

/**
 * The priority toggle: P1–P5, or Off. Tapping the level that's already on
 * turns it off again.
 */
export function PriorityPicker({
  value,
  onChange,
  compact = false,
}: {
  value: PriorityLevel | null;
  onChange: (level: PriorityLevel | null) => void;
  compact?: boolean;
}) {
  return (
    <div>
      {!compact && (
        <div className="mb-1.5 flex items-baseline justify-between gap-2 px-0.5">
          <span className="text-[13px] font-semibold">Priority</span>
          <span className="text-[11px] text-faint">1 = the one you want most</span>
        </div>
      )}
      <div role="radiogroup" aria-label="Priority" className={`flex items-center ${compact ? "gap-1" : "gap-1.5"}`}>
        {compact && <span className="mr-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-faint">Priority</span>}
        {PRIORITY_LEVELS.map((n) => {
          const on = value === n;
          return (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={`Priority ${n}`}
              onClick={() => onChange(on ? null : n)}
              className={`rounded-xl font-extrabold tabular-nums transition-colors ${
                compact ? "h-8 min-w-8 px-1.5 text-[12px]" : "h-10 flex-1 text-[14px]"
              } ${on ? `${PRIO[n].solid} shadow-sm` : "bg-tint text-muted hover:bg-border/70"}`}
            >
              {compact ? n : `P${n}`}
            </button>
          );
        })}
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          onClick={() => onChange(null)}
          className={`rounded-xl font-semibold transition-colors ${compact ? "h-8 px-2 text-[11px]" : "h-10 px-3 text-[13px]"} ${
            value === null ? "bg-card text-text ring-1 ring-border" : "bg-tint text-faint hover:bg-border/70"
          }`}
        >
          Off
        </button>
      </div>
    </div>
  );
}

// ── Layout bits ──────────────────────────────────────────────────────────────

export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2 px-1">
      <h2 className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-faint">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
        {children}
      </h2>
      {right}
    </div>
  );
}

export function Meter({ pct, className = "bg-blue-500" }: { pct: number; className?: string }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-tint">
      <div className={`h-full rounded-full transition-all duration-500 ${className}`} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  );
}

/** A tick-box row: the text, an optional line under it, and a round tick. */
export function CheckRow({
  done,
  onToggle,
  children,
  detail,
  tag,
}: {
  done: boolean;
  onToggle: () => void;
  children: ReactNode;
  detail?: ReactNode;
  tag?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      onClick={onToggle}
      className="flex w-full items-start gap-3 border-b border-border px-3.5 py-3 text-left transition-colors last:border-b-0 hover:bg-tint"
    >
      <span
        aria-hidden
        className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
          done ? "border-emerald-600 bg-emerald-600 text-white" : "border-border bg-card"
        }`}
      >
        {done && <Check size={12} strokeWidth={3.5} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block text-[14px] font-medium leading-snug ${done ? "text-muted line-through decoration-border" : ""}`}>{children}</span>
        {detail && <span className="mt-0.5 block text-[12px] leading-snug text-muted">{detail}</span>}
      </span>
      {tag}
    </button>
  );
}

export function Box({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`overflow-hidden rounded-2xl border border-border bg-card ${className}`}>{children}</div>;
}

export function Chip({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center rounded-full bg-tint px-2 py-0.5 text-[11px] font-medium text-text ${className}`}>{children}</span>;
}

/** Copies text, and says so for a moment. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        } catch {
          // No clipboard (old browser, or not allowed): nothing to say.
        }
      }}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-[12px] font-semibold text-text transition-colors hover:bg-tint"
    >
      {copied ? <Check size={13} strokeWidth={3} /> : <Copy size={13} />}
      {copied ? "Copied" : label}
    </button>
  );
}

// ── Form bits ────────────────────────────────────────────────────────────────

export function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline,
  numeric,
  type = "text",
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  numeric?: boolean;
  type?: string;
  autoFocus?: boolean;
}) {
  const shared = "w-full rounded-xl border border-border bg-bg px-3 py-2.5 text-[16px]";
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-muted">{label}</span>
      {multiline ? (
        <textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={2} autoFocus={autoFocus} className={shared} />
      ) : (
        <input
          type={numeric ? "number" : type}
          inputMode={numeric ? "decimal" : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          className={shared}
        />
      )}
    </label>
  );
}

export type PickerOption = { value: string; label: string; group?: string };

export function Picker({
  label,
  value,
  onChange,
  options,
  empty,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: PickerOption[];
  empty?: string;
}) {
  const groups = [...new Set(options.map((o) => o.group ?? ""))];
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] text-muted">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="w-full rounded-xl border border-border bg-bg px-3 py-2.5 text-[16px]">
        {empty !== undefined && <option value="">{empty}</option>}
        {groups.map((g) =>
          g ? (
            <optgroup key={g} label={g}>
              {options
                .filter((o) => o.group === g)
                .map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
            </optgroup>
          ) : (
            options
              .filter((o) => !o.group)
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))
          )
        )}
      </select>
    </label>
  );
}

export function AddButton({ label, onClick, icon }: { label: string; onClick: () => void; icon?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border py-3 text-[14px] text-muted transition-colors hover:bg-card"
    >
      {icon ?? <Plus size={15} />} {label}
    </button>
  );
}

export function SaveCancel({ onSave, onCancel, saveLabel }: { onSave: () => void; onCancel: () => void; saveLabel: string }) {
  return (
    <div className="flex gap-2 pt-1">
      <button type="button" onClick={onSave} className="flex-1 rounded-xl py-2.5 text-[15px] font-medium text-white" style={{ background: "var(--good)" }}>
        {saveLabel}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="flex items-center justify-center rounded-xl border border-border px-4 py-2.5 text-[15px] text-muted"
        aria-label="Cancel"
      >
        <X size={16} />
      </button>
    </div>
  );
}
