"use client";

import { forwardRef } from "react";

// Shared look for the bottom-sheet category pickers (Personal quick sheet,
// Business quick sheet, split lines). One place for the header, the search
// field and the chips, so both sides read the same.

export function splitCategoryPath(c: string): { parent: string; leaf: string | null } {
  const i = c.indexOf(":");
  if (i < 0) return { parent: c.trim(), leaf: null };
  const leaf = c.slice(i + 1).split(":").map((s) => s.trim()).filter(Boolean).join(" › ");
  return { parent: c.slice(0, i).trim(), leaf: leaf || null };
}

export function SheetGrabber() {
  return (
    <div className="flex justify-center pt-2.5 pb-1 shrink-0">
      <div className="w-9 h-1 rounded-full bg-ring" aria-hidden="true" />
    </div>
  );
}

export function SheetHeader({
  title,
  subtitle,
  onClose,
}: {
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 pt-1 pb-3">
      <div className="min-w-0">
        <h2 className="text-[17px] font-semibold tracking-tight text-foreground leading-tight">{title}</h2>
        {subtitle && <div className="mt-0.5 text-[13px] text-faint truncate">{subtitle}</div>}
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="shrink-0 -mr-1 w-8 h-8 rounded-full bg-surface text-muted hover:text-foreground hover:bg-ring/60 flex items-center justify-center transition-colors"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.25} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}

export const SheetSearchInput = forwardRef<
  HTMLInputElement,
  { value: string; onChange: (v: string) => void; placeholder?: string }
>(function SheetSearchInput({ value, onChange, placeholder = "Search categories" }, ref) {
  return (
    <div className="relative">
      <svg
        className="absolute left-3.5 top-1/2 -translate-y-1/2 w-[18px] h-[18px] text-faint pointer-events-none"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="7" strokeWidth={2} />
        <path strokeLinecap="round" strokeWidth={2} d="M20 20l-3.5-3.5" />
      </svg>
      <input
        ref={ref}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-11 rounded-xl bg-surface pl-10 pr-10 text-base text-foreground placeholder:text-faint border border-transparent focus:outline-none focus:bg-card focus:border-ring focus:ring-4 focus:ring-[var(--accent-soft)] transition-colors"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-ring/70 text-card flex items-center justify-center"
        >
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  );
});

export function SheetSectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-4 mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-faint">{children}</p>
  );
}

// Compact two-line chip: the parent in small type over the name you tap.
// "suggested" gets the accent tint so the payee's own history stands out.
export function CategoryChip({
  path,
  label,
  onClick,
  disabled,
  variant = "default",
}: {
  path: string;
  // Override the split of `path`: `name` is the big line, `over` the small one.
  label?: { name: string; over?: string | null };
  onClick: () => void;
  disabled?: boolean;
  variant?: "default" | "suggested";
}) {
  const auto = splitCategoryPath(path);
  const parent = label ? (label.over || label.name) : auto.parent;
  const leaf = label ? (label.over ? label.name : null) : auto.leaf;
  const tone =
    variant === "suggested"
      ? "bg-[var(--accent-soft)] border-accent/25 hover:border-accent/50"
      : "bg-card border-border hover:border-ring hover:bg-surface/60";
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={path}
      className={`shrink-0 max-w-[15rem] text-left rounded-xl border px-3 py-2 shadow-sm active:scale-[0.97] disabled:opacity-50 transition ${tone}`}
    >
      {leaf ? (
        <>
          <span className="block text-[10.5px] leading-tight text-faint truncate">{parent}</span>
          <span className={`block text-sm font-semibold leading-snug truncate ${variant === "suggested" ? "text-accent" : "text-foreground"}`}>
            {leaf}
          </span>
        </>
      ) : (
        <span className={`block text-sm font-semibold leading-snug truncate py-[5px] ${variant === "suggested" ? "text-accent" : "text-foreground"}`}>
          {parent}
        </span>
      )}
    </button>
  );
}

// Horizontally scrolling chip row that bleeds to the sheet's edges.
export function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  );
}

export function CheckIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={`${className} shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
    </svg>
  );
}

// "Parent › Leaf" on one line, parent quieter.
export function CategoryPathText({ path }: { path: string }) {
  const { parent, leaf } = splitCategoryPath(path);
  if (!leaf) return <span>{parent}</span>;
  return (
    <span className="min-w-0 truncate">
      <span className="text-faint">{parent} › </span>
      <span>{leaf}</span>
    </span>
  );
}
