"use client";

import { useState } from "react";
import type { BudgetSectionRow } from "@/lib/budget-sections";

// Shared "custom section" UI reused by the Personal (BudgetClient) and
// Business (BusinessBudgetGrouped) budget pages: a compact per-row picker to
// assign a category into a section, a header strip for a section cluster
// (rename / reorder / delete), and an "+ Add section" control.

export function SectionPicker({
  sectionId,
  sections,
  onAssign,
}: {
  sectionId: string | null | undefined;
  sections: BudgetSectionRow[];
  onAssign: (sectionId: string | null) => void;
}) {
  if (sections.length === 0) return null;
  return (
    <select
      value={sectionId ?? ""}
      onChange={(e) => onAssign(e.target.value || null)}
      onClick={(e) => e.stopPropagation()}
      className="text-[10px] sm:text-[11px] bg-surface border border-border rounded px-1 py-0.5 text-faint hover:text-foreground focus:outline-none focus:ring-2 focus:ring-indigo-400 max-w-[7rem] sm:max-w-[9rem]"
      title="Move to section"
    >
      <option value="">Ungrouped</option>
      {sections.map((s) => (
        <option key={s.id} value={s.id}>{s.name}</option>
      ))}
    </select>
  );
}

export function SectionHeaderBar({
  section,
  subtotalLabel,
  canMoveUp,
  canMoveDown,
  onRename,
  onMove,
  onDelete,
}: {
  section: BudgetSectionRow;
  subtotalLabel?: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onRename: (name: string) => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(section.name);

  function save() {
    setEditing(false);
    const trimmed = value.trim();
    if (!trimmed || trimmed === section.name) { setValue(section.name); return; }
    onRename(trimmed);
  }

  function remove() {
    if (!confirm(`Remove section "${section.name}"? Categories inside will become ungrouped — nothing is deleted.`)) return;
    onDelete();
  }

  return (
    <div className="flex items-center gap-2 px-3 sm:px-4 py-1.5 bg-surface/60 border-y border-border">
      {editing ? (
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { setValue(section.name); setEditing(false); } }}
          className="text-xs font-semibold bg-card border border-accent/30 rounded px-1.5 py-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          autoFocus
        />
      ) : (
        <button
          onClick={() => { setValue(section.name); setEditing(true); }}
          className="text-xs font-semibold uppercase tracking-wide text-muted hover:text-accent transition-colors"
          title="Click to rename"
        >
          {section.name}
        </button>
      )}

      {subtotalLabel && <span className="text-[11px] text-faint tabular-nums">{subtotalLabel}</span>}

      <div className="ml-auto flex items-center gap-1">
        <button
          onClick={() => onMove(-1)}
          disabled={!canMoveUp}
          className="p-1 text-faint hover:text-foreground disabled:opacity-30 transition-colors"
          title="Move section up"
          aria-label="Move section up"
        >
          <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 8l4-4 4 4" /></svg>
        </button>
        <button
          onClick={() => onMove(1)}
          disabled={!canMoveDown}
          className="p-1 text-faint hover:text-foreground disabled:opacity-30 transition-colors"
          title="Move section down"
          aria-label="Move section down"
        >
          <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 4l4 4 4-4" /></svg>
        </button>
        <button
          onClick={remove}
          className="p-1 text-faint hover:text-neg transition-colors"
          title="Remove section"
          aria-label="Remove section"
        >
          <svg className="w-3 h-3" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M2 4h12M5 4V2h6v2M6 7v5M10 7v5M3 4l1 9h8l1-9" /></svg>
        </button>
      </div>
    </div>
  );
}

export function AddSectionForm({ onAdd }: { onAdd: (name: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  function submit() {
    const trimmed = name.trim();
    if (!trimmed) { setAdding(false); return; }
    onAdd(trimmed);
    setName("");
    setAdding(false);
  }

  if (!adding) {
    return (
      <button
        onClick={() => setAdding(true)}
        className="text-xs font-semibold text-accent hover:underline px-3 sm:px-4 py-1.5"
      >
        + Add section
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2 px-3 sm:px-4 py-1.5">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") submit(); if (e.key === "Escape") { setName(""); setAdding(false); } }}
        placeholder="Section name…"
        className="text-xs bg-card border border-border rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-400"
        autoFocus
      />
      <button onClick={submit} className="text-xs font-semibold text-accent hover:underline">Add</button>
      <button onClick={() => { setName(""); setAdding(false); }} className="text-xs text-faint hover:text-foreground">Cancel</button>
    </div>
  );
}
