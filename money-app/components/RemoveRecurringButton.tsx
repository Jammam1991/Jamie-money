"use client";

import { useTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { excludeRecurring, removeManualRecurring } from "@/app/personal/recurring/actions";
import type { RecurringSide } from "@/lib/recurring-side";

export function RemoveRecurringButton({
  recurringKey,
  side = "personal",
  isManual,
  manualPayeeKey,
}: {
  recurringKey: string;
  /** A hide stays on this side only (lib/recurring-side.ts). */
  side?: RecurringSide;
  isManual: boolean;
  manualPayeeKey?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);

  function handleRemove() {
    startTransition(async () => {
      const result = isManual
        ? await removeManualRecurring(manualPayeeKey ?? recurringKey)
        : await excludeRecurring(recurringKey, side);
      if (!result.ok) {
        alert(`Could not remove: ${result.message ?? "unknown error"}`);
      }
      setConfirming(false);
      router.refresh();
    });
  }

  if (pending) {
    return <span className="text-faint text-xs">…</span>;
  }

  if (confirming) {
    return (
      <div className="flex items-center gap-1">
        <button
          onClick={handleRemove}
          className="text-xs font-semibold text-neg hover:text-neg"
        >
          Remove
        </button>
        <button
          onClick={() => setConfirming(false)}
          className="text-xs text-faint hover:text-muted"
        >
          ✕
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={() => setConfirming(true)}
      title={isManual ? "Remove manual recurring" : "Dismiss from recurring"}
      className="text-faint hover:text-neg transition-colors"
    >
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
      </svg>
    </button>
  );
}