"use client";

// The "+" controls every category picker shares (Business bank feed, Personal
// popup, quick sheet, split lines), so making a new category looks the same
// on both sides. Each side brings its own form, since a business category is
// a chart-of-accounts row and a personal one is just a "Parent:Sub" name.

export function PlusIcon({ className = "w-3.5 h-3.5" }: { className?: string }) {
  return (
    <svg className={`${className} shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
    </svg>
  );
}

// Small "+" at the end of a category row: add a new category under that one.
// Shown on hover with a mouse; always shown on a touch screen, which has no hover.
export function AddUnderButton({
  parentPath,
  onStart,
  className = "",
}: {
  parentPath: string;
  onStart: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); onStart(); }}
      title={`Add a category under ${parentPath}`}
      aria-label={`Add a category under ${parentPath}`}
      className={`shrink-0 -my-1 w-6 h-6 flex items-center justify-center rounded-md text-faint hover:text-accent hover:bg-accent/15 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 ${className}`}
    >
      <PlusIcon />
    </button>
  );
}

// The line pinned to the bottom of a picker's list that opens the form.
export function NewCategoryRow({
  label = "New category",
  onStart,
  className = "px-3 py-2 text-sm",
}: {
  label?: string;
  onStart: () => void;
  className?: string;
}) {
  return (
    <div className="sticky bottom-0 border-t border-border bg-card">
      <button
        type="button"
        onMouseDown={(e) => { e.preventDefault(); onStart(); }}
        className={`w-full text-left font-medium text-pos hover:bg-pos/10 flex items-center gap-1.5 truncate ${className}`}
      >
        <PlusIcon />
        <span className="truncate">{label}</span>
      </button>
    </div>
  );
}
