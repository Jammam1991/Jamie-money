"use client";

import { useState, useTransition } from "react";
import { updateTransaction } from "./actions";

export function ExclusionToggle({ id, exclusion }: { id: string; exclusion: boolean }) {
  const [isPending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useState(exclusion);

  return (
    <button
      type="button"
      title={optimistic ? "Excluded from budget — click to include" : "Click to exclude from budget"}
      disabled={isPending}
      onClick={(e) => {
        e.stopPropagation();
        const prev = optimistic;
        const next = !optimistic;
        setOptimistic(next);
        startTransition(async () => {
          const res = await updateTransaction(id, { exclusion: next });
          if (res?.error) {
            setOptimistic(prev);
            alert(`Couldn't save — change reverted.\n${res.error}`);
          }
        });
      }}
      className={`inline-flex items-center justify-center rounded transition-all ${
        optimistic
          ? "w-5 h-4 text-[8px] font-bold bg-neg/10 text-neg border border-neg/30 hover:bg-rose-200"
          : "w-4 h-4 rounded-full border border-dashed border-ring hover:border-rose-400 hover:bg-neg/10"
      } ${isPending ? "opacity-50" : ""}`}
    >
      {optimistic ? "EX" : null}
    </button>
  );
}