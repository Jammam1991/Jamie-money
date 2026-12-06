"use client";

import { useEffect, useRef, useState } from "react";
import { useUndo } from "@/lib/undo-context";

/**
 * Persistent companion to `UndoToast`.
 *
 * The toast only offers the single most recent action and disappears after 5
 * seconds, so anything you notice a moment too late was unreachable — even
 * though the stack underneath was still holding it. This pill stays put for as
 * long as there is something to undo: tap it to reverse the last action, or
 * open the list and reverse several at once.
 *
 * Sits directly above the toast at the bottom-right, and clears the floating
 * bulk-action bar the same way the toast does.
 *
 * It rests as a small circle rather than a full pill: the wide version parks
 * itself permanently over the amount and category of whichever transaction row
 * happens to be at the bottom of the list. Undoing the action you *just* took
 * is what the toast is for; this only has to be a reachable handle for the rest
 * of the stack. Tap the circle to expand it, tap elsewhere to put it back.
 */
export function UndoHistoryButton() {
  const { stack, undoMany } = useUndo();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hoverCount, setHoverCount] = useState(0);
  const [bottomPx, setBottomPx] = useState(24);
  const [collapsed, setCollapsed] = useState(true);
  const ref = useRef<HTMLDivElement>(null);

  // Newest first — the order they read in the list and the order they undo in.
  const settled = stack.filter((e) => !e.pending).slice().reverse();
  const count = settled.length;

  // Re-measure whenever the stack changes: the bulk bar appears and disappears
  // with the selection, and the toast may or may not be showing beneath us.
  // Deferred to the next frame so the measurement reads the committed DOM
  // rather than firing a second render synchronously inside the effect.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const bar = document.querySelector("[data-bulk-action-bar]");
      // Toast rests at bottom-6 (24px) and is ~42px tall; clear it plus a gap.
      // With no bulk bar, clear the phone tab bar instead — at the old resting
      // 24px this stack sat on top of the tabs.
      const tabs = document.querySelector("[data-bottom-tabs]");
      const tabsH = tabs ? tabs.getBoundingClientRect().height : 0;
      const base = bar
        ? 16 + bar.getBoundingClientRect().height + 10
        : tabsH + 12 || 24;
      setBottomPx(base + 52);
    });
    return () => cancelAnimationFrame(raf);
  }, [count]);

  // Anything outside puts it back to the resting circle, so it never stays
  // expanded over the list once you've moved on. Busy is excluded: an undo in
  // flight keeps its own "Undoing…" label visible until it lands.
  useEffect(() => {
    if (collapsed && !open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current?.contains(e.target as Node)) return;
      setOpen(false);
      if (!busy) setCollapsed(true);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      if (!busy) setCollapsed(true);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, collapsed, busy]);

  // An emptied stack collapses the list rather than leaving it hanging open for
  // whenever the next action arrives. Derived, so it needs no reset effect.
  const listOpen = open && count > 0 && !collapsed;
  if (count === 0) return null;

  async function run(n: number) {
    setBusy(true);
    setOpen(false);
    try {
      await undoMany(n);
    } finally {
      setBusy(false);
      setHoverCount(0);
      setCollapsed(true);
    }
  }

  return (
    // z-[76] — one above the toast (75) so the open list isn't clipped by it.
    <div ref={ref} className="fixed right-3 z-[76]" style={{ bottom: bottomPx }}>
      {listOpen && (
        <div
          className="absolute bottom-full right-0 mb-2 w-72 rounded-xl shadow-2xl overflow-hidden"
          style={{
            background: "color-mix(in srgb, var(--card) 96%, transparent)",
            backdropFilter: "blur(6px)",
            WebkitBackdropFilter: "blur(6px)",
            border: "1px solid var(--card-border)",
          }}
        >
          <p className="px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-faint border-b border-border">
            Recent changes · tap one to undo back to it
          </p>
          <div className="max-h-72 overflow-y-auto" onMouseLeave={() => setHoverCount(0)}>
            {settled.map((e, i) => {
              // Undoing entry i means undoing everything newer than it too —
              // highlight that whole span so the blast radius is visible before
              // the click, not after.
              const inRange = hoverCount > 0 && i < hoverCount;
              return (
                <button
                  key={e.id}
                  type="button"
                  disabled={busy}
                  onMouseEnter={() => setHoverCount(i + 1)}
                  onFocus={() => setHoverCount(i + 1)}
                  onClick={() => void run(i + 1)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-left transition-colors disabled:opacity-50 ${
                    inRange ? "bg-warn/10" : "hover:bg-surface"
                  }`}
                >
                  <span className="w-4 shrink-0 text-[10px] tabular-nums text-faint">{i + 1}</span>
                  <span className="flex-1 min-w-0 text-xs text-foreground truncate">{e.label}</span>
                  {inRange && i + 1 === hoverCount && (
                    <span className="shrink-0 text-[10px] font-semibold text-warn">
                      Undo {hoverCount === 1 ? "this" : `these ${hoverCount}`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          title={`${count} change${count === 1 ? "" : "s"} you can undo`}
          aria-label={`Show undo controls — ${count} change${count === 1 ? "" : "s"} you can undo`}
          className="relative flex items-center justify-center w-9 h-9 rounded-full shadow-lg text-pos opacity-60 hover:opacity-100 transition-opacity"
          style={{
            background: "color-mix(in srgb, var(--card) 92%, transparent)",
            backdropFilter: "blur(6px)",
            WebkitBackdropFilter: "blur(6px)",
            border: "1px solid var(--card-border)",
          }}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a5 5 0 010 10h-3M3 10l4-4M3 10l4 4" />
          </svg>
          <span className="absolute -top-1 -right-1 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-[10px] font-semibold text-white tabular-nums">
            {count}
          </span>
        </button>
      ) : (
      <div
        className="flex items-stretch rounded-xl shadow-2xl overflow-hidden"
        style={{
          background: "color-mix(in srgb, var(--card) 92%, transparent)",
          backdropFilter: "blur(6px)",
          WebkitBackdropFilter: "blur(6px)",
          border: "1px solid var(--card-border)",
        }}
      >
        <button
          type="button"
          onClick={() => void run(1)}
          disabled={busy}
          title={`Undo: ${settled[0]?.label ?? ""}`}
          className="flex items-center gap-1.5 pl-3 pr-2.5 py-2 text-sm font-semibold text-pos hover:bg-green-400/10 transition-colors disabled:opacity-50"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h10a5 5 0 010 10h-3M3 10l4-4M3 10l4 4" />
          </svg>
          {busy ? "Undoing…" : "Undo"}
        </button>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          disabled={busy}
          aria-label={`Show ${count} undoable change${count === 1 ? "" : "s"}`}
          aria-expanded={listOpen}
          className="flex items-center gap-1 px-2.5 border-l border-border text-xs font-semibold text-muted hover:text-foreground hover:bg-surface transition-colors disabled:opacity-50"
        >
          {count}
          <svg
            className={`w-3 h-3 transition-transform ${listOpen ? "rotate-180" : ""}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
          </svg>
        </button>
      </div>
      )}
    </div>
  );
}
