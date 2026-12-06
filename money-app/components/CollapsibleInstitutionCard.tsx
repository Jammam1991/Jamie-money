"use client";
import { useState, useEffect } from "react";
import type React from "react";
import { useAccountsCollapse } from "@/components/AccountsCollapseContext";

export function CollapsibleInstitutionCard({
  header,
  mobileActions,
  children,
}: {
  header: React.ReactNode;
  mobileActions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const { forceOpen } = useAccountsCollapse();

  useEffect(() => {
    if (forceOpen !== null) setOpen(forceOpen);
  }, [forceOpen]);

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-border">
        <div className="flex items-start gap-3">
          {header}
          <button
            onClick={() => setOpen((v) => !v)}
            className="w-7 h-7 rounded-full flex items-center justify-center text-faint hover:text-muted hover:bg-surface transition-colors shrink-0 text-lg font-light leading-none mt-0.5"
            aria-label={open ? "Collapse accounts" : "Expand accounts"}
          >
            {open ? "−" : "+"}
          </button>
        </div>
        {mobileActions && (
          <div className="sm:hidden mt-3 flex items-center justify-end flex-wrap gap-x-3 gap-y-1">
            {mobileActions}
          </div>
        )}
      </div>
      {open && children}
    </div>
  );
}