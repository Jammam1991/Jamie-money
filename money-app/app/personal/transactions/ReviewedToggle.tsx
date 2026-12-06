"use client";

import { useTransition, useState, useEffect } from "react";
import { toggleReviewed, updateTransaction } from "./actions";
import { useUndo } from "@/lib/undo-context";
import { REVIEWED_UNDO_KIND } from "@/components/UndoReviewedButton";

export function ReviewedToggle({
  id,
  reviewed,
  acceptCategory = null,
  currentCategory = null,
  onAccepted,
  onReviewedChange,
  onToggle,
}: {
  id: string;
  reviewed: boolean | null;
  // When the row is only showing a "Suggested" category (nothing booked yet),
  // the parent passes it here. Tapping to reviewed then books it in the same
  // gesture — mirroring swipe-to-review — so the "Suggested" badge clears.
  acceptCategory?: string | null;
  // The row's category before accepting, restored on failure/undo.
  currentCategory?: string | null;
  onAccepted?: (category: string | null) => void;
  // Lifts this toggle's optimistic state to the parent row, which also drives
  // the row's background tint — without this, tapping the checkmark directly
  // (rather than swiping the row) left the tint stale until the next refetch.
  onReviewedChange?: (next: boolean) => void;
  // Hand the whole tap to the parent row instead (save, undo, and the delayed
  // hide under "Not Rev"), so tapping the dot and swiping behave identically.
  // The parent reverts its own state on failure and rejects; we revert ours.
  onToggle?: (next: boolean) => Promise<void>;
}) {
  const [isPending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useState<boolean>(!!reviewed);
  const { recordUndo } = useUndo();

  useEffect(() => {
    setOptimistic(!!reviewed);
  }, [reviewed]);

  const revertCategory = currentCategory && currentCategory !== "NA" ? currentCategory : null;

  return (
    <button
      type="button"
      title={optimistic ? "Reviewed (click to unmark)" : "Mark as reviewed"}
      disabled={isPending}
      onClick={(e) => {
        e.stopPropagation();
        const prev = optimistic;
        const next = !optimistic;
        if (onToggle) {
          setOptimistic(next);
          void onToggle(next).catch(() => setOptimistic(prev));
          return;
        }
        // Accept the suggestion in the same tap when marking reviewed.
        const accepting = next && acceptCategory ? acceptCategory : null;
        setOptimistic(next);
        onReviewedChange?.(next);
        if (accepting) onAccepted?.(accepting);
        startTransition(async () => {
          if (accepting) {
            const catRes = await updateTransaction(id, { category: accepting });
            if (catRes?.error) {
              setOptimistic(prev);
              onReviewedChange?.(prev);
              onAccepted?.(revertCategory);
              alert(`Couldn't save — change reverted.\n${catRes.error}`);
              return;
            }
          }
          const res = await toggleReviewed(id, !next);
          if (res?.error) {
            setOptimistic(prev);
            onReviewedChange?.(prev);
            if (accepting) {
              onAccepted?.(revertCategory);
              await updateTransaction(id, { category: revertCategory });
            }
            alert(`Couldn't save — change reverted.\n${res.error}`);
          }
        });
        recordUndo(
          accepting
            ? `Accepted “${accepting}” & reviewed`
            : next
            ? "Marked as reviewed"
            : "Marked as unreviewed",
          async () => {
            setOptimistic(prev);
            onReviewedChange?.(prev);
            await toggleReviewed(id, next);
            if (accepting) {
              onAccepted?.(revertCategory);
              await updateTransaction(id, { category: revertCategory });
            }
          },
          next ? REVIEWED_UNDO_KIND : undefined,
        );
      }}
      className="inline-flex items-center justify-center p-2 -m-2"
    >
      <span
        className={`flex w-3 h-3 rounded-full items-center justify-center transition-all ${
          optimistic
            ? "bg-[#4ade80] text-white shadow-[0_0_6px_rgba(74,222,128,0.7)] hover:bg-[#22c55e]"
            : "border border-dashed border-ring text-transparent hover:border-green-400 hover:text-pos"
        }`}
      >
        <svg className="w-2 h-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
        </svg>
      </span>
    </button>
  );
}
