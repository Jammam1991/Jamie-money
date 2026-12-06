"use client";

import { useRef, useState } from "react";
import { saveRecurringLabel } from "@/app/personal/recurring/actions";
import type { RecurringSide } from "@/lib/recurring-side";

export function RecurringNameCell({
  recurringKey,
  side = "personal",
  originalName,
  label,
  expanded,
  onToggle,
}: {
  recurringKey: string;
  /** Which side's name this is; each side keeps its own (lib/recurring-side.ts). */
  side?: RecurringSide;
  originalName: string;
  label: string | null;
  /** When provided, the name acts as a disclosure toggle (inline accordion)
   *  instead of navigating — the row expands its details in place. */
  expanded?: boolean;
  onToggle?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(label ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Prevent double-commit when Enter key triggers blur
  const committedRef = useRef(false);

  function startEdit() {
    setValue(label ?? "");
    setError(null);
    committedRef.current = false;
    setEditing(true);
  }

  async function commit() {
    if (committedRef.current || saving) return;
    committedRef.current = true;
    setSaving(true);
    const result = await saveRecurringLabel(recurringKey, value, side);
    setSaving(false);
    if (!result.ok) {
      setError(result.message ?? "Failed to save");
      committedRef.current = false;
      return;
    }
    setEditing(false);
  }

  function cancel() {
    committedRef.current = true; // prevent blur from committing
    setValue(label ?? "");
    setError(null);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="min-w-[140px]">
        <div className="flex items-center gap-1">
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); commit(); }
              if (e.key === "Escape") cancel();
            }}
            onBlur={commit}
            placeholder={originalName}
            disabled={saving}
            className="flex-1 min-w-0 text-sm font-medium text-foreground bg-accent/10 border border-accent/30 rounded-md px-2 py-0.5 outline-none focus:ring-2 focus:ring-indigo-400/40 disabled:opacity-60"
          />
          {saving && (
            <svg className="w-3.5 h-3.5 text-accent animate-spin shrink-0" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4l3-3-3-3v4a8 8 0 00-8 8h4z" />
            </svg>
          )}
        </div>
        {error && <p className="text-[10px] text-neg mt-0.5">{error}</p>}
        {!error && (
          <p className="text-[10px] text-faint mt-0.5 truncate" title={originalName}>
            {originalName}
          </p>
        )}
      </div>
    );
  }

  // Disclosure mode: clicking the name (or its chevron) expands the row's
  // details inline rather than navigating to a detail page.
  if (onToggle) {
    return (
      <div className="group min-w-0">
        <div className="flex items-start gap-1 min-w-0">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={expanded ? "Hide details" : "Show details"}
            className="shrink-0 mt-0.5 text-faint hover:text-accent"
          >
            <svg className={`w-3.5 h-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          <button
            type="button"
            onClick={onToggle}
            className={`text-left font-medium text-foreground hover:text-accent transition-colors min-w-0 flex-1 leading-snug ${expanded ? "" : "line-clamp-2"}`}
          >
            {label || originalName}
          </button>
          <button
            type="button"
            onClick={startEdit}
            className="shrink-0 mt-0.5 opacity-0 group-hover:opacity-100 transition-opacity text-faint hover:text-accent"
            aria-label="Rename"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
            </svg>
          </button>
        </div>
        {label && label !== originalName && (
          <p className={`text-[10px] text-faint ${expanded ? "" : "truncate"}`}>
            {originalName}
          </p>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startEdit}
      className="group text-left w-full min-w-0"
      title={label || originalName}
    >
      <span className="block truncate font-medium text-foreground group-hover:text-accent transition-colors">
        {label || originalName}
      </span>
      {label && label !== originalName && (
        <p className="text-[10px] text-faint truncate" title={originalName}>
          {originalName}
        </p>
      )}
      {!label && (
        <span className="ml-1.5 opacity-0 group-hover:opacity-100 transition-opacity text-[10px] text-accent">
          rename
        </span>
      )}
    </button>
  );
}