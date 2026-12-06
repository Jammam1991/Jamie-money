"use client";
import { useState, useRef, useEffect } from "react";

export function OverflowMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function close(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-9 h-9 flex items-center justify-center rounded-xl border border-border bg-card text-muted hover:bg-surface transition-colors"
        aria-label="More options"
      >
        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
          <circle cx="4" cy="10" r="1.5" />
          <circle cx="10" cy="10" r="1.5" />
          <circle cx="16" cy="10" r="1.5" />
        </svg>
      </button>
      {open && (
        <div
          className="absolute right-0 top-full mt-1.5 w-52 bg-card border border-border rounded-2xl shadow-2xl z-30 overflow-hidden py-1.5"
          onClick={() => setOpen(false)}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function OverflowItem({ children, href, className = "" }: { children: React.ReactNode; href?: string; className?: string }) {
  const base = "flex items-center gap-3 w-full px-4 py-2.5 text-sm text-foreground hover:bg-surface transition-colors text-left";
  if (href) {
    return <a href={href} className={`${base} ${className}`}>{children}</a>;
  }
  return <div className={`${base} ${className}`}>{children}</div>;
}

export function OverflowDivider() {
  return <div className="h-px bg-border mx-3 my-1" />;
}
