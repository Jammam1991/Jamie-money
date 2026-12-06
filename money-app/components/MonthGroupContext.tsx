"use client";
import { createContext, useContext, useState, useCallback, type ReactNode } from "react";

type MonthGroupCtx = {
  expandVersion: number;
  collapseVersion: number;
  expandAll: () => void;
  collapseAll: () => void;
};

const MonthGroupContext = createContext<MonthGroupCtx | null>(null);

export function MonthGroupProvider({ children }: { children: ReactNode }) {
  const [expandVersion, setExpandVersion] = useState(0);
  const [collapseVersion, setCollapseVersion] = useState(0);
  const expandAll = useCallback(() => setExpandVersion((v) => v + 1), []);
  const collapseAll = useCallback(() => setCollapseVersion((v) => v + 1), []);
  return (
    <MonthGroupContext.Provider value={{ expandVersion, collapseVersion, expandAll, collapseAll }}>
      {children}
    </MonthGroupContext.Provider>
  );
}

export function useMonthGroupContext() {
  return useContext(MonthGroupContext);
}

export function MonthGroupControls({ small }: { small?: boolean }) {
  const ctx = useMonthGroupContext();
  if (!ctx) return null;
  const cls = small
    ? "px-1.5 py-0.5 rounded text-[10px] font-medium text-muted hover:bg-surface"
    : "px-2 py-1 rounded text-xs font-medium text-muted hover:bg-surface";
  return (
    <div className="flex items-center gap-0.5 shrink-0">
      <button type="button" onClick={ctx.expandAll} className={cls} title="Expand all months">
        +All
      </button>
      <button type="button" onClick={ctx.collapseAll} className={cls} title="Collapse all months">
        −All
      </button>
    </div>
  );
}
