"use client";

import { useState } from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { groupRowsBySection, type BudgetSectionRow } from "@/lib/budget-sections";
import { SectionPicker, SectionHeaderBar } from "./BudgetSectionControls";

// A touch-friendly "Edit mode" list for the mobile budget: drag to reorder
// within a section, tap the name to rename, tap the amount to edit, trash to
// remove, a section dropdown to move between folders, plus an add row at the
// bottom. Rendered only on mobile (`sm:hidden`) — the desktop grid keeps its
// own inline editing.

export type EditorRow = { category: string; budgeted: number; hasEntry: boolean; sectionId?: string | null };

function fmt(n: number) {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function GripIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
      <circle cx="4" cy="3" r="1.3" /><circle cx="10" cy="3" r="1.3" />
      <circle cx="4" cy="7" r="1.3" /><circle cx="10" cy="7" r="1.3" />
      <circle cx="4" cy="11" r="1.3" /><circle cx="10" cy="11" r="1.3" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M2 4h12M5 4V2h6v2M6 7v5M10 7v5M3 4l1 9h8l1-9" />
    </svg>
  );
}

function SortableEditRow({
  row,
  sections,
  onAmount,
  onDelete,
  onRename,
  onAssignSection,
}: {
  row: EditorRow;
  sections: BudgetSectionRow[];
  onAmount: (category: string, amount: number) => Promise<void>;
  onDelete: (category: string) => Promise<void>;
  onRename: (oldName: string, newName: string) => Promise<void>;
  onAssignSection: (category: string, sectionId: string | null) => Promise<void>;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.category });
  const [editingName, setEditingName] = useState(false);
  const [nameVal, setNameVal] = useState(row.category);
  const [editingAmt, setEditingAmt] = useState(false);
  const [amtVal, setAmtVal] = useState(String(row.budgeted || ""));
  const [busy, setBusy] = useState(false);

  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 };

  async function saveName() {
    const nn = nameVal.trim();
    setEditingName(false);
    if (!nn || nn === row.category) { setNameVal(row.category); return; }
    setBusy(true);
    await onRename(row.category, nn);
    setBusy(false);
  }

  async function saveAmt() {
    setEditingAmt(false);
    const amt = parseFloat(amtVal.replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(amt) || amt < 0) { setAmtVal(String(row.budgeted || "")); return; }
    setBusy(true);
    await onAmount(row.category, amt);
    setBusy(false);
  }

  return (
    <div ref={setNodeRef} style={style} className="flex flex-col gap-1 px-2 py-2 border-b border-border bg-card last:border-b-0">
      <div className="flex items-center gap-1">
        <button
          {...attributes}
          {...listeners}
          className="touch-none shrink-0 p-1.5 text-faint cursor-grab active:cursor-grabbing"
          aria-label="Drag to reorder"
        >
          <GripIcon />
        </button>

        {editingName ? (
          <input
            value={nameVal}
            onChange={(e) => setNameVal(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => { if (e.key === "Enter") saveName(); if (e.key === "Escape") { setNameVal(row.category); setEditingName(false); } }}
            className="flex-1 min-w-0 text-sm bg-surface border border-accent/30 rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-400"
            autoFocus disabled={busy}
          />
        ) : (
          <button
            onClick={() => { setEditingName(true); setNameVal(row.category); }}
            className="flex-1 min-w-0 text-left text-sm text-foreground truncate"
            title="Tap to rename"
          >
            {row.category}
          </button>
        )}

        {editingAmt ? (
          <input
            type="number" min="0" step="10" inputMode="decimal"
            value={amtVal}
            onChange={(e) => setAmtVal(e.target.value)}
            onBlur={saveAmt}
            onKeyDown={(e) => { if (e.key === "Enter") saveAmt(); if (e.key === "Escape") { setAmtVal(String(row.budgeted || "")); setEditingAmt(false); } }}
            className="w-24 shrink-0 text-right text-sm tabular-nums bg-surface border border-accent/30 rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-400"
            autoFocus disabled={busy}
          />
        ) : (
          <button
            onClick={() => { setEditingAmt(true); setAmtVal(String(row.budgeted || "")); }}
            className={`w-24 shrink-0 text-right text-sm tabular-nums font-medium ${row.budgeted > 0 ? "text-foreground" : "text-accent"}`}
            title="Tap to edit amount"
          >
            {row.budgeted > 0 ? fmt(row.budgeted) : "Set"}
          </button>
        )}

        <button
          onClick={() => onDelete(row.category)}
          className="shrink-0 p-1.5 text-faint hover:text-neg transition-colors disabled:opacity-40"
          aria-label="Remove budget"
          disabled={busy || !row.hasEntry}
        >
          <TrashIcon />
        </button>
      </div>
      {sections.length > 0 && (
        <div className="flex items-center gap-1.5 pl-8">
          <span className="text-[10px] text-faint uppercase tracking-wider font-semibold">Section</span>
          <SectionPicker
            sectionId={row.sectionId}
            sections={sections}
            onAssign={(sectionId) => onAssignSection(row.category, sectionId)}
          />
        </div>
      )}
    </div>
  );
}

