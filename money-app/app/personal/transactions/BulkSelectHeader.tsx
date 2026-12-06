"use client";

import { useBulkSelect } from "./BulkSelectContext";

// Select-all checkbox that sits in the column-header row, lined up above the
// per-row checkboxes. Only visible once selection mode is on (turned on from the
// toolbar checkbox button); hidden otherwise so it doesn't clutter the header.
export function BulkSelectHeader() {
  const { isSelecting, selectedIds, allCount, selectAll, clearAll } = useBulkSelect();

  if (!isSelecting) return null;

  // "All selected" means every loaded row is checked — not merely "≥1 checked",
  // otherwise the header checkbox clears the selection the moment one row is picked.
  const allSelected = allCount > 0 && selectedIds.size >= allCount;

  return (
    <button
      type="button"
      onClick={allSelected ? clearAll : selectAll}
      title={allSelected ? "Clear selection" : "Select all"}
      aria-label={allSelected ? "Clear selection" : "Select all"}
      className={`pointer-events-auto w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
        allSelected
          ? "bg-blue-600 border-blue-600 text-white"
          : "border-ring bg-card hover:border-blue-400"
      }`}
    >
      {allSelected && (
        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
        </svg>
      )}
    </button>
  );
}

export function SelectAllButton({ count }: { count: number }) {
  const { selectedIds, selectAllAndStart } = useBulkSelect();
  if (count === 0 || selectedIds.size >= count) return null;
  return (
    <button
      type="button"
      onClick={selectAllAndStart}
      className="pointer-events-auto px-1.5 py-0.5 rounded-md border border-accent/30 bg-accent/10 text-[10px] font-medium text-accent hover:bg-accent/10 transition-colors shrink-0"
    >
      Select all {count}
    </button>
  );
}

// The selection-mode toggle, as a row for the "..." overflow menu.
//
// This used to be a standalone icon button sitting immediately after the search
// field: a bare checkbox glyph, in exactly the spot a "confirm my search"
// control would occupy — which is how it got read. Inside the menu it carries a
// label and cannot be mistaken for one.
export function SelectMenuItem({ onChosen }: { onChosen?: () => void }) {
  const { isSelecting, selectedIds, startSelecting, stopSelecting } = useBulkSelect();
  const selected = selectedIds.size;

  return (
    <button
      type="button"
      onClick={() => {
        if (isSelecting) stopSelecting();
        else startSelecting();
        onChosen?.();
      }}
      className={`w-full text-left flex items-center gap-2 px-3 py-2.5 text-sm font-medium transition-colors ${
        isSelecting ? "bg-accent/10 text-accent" : "text-foreground hover:bg-surface"
      }`}
      aria-pressed={isSelecting}
    >
      <svg
        className="w-3.5 h-3.5 shrink-0"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="3" y="3" width="14" height="14" rx="3" />
        <path d="M6.5 10l2.5 2.5L14 7" />
      </svg>
      {isSelecting ? "Exit selection" : "Select transactions"}
      {selected > 0 && <span className="ml-auto text-xs text-faint">{selected}</span>}
    </button>
  );
}

export function BulkSelectToggleButton() {
  const { isSelecting, selectedIds, startSelecting, stopSelecting } = useBulkSelect();

  if (!isSelecting) {
    return (
      <button
        type="button"
        onClick={startSelecting}
        className="pointer-events-auto px-1.5 py-0.5 rounded-md border border-border bg-card text-[10px] font-medium text-muted hover:bg-surface transition-colors shrink-0"
      >
        Select
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={stopSelecting}
      className="pointer-events-auto px-1.5 py-0.5 rounded-md border border-accent/30 bg-accent/10 text-[10px] font-medium text-accent hover:bg-accent/10 transition-colors shrink-0"
    >
      {selectedIds.size > 0 ? `${selectedIds.size} selected · Done` : "Done"}
    </button>
  );
}