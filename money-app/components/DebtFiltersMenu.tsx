"use client";

import { useEffect, useRef } from "react";

/**
 * One "Filters" button for the debt pages, holding the who-to-show chips and
 * the Include cars / Include TD Bank loans switches that used to sit in two
 * rows across the top of the page.
 *
 * A native <details>, so a tap opens it on an iPhone even before the page has
 * finished loading. It stays open while you flip switches inside it (each one
 * reloads the page's figures) and closes on a tap anywhere outside.
 */
export function DebtFiltersMenu({
  activeCount,
  align = "auto",
  compact = false,
  children,
}: {
  /** How many filters differ from the default view; shown as a badge. */
  activeCount: number;
  /** "right": the panel always opens leftward from the button's right edge —
   *  for a button that sits at the far right of a row, on phones too. */
  align?: "auto" | "right";
  /** Same height as the small header buttons beside it (date filter, AI). */
  compact?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      const el = ref.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  return (
    <details ref={ref} className="relative group">
      <summary className={`list-none [&::-webkit-details-marker]:hidden inline-flex items-center gap-1.5 rounded-lg border border-border bg-card ${compact ? "px-3 py-1.5" : "px-4 py-2"} text-sm font-semibold text-foreground shadow-sm cursor-pointer select-none hover:bg-surface transition-colors`}>
        <svg className="w-4 h-4 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5h18M6 12h12M10 19h4" />
        </svg>
        Filters
        {activeCount > 0 && (
          <span className="rounded-full bg-accent text-white px-1.5 text-[10px] leading-4">{activeCount}</span>
        )}
        <svg className="w-3 h-3 text-muted transition-transform group-open:rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </summary>
      <div className={`absolute ${align === "right" ? "right-0" : "left-0 sm:left-auto sm:right-0"} z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-card shadow-lg p-3 space-y-3`}>
        {children}
      </div>
    </details>
  );
}

/** A labelled group inside the Filters menu. */
export function DebtFiltersSection({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}
