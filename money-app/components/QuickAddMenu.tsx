"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { takeEarlyTap } from "@/lib/early-tap";

/** Fired on window when the + is tapped on a page that can open the sheet
 *  itself (detail: "task" | "event") — no page load, nothing in the URL. */
export const QUICK_ADD_EVENT = "moneyapp:quick-add";

// Calendar / Tasks / Projects all run the board, which can open New Task;
// only the calendar view can open New event.
const BOARD = ["/projects", "/projects/tasks", "/projects/calendar"];

const ITEMS = [
  {
    kind: "task" as const,
    label: "New task",
    href: "/projects/tasks",
    color: "#2f6f4e",
    icon: "M9 11l3 3 8-8M20 12v6a2 2 0 01-2 2H6a2 2 0 01-2-2V6a2 2 0 012-2h9",
    here: (p: string) => BOARD.includes(p),
  },
  {
    kind: "event" as const,
    label: "New event",
    href: "/projects/calendar",
    color: "#b7791f",
    icon: "M8 3v3M16 3v3M4 9h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1zM12 12v5M9.5 14.5h5",
    here: (p: string) => p === "/projects/calendar",
  },
];

/** The sparkle the top bar's Ask Claude button uses. */
const CLAUDE_MARK = "M12 1.5a1.06 1.06 0 0 1 1.025.787l1.572 5.886 5.886 1.572a1.06 1.06 0 0 1 0 2.05l-5.886 1.572-1.572 5.886a1.06 1.06 0 0 1-2.05 0l-1.572-5.886-5.886-1.572a1.06 1.06 0 0 1 0-2.05l5.886-1.572 1.572-5.886A1.06 1.06 0 0 1 12 1.5zm6.5 11.75a.6.6 0 0 1 .576.424l.674 2.525 2.525.674a.6.6 0 0 1 0 1.154l-2.525.674-.674 2.525a.6.6 0 0 1-1.154 0l-.674-2.525-2.525-.674a.6.6 0 0 1 0-1.154l2.525-.674.674-2.525a.6.6 0 0 1 .578-.424z";

// The top bar's +: add a task or a calendar event from any page. Each item is
// a real link (iPhone taps need one) to the page with ?new=…; on a page that
// can open the sheet itself it skips the page load and just opens it.
// "Add with Claude" opens Ask Claude instead, to just say it ("dentist
// Tuesday at 2", "remind me to pay the plumber Friday").
export function QuickAddMenu({ query, onAsk }: { query: string; onAsk?: () => void }) {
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
    if (!takeEarlyTap("quick-add") || !buttonRef.current) return;
    placeFrom(buttonRef.current);
    setOpen(true);
  }, []);

  // Close on a tap outside, on Escape, and when the page changes.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    // Only a real width change (turning the phone) moves the button. iOS also
    // fires resize while the page settles after a fresh load — right after
    // sign-in that closed the menu the instant it opened.
    const startWidth = window.innerWidth;
    const onResize = () => { if (window.innerWidth !== startWidth) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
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
        data-early-tap="quick-add"
        onClick={(e) => {
          placeFrom(e.currentTarget);
          setOpen((v) => !v);
        }}
        title="New task or event"
        aria-label="New task or event"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`p-2 rounded-md transition-colors hover:bg-surface ${open ? "bg-surface" : ""}`}
        style={{ color: open ? "var(--foreground)" : "var(--sidebar-muted)" }}
      >
        <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
          <path d="M12 4.5v15M4.5 12h15" />
        </svg>
      </button>

      {open && pos && createPortal(
        <div
          ref={panelRef}
          role="menu"
          aria-label="New task or event"
          className="fixed z-[200] w-48 rounded-xl shadow-2xl overflow-hidden py-1"
          style={{ top: pos.top, right: pos.right, background: "var(--sidebar-bg)", border: "1px solid var(--sidebar-border)" }}
        >
          {ITEMS.map((it) => (
            <Link
              key={it.kind}
              href={`${it.href}${query ? `${query}&` : "?"}new=${it.kind === "task" ? "1" : "event"}`}
              role="menuitem"
              onClick={(e) => {
                setOpen(false);
                if (it.here(pathname)) {
                  e.preventDefault();
                  window.dispatchEvent(new CustomEvent(QUICK_ADD_EVENT, { detail: it.kind }));
                }
              }}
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
              {it.label}
            </Link>
          ))}
          {onAsk && (
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onAsk(); }}
              className="w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium transition-colors hover:bg-surface"
              style={{ color: "var(--sidebar-text)", borderTop: "1px solid var(--sidebar-border)" }}
            >
              <span
                className="h-7 w-7 shrink-0 rounded-lg flex items-center justify-center"
                style={{ background: "color-mix(in srgb, #d97757 18%, transparent)", color: "#d97757" }}
                aria-hidden="true"
              >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor"><path d={CLAUDE_MARK} /></svg>
              </span>
              Add with Claude
            </button>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
