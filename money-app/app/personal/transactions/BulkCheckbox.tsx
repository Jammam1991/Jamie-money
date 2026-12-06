"use client";

import { useBulkSelect } from "./BulkSelectContext";

export function BulkCheckbox({ id }: { id: string }) {
  const { isSelecting, selectedIds, toggleId } = useBulkSelect();

  if (!isSelecting) return null;

  const checked = selectedIds.has(id);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleId(id);
      }}
      aria-label={checked ? "Deselect" : "Select"}
      className={`pointer-events-auto w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition-colors ${
        checked
          ? "bg-blue-600 border-blue-600 text-white"
          : "border-ring bg-card hover:border-blue-400"
      }`}
    >
      {checked && (
        <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
        </svg>
      )}
    </button>
  );
}