"use client";

import { useEffect, type ReactNode } from "react";
import Link from "next/link";

interface Props {
  open: boolean;
  onClose: () => void;
  title?: string;
  resetHref: string;
  children: ReactNode;
}

export function TransactionFilterDrawer({
  open,
  onClose,
  title = "Filters",
  resetHref,
  children,
}: Props) {
  // Lock body scroll when open
  useEffect(() => {
    if (open) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  // Close on Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={`fixed inset-0 bg-black/60 z-[65] transition-opacity duration-200 ${
          open ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      />

      {/* Drawer panel — always in DOM, animates via transform */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`fixed bottom-0 left-0 right-0 lg:left-14 z-[70] flex flex-col bg-card rounded-t-2xl max-h-[90dvh] pb-[max(1rem,env(safe-area-inset-bottom))] transition-transform duration-300 ease-out ${
          open ? "translate-y-0" : "translate-y-full"
        }`}
      >
        {/* Drag handle */}
        <div className="flex justify-center pt-3 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-border" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 shrink-0 border-b border-border">
          <Link
            href={resetHref}
            className="text-sm font-medium text-rose-700 hover:text-rose-700 transition-colors"
          >
            Reset
          </Link>
          <span className="text-sm font-bold text-foreground">{title}</span>
          <button
            onClick={onClose}
            className="text-sm font-semibold text-blue-700 hover:text-blue-700 transition-colors"
          >
            Done
          </button>
        </div>

        {/* Scrollable content */}
        <div className="overflow-y-auto flex-1">{children}</div>
      </div>
    </>
  );
}
