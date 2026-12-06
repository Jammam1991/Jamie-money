"use client";
import { createContext, useContext, useState, type ReactNode } from "react";

type CollapseCtx = {
  forceOpen: boolean | null;
  collapseAll: () => void;
  expandAll: () => void;
};

const CollapseCtx = createContext<CollapseCtx>({
  forceOpen: null,
  collapseAll: () => {},
  expandAll: () => {},
});

export function AccountsCollapseProvider({ children }: { children: ReactNode }) {
  const [forceOpen, setForceOpen] = useState<boolean | null>(null);

  return (
    <CollapseCtx.Provider
      value={{
        forceOpen,
        collapseAll: () => setForceOpen(false),
        expandAll: () => setForceOpen(true),
      }}
    >
      {children}
    </CollapseCtx.Provider>
  );
}

export function useAccountsCollapse() {
  return useContext(CollapseCtx);
}

export function GlobalCollapseToggle() {
  const { forceOpen, collapseAll, expandAll } = useAccountsCollapse();
  const allCollapsed = forceOpen === false;

  return (
    <button
      onClick={allCollapsed ? expandAll : collapseAll}
      className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium text-muted shadow-sm hover:bg-surface hover:text-foreground transition-colors"
    >
      <span className="text-base leading-none font-light">{allCollapsed ? "+" : "−"}</span>
      {allCollapsed ? "Expand All" : "Collapse All"}
    </button>
  );
}