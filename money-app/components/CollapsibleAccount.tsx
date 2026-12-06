"use client";

import { useEffect, useState, type ReactNode } from "react";

/**
 * Collapsible account section. The header (name + status) is a clickable
 * toggle that shows/hides the transaction body. Open/closed state persists
 * in localStorage per account so it survives reloads. The right-side actions
 * (balance + hide button) sit outside the toggle so clicking them never
 * expands/collapses the section.
 */
export function CollapsibleAccount({
  storageKey,
  header,
  actions,
  children,
  defaultCollapsed = false,
}: {
  storageKey: string;
  header: ReactNode;
  actions: ReactNode;
  children: ReactNode;
  defaultCollapsed?: boolean;
}) {
  const lsKey = `cf-collapsed|${storageKey}`;
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  // Read persisted state after mount (avoids SSR hydration mismatch). Falls
  // back to defaultCollapsed when nothing's been stored yet.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(lsKey);
      if (stored !== null) setCollapsed(stored === "1");
    } catch {
      /* ignore */
    }
  }, [lsKey]);

  function toggle() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(lsKey, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  return (
    <section>
      <div className="flex items-start justify-between mb-3 gap-4">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          className="flex items-start gap-2 min-w-0 text-left group/hd"
        >
          <svg
            viewBox="0 0 20 20"
            fill="currentColor"
            className={`w-4 h-4 mt-1 shrink-0 text-faint group-hover/hd:text-muted transition-transform ${collapsed ? "-rotate-90" : ""}`}
          >
            <path
              fillRule="evenodd"
              d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
              clipRule="evenodd"
            />
          </svg>
          <div className="min-w-0">{header}</div>
        </button>
        <div className="flex items-center gap-3 shrink-0">{actions}</div>
      </div>

      {!collapsed && children}
    </section>
  );
}
