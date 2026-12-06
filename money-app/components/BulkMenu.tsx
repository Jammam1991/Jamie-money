"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Small building blocks for the bulk-action bars on the Personal and Business
 * transaction lists. Both bars used to lay every action out as its own chip
 * (13+ buttons wrapping over three rows). These collapse that into a couple of
 * drop-downs so the bar stays one short line.
 */

export function BulkMenu({
  label,
  tone = "neutral",
  disabled,
  width = "w-60",
  align = "left",
  open,
  onOpenChange,
  children,
}: {
  label: string;
  tone?: "neutral" | "accent";
  disabled?: boolean;
  width?: string;
  /** Which edge of the button the panel hangs from — "right" keeps wide menus on screen. */
  align?: "left" | "right";
  /** Controlled open state — lets a bar close its other menu when one opens. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: (close: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onOpenChange(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onOpenChange(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClickOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  const toneCls =
    tone === "accent"
      ? "bg-accent/10 text-accent border-accent/30 hover:bg-accent/20"
      : "bg-card text-foreground border-border hover:bg-surface";

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border font-medium disabled:opacity-50 ${toneCls}`}
      >
        {label}
        <svg
          className={`w-3 h-3 transition-transform ${open ? "rotate-180" : ""}`}
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12l5-5 5 5" />
        </svg>
      </button>

      {open && (
        <div
          role="menu"
          className={`absolute bottom-full mb-1.5 ${align === "right" ? "right-0" : "left-0"} bg-card border border-border rounded-xl shadow-xl ${width} max-w-[calc(100vw-1.5rem)] max-h-[60vh] overflow-hidden flex flex-col z-10`}
        >
          {children(() => onOpenChange(false))}
        </div>
      )}
    </div>
  );
}

export function BulkMenuSection({ label }: { label: string }) {
  return (
    <div className="px-3 pt-2 pb-1 text-[9px] font-semibold uppercase tracking-wide text-faint">
      {label}
    </div>
  );
}

export function BulkMenuItem({
  onClick,
  disabled,
  danger,
  submenu,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Shows a › chevron — the item opens another panel instead of acting. */
  submenu?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`w-full flex items-center justify-between gap-2 text-left px-3 py-2 text-[12px] font-medium transition-colors disabled:opacity-40 ${
        danger ? "text-neg hover:bg-neg/10" : "text-foreground hover:bg-surface"
      }`}
    >
      <span>{children}</span>
      {submenu && (
        <svg className="w-3 h-3 shrink-0 text-faint" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8 5l5 5-5 5" />
        </svg>
      )}
    </button>
  );
}

export function BulkMenuDivider() {
  return <div className="h-px bg-border my-1" />;
}

/** Back header for a drilled-down panel inside a BulkMenu. */
export function BulkMenuBack({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <button
      type="button"
      onClick={onBack}
      className="w-full flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold text-muted hover:text-foreground border-b border-border shrink-0"
    >
      <svg className="w-3 h-3" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 5l-5 5 5 5" />
      </svg>
      {label}
    </button>
  );
}

/**
 * Row of small chips inside a menu — used for the three confidence levels plus
 * Clear, which read better side by side than as four stacked menu rows.
 */
export function BulkMenuChipRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-1 px-3 pb-2 pt-0.5">{children}</div>;
}

export function BulkMenuChip({
  onClick,
  disabled,
  className = "",
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`px-2 py-1 rounded-md border text-[11px] font-medium disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}
