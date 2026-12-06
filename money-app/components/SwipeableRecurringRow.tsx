"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { RemoveRecurringButton } from "@/components/RemoveRecurringButton";
import { excludeRecurring, removeManualRecurring } from "@/app/personal/recurring/actions";
import type { RecurringSide } from "@/lib/recurring-side";

export function SwipeableRecurringRow({
  recurringKey,
  side = "personal",
  isManual,
  manualPayeeKey,
  children,
  editButton,
}: {
  recurringKey: string;
  /** A hide stays on this side only (lib/recurring-side.ts). */
  side?: RecurringSide;
  isManual: boolean;
  manualPayeeKey?: string;
  children: ReactNode;
  editButton?: ReactNode;
}) {
  const [deleteMode, setDeleteMode] = useState(false);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();
  const startX = useRef(0);
  const startY = useRef(0);
  const locked = useRef<"none" | "h" | "v">("none");

  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0]!;
    startX.current = t.clientX;
    startY.current = t.clientY;
    locked.current = "none";
  }

  function onTouchMove(e: React.TouchEvent) {
    if (locked.current === "v") return;
    const t = e.touches[0]!;
    const ax = Math.abs(t.clientX - startX.current);
    const ay = Math.abs(t.clientY - startY.current);
    if (locked.current === "none") {
      if (ay > 12 && ay > ax) { locked.current = "v"; return; }
      if (ax > 8) locked.current = "h";
    }
  }

  function onTouchEnd(e: React.TouchEvent) {
    if (locked.current !== "h") { locked.current = "none"; return; }
    const t = e.changedTouches[0]!;
    const dx = t.clientX - startX.current;
    locked.current = "none";
    if (dx < -44) {
      // Prevent the synthetic click that fires after touchend from
      // landing on the invisible date-picker input in the Next column.
      e.preventDefault();
      setDeleteMode(true);
    } else if (dx > 44) {
      e.preventDefault();
      setDeleteMode(false);
    }
  }

  function handleDelete() {
    startTransition(async () => {
      const result = isManual
        ? await removeManualRecurring(manualPayeeKey ?? recurringKey)
        : await excludeRecurring(recurringKey, side);
      if (!result.ok) alert(`Could not remove: ${result.message ?? "unknown error"}`);
      setDeleteMode(false);
      router.refresh();
    });
  }

  return (
    <tr
      // In delete mode: disable swipe handlers (not needed) and kill pointer
      // events on the whole row so the invisible date-picker input can't steal
      // taps. The action <td> below re-enables pointer events for its children.
      onTouchStart={!deleteMode ? onTouchStart : undefined}
      onTouchMove={!deleteMode ? onTouchMove : undefined}
      onTouchEnd={!deleteMode ? onTouchEnd : undefined}
      onTouchCancel={!deleteMode ? (() => { locked.current = "none"; }) : undefined}
      style={deleteMode ? { pointerEvents: "none" } : undefined}
      className={`transition-colors ${deleteMode ? "bg-neg/10" : "hover:bg-surface/40"}`}
    >
      {children}
      {/* pointer-events: auto re-enables this td even when the tr is disabled */}
      <td style={{ pointerEvents: "auto" }} className="sticky right-0 bg-card py-2 px-1 sm:px-2 text-right whitespace-nowrap">
        {deleteMode ? (
          <div className="flex items-center justify-end gap-1">
            {isPending ? (
              <span className="text-faint text-xs">…</span>
            ) : (
              <>
                <button
                  onClick={handleDelete}
                  aria-label="Remove"
                  className="rounded bg-rose-500 hover:bg-rose-600 active:bg-rose-700 text-white p-1.5 transition-colors"
                >
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
                  </svg>
                </button>
                <button
                  onClick={() => setDeleteMode(false)}
                  aria-label="Cancel"
                  className="text-faint hover:text-muted p-1 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-end gap-0.5">
            {editButton}
            <span className="hidden sm:inline-flex">
              <RemoveRecurringButton recurringKey={recurringKey} side={side} isManual={isManual} manualPayeeKey={manualPayeeKey} />
            </span>
          </div>
        )}
      </td>
    </tr>
  );
}