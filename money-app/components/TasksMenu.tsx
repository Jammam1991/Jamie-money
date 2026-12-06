"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { takeEarlyTap } from "@/lib/early-tap";

// The top bar's checklist button: a small menu of the planning pages and Email.
// Each item is a real link (iPhone taps need one), and they all carry `query`
// so the page opens on the side you were looking at.
const ITEMS = [
  {
    label: "Calendar",
    href: "/projects/calendar",
    color: "#b7791f",
    icon: "M8 3v3M16 3v3M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z",
  },
  {
    label: "Tasks",
    href: "/projects/tasks",
    color: "#2f6f4e",
    icon: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  },
  {
    label: "Projects",
    href: "/projects",
    color: "#6b3fa0",
    icon: "M4 5h6v14H4zM14 5h6v8h-6z",
  },
];

export function TasksMenu({ query }: { query: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Where the menu opens, in viewport px. The menu is portaled to <body>:
  // the top bar is a z-40 stacking context, so anything rendered inside it —
  // even at z-[200] — sat UNDER the page's own sticky headers (z-50 on
  // Transactions), and the menu opened hidden behind the page.
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  function placeFrom(el: HTMLElement) {
    const r = el.getBoundingClientRect();
    setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  }
  const pathname = usePathname();
  const buttonRef = useRef<HTMLButtonElement>(null);

  // A tap that landed before the page's JavaScript was up (lib/early-tap.ts).
  useEffect(() => {
    if (!takeEarlyTap("tasks-menu") || !buttonRef.current) return;
    placeFrom(buttonRef.current);
    setOpen(true);
  }, []);
  const onBoard = pathname === "/projects" || pathname.startsWith("/projects/calendar") || pathname.startsWith("/projects/tasks");

  // Close on a tap outside, on Escape, and once a page has been picked.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    // Only a real width change (turning the phone) moves the button. iOS also
    // fires resize while the page settles after a fresh load — right after
    // sign-in that closed the menu the instant it opened.
    const startWidth = window.innerWidth;
    const onResize = () => { if (window.innerWidth !== startWidth) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
  }

  return (
    <div ref={ref} className="relative">
      <button
        ref={buttonRef}
        type="button"
        data-early-tap="tasks-menu"
        onClick={(e) => {
          placeFrom(e.currentTarget);
          setOpen((v) => !v);
        }}
        title="Calendar, Tasks, Projects & Email"
        aria-label="Calendar, Tasks, Projects & Email"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`p-2 rounded-md transition-colors hover:bg-surface ${open ? "bg-surface" : ""}`}
        style={{ color: onBoard ? "var(--foreground)" : "var(--sidebar-muted)" }}
      >
        {/* checklist */}
        <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" xmlns="http://www.w3.org/2000/svg">
          <path d="M3.5 5.5l1.5 1.5 3-3M3.5 12.5l1.5 1.5 3-3M3.5 19.5l1.5 1.5 3-3M11 6h10M11 13h10M11 20h10" />
        </svg>
      </button>

      {open && pos && createPortal(
        <div
          ref={panelRef}
          role="menu"
          aria-label="Calendar, Tasks, Projects & Email"
          className="fixed z-[200] w-48 rounded-xl shadow-2xl overflow-hidden py-1"
          style={{ top: pos.top, right: pos.right, background: "var(--sidebar-bg)", border: "1px solid var(--sidebar-border)" }}
        >
          {ITEMS.map((it) => {
            const here = pathname === it.href;
            return (
              <Link
                key={it.href}
                href={`${it.href}${query}`}
                role="menuitem"
                aria-current={here ? "page" : undefined}
                onClick={() => setOpen(false)}
                className="flex items-center gap-3 px-3 py-2.5 text-sm font-medium transition-colors hover:bg-surface"
                style={{ color: "var(--sidebar-text)" }}
              >
                <span
                  className="h-7 w-7 shrink-0 rounded-lg flex items-center justify-center"
                  style={{ background: `color-mix(in srgb, ${it.color} 18%, transparent)`, color: it.color }}
                  aria-hidden="true"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d={it.icon} /></svg>
                </span>
                <span className={here ? "font-bold" : undefined}>{it.label}</span>
              </Link>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
}