export function MobileBudgetEditor({
  rows,
  allCategories,
  sections = [],
  onAmount,
  onDelete,
  onRename,
  onReorder,
  onAdd,
  onAssignSection,
  onRenameSection,
  onMoveSection,
  onDeleteSection,
}: {
  rows: EditorRow[];
  allCategories: string[];
  sections?: BudgetSectionRow[];
  onAmount: (category: string, amount: number) => Promise<void>;
  onDelete: (category: string) => Promise<void>;
  onRename: (oldName: string, newName: string) => Promise<void>;
  onReorder: (orderedCategories: string[]) => void;
  onAdd: (category: string, amount: number) => Promise<void>;
  onAssignSection?: (category: string, sectionId: string | null) => Promise<void>;
  onRenameSection?: (id: string, name: string) => Promise<void>;
  onMoveSection?: (id: string, dir: -1 | 1) => Promise<void>;
  onDeleteSection?: (id: string) => Promise<void>;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 6 } }),
  );
  const [addCat, setAddCat] = useState("");
  const [addAmt, setAddAmt] = useState("");
  const [adding, setAdding] = useState(false);

  const unbudgeted = allCategories.filter((c) => !rows.find((r) => r.category === c && r.hasEntry));
  const orderedSections = [...sections].sort((a, b) => a.sortOrder - b.sortOrder);
  const clusters = groupRowsBySection(rows, sections);

  function handleDragEndForCluster(clusterRows: EditorRow[]) {
    return (e: DragEndEvent) => {
      const { active, over } = e;
      if (!over || active.id === over.id) return;
      const items = clusterRows.map((r) => r.category);
      const oldI = items.indexOf(String(active.id));
      const newI = items.indexOf(String(over.id));
      if (oldI < 0 || newI < 0) return;
      const reordered = arrayMove(clusterRows, oldI, newI);
      // Rebuild the full flat order: every other cluster's rows keep their
      // existing relative order; the dragged cluster's rows are replaced with
      // the reordered slice, in place.
      const reorderedCats = new Set(clusterRows.map((r) => r.category));
      const reorderedQueue = reordered.map((r) => r.category);
      let qi = 0;
      const finalFlat = rows.map((r) => (reorderedCats.has(r.category) ? reorderedQueue[qi++] : r.category));
      onReorder(finalFlat);
    };
  }

  async function submitAdd() {
    const amt = parseFloat(addAmt);
    if (!addCat || !Number.isFinite(amt) || amt < 0) return;
    setAdding(true);
    await onAdd(addCat, amt);
    setAdding(false);
    setAddCat("");
    setAddAmt("");
  }

  return (
    <div className="sm:hidden">
      {clusters.map((cluster, ci) => {
        const clusterRows = cluster.rows;
        const idx = cluster.section ? orderedSections.findIndex((s) => s.id === cluster.section!.id) : -1;
        return (
          <div key={cluster.section?.id ?? `ungrouped-${ci}`}>
            {cluster.section && (
              <SectionHeaderBar
                section={cluster.section}
                subtotalLabel={fmt(clusterRows.reduce((s, r) => s + r.budgeted, 0))}
                canMoveUp={idx > 0}
                canMoveDown={idx >= 0 && idx < orderedSections.length - 1}
                onRename={(name) => onRenameSection?.(cluster.section!.id, name)}
                onMove={(dir) => onMoveSection?.(cluster.section!.id, dir)}
                onDelete={() => onDeleteSection?.(cluster.section!.id)}
              />
            )}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEndForCluster(clusterRows)}>
              <SortableContext items={clusterRows.map((r) => r.category)} strategy={verticalListSortingStrategy}>
                {clusterRows.map((r) => (
                  <SortableEditRow
                    key={r.category}
                    row={r}
                    sections={sections}
                    onAmount={onAmount}
                    onDelete={onDelete}
                    onRename={onRename}
                    onAssignSection={onAssignSection ?? (async () => {})}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </div>
        );
      })}

      <div className="flex items-center gap-2 px-2 py-2.5 bg-surface/40">
        <select
          value={addCat}
          onChange={(e) => setAddCat(e.target.value)}
          className="flex-1 min-w-0 text-sm bg-card border border-border rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
        >
          <option value="">Add category…</option>
          {unbudgeted.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <div className="relative w-24 shrink-0">
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-faint text-sm">$</span>
          <input
            type="number" min="0" step="10" inputMode="decimal"
            value={addAmt}
            onChange={(e) => setAddAmt(e.target.value)}
            placeholder="0"
            className="w-full text-sm bg-card border border-border rounded pl-5 pr-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
        </div>
        <button
          onClick={submitAdd}
          disabled={adding || !addCat || !addAmt}
          className="shrink-0 px-3 py-1.5 text-sm font-semibold bg-indigo-600 text-white rounded disabled:opacity-40"
        >
          {adding ? "…" : "Add"}
        </button>
      </div>
    </div>
  );
}
