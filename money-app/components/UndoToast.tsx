"use client";

import { useEffect, useRef, useState } from "react";
import { useUndo } from "@/lib/undo-context";

export function UndoToast() {
  const { toastEntry, undoFromToast, dismissToast } = useUndo();
  const [show, setShow] = useState(false);
  const [label, setLabel] = useState<string | null>(null);
  // Lift the toast above the floating bulk-action bar (transactions pages) so
  // it doesn't sit on top of its buttons and block "Reviewed" etc. Falls back
  // to the resting position (bottom-6 = 24px) when no bulk bar is present.
  const [bottomPx, setBottomPx] = useState(24);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (toastEntry) {
      setLabel(toastEntry.label);
      const bar = document.querySelector("[data-bulk-action-bar]");
      // Bulk bar sits at bottom-4 (16px); clear its height plus a small gap.
      // With no bulk bar, clear the phone tab bar instead — at the old resting
      // 24px the toast sat on top of the tabs and covered two of them.
      const tabs = document.querySelector("[data-bottom-tabs]");
      const tabsH = tabs ? tabs.getBoundingClientRect().height : 0;
      setBottomPx(
        bar
          ? 16 + bar.getBoundingClientRect().height + 10
          : tabsH + 12 || 24,
      );
      setShow(true);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    } else {
      // Delay unmount so exit animation can play
      hideTimer.current = setTimeout(() => setLabel(null), 300);
      setShow(false);
    }
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [toastEntry]);

  if (!label) return null;

  return (
    // z-[75] keeps the toast above the modal layer (backdrop 65 / panel 70) and
    // the sidebar rail (60) so an undo triggered from inside a modal is visible.
    // Pinned to the right edge (not centred) so it sits over the empty margin of
    // a transaction row instead of the merchant name. The wrapper is
    // click-through — only the two buttons take pointer events — so tapping a
    // row underneath the toast still opens that transaction.
    <div
      className="fixed right-3 z-[75] flex items-center gap-2 px-4 py-2.5 rounded-xl shadow-2xl transition-all duration-300 pointer-events-none"
      style={{
        bottom: bottomPx,
        maxWidth: "calc(100vw - 24px)",
        transform: `translateY(${show ? "0" : "12px"})`,
        opacity: show ? 1 : 0,
        background: "color-mix(in srgb, var(--card) 92%, transparent)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        border: "1px solid var(--card-border)",
      }}
      role="status"
      aria-live="polite"
    >
      <span className="text-sm text-faint truncate">{label}</span>
      <div className="w-px h-4 bg-surface mx-1 shrink-0" />
      <button
        type="button"
        onClick={undoFromToast}
        className="text-sm font-semibold text-pos hover:text-pos transition-colors px-1.5 py-0.5 rounded hover:bg-green-400/10 shrink-0"
        style={{ pointerEvents: show ? "auto" : "none" }}
      >
        Undo
      </button>
      <button
        type="button"
        onClick={dismissToast}
        aria-label="Dismiss"
        className="ml-1 text-muted hover:text-faint transition-colors shrink-0"
        style={{ pointerEvents: show ? "auto" : "none" }}
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}