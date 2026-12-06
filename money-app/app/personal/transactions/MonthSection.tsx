"use client";
import { useState, useEffect, type ReactNode } from "react";
import { useMonthGroupContext } from "@/components/MonthGroupContext";

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function MonthSection({
  label,
  total,
  initialCollapsed,
  children,
}: {
  label: string;
  total: number;
  initialCollapsed: boolean;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const ctx = useMonthGroupContext();
  const expandVersion = ctx?.expandVersion ?? 0;
  const collapseVersion = ctx?.collapseVersion ?? 0;
  useEffect(() => { if (expandVersion > 0) setCollapsed(false); }, [expandVersion]);
  useEffect(() => { if (collapseVersion > 0) setCollapsed(true); }, [collapseVersion]);
  return (
    <div>
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        aria-expanded={!collapsed}
        className="w-full px-4 py-2 bg-surface border-t border-b border-border flex items-center justify-between hover:bg-surface active:bg-surface transition-colors text-left"
      >
        <div className="flex items-center gap-1.5">
          <svg
            className={`w-3 h-3 text-faint transition-transform ${collapsed ? "" : "rotate-90"}`}
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="4,2 8,6 4,10" />
          </svg>
          <p className="text-xs font-semibold text-muted uppercase tracking-wide">{label}</p>
        </div>
        <p className={`text-xs font-bold tabular-nums ${total >= 0 ? "text-pos" : "text-neg"}`}>
          {total >= 0 ? "+" : "-"}${fmt(Math.abs(total))}
        </p>
      </button>
      {!collapsed && <div className="divide-y divide-border">{children}</div>}
    </div>
  );
}