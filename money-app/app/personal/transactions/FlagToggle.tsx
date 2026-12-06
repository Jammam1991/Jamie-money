"use client";

import { useTransition, useState, useEffect } from "react";
import { setFlagged } from "./actions";

export function FlagToggle({ id, flagged }: { id: string; flagged: boolean }) {
  const [isPending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useState(flagged);

  useEffect(() => {
    setOptimistic(flagged);
  }, [flagged]);

  return (
    <button
      type="button"
      title={optimistic ? "Flagged — click to remove" : "Flag for review"}
      disabled={isPending}
      onClick={() => {
        const prev = optimistic;
        const next = !optimistic;
        setOptimistic(next);
        startTransition(async () => {
          const res = await setFlagged(id, next);
          if (res?.error) {
            setOptimistic(prev);
            alert(`Couldn't save — change reverted.\n${res.error}`);
          }
        });
      }}
      className={`inline-flex w-3 h-3 rounded items-center justify-center transition-colors ${
        optimistic
          ? "bg-amber-500 text-white hover:bg-amber-600"
          : "text-transparent hover:text-neg"
      }`}
    >
      {optimistic ? (
        <svg className="w-2 h-2" viewBox="0 0 14 14" aria-hidden="true">
          <rect x="1.5" y="1" width="1.5" height="12" rx="0.75" fill="currentColor" />
          <polygon points="3,1 13,4.5 3,8" fill="currentColor" />
        </svg>
      ) : (
        <svg className="w-2 h-2" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="2.5" y1="1" x2="2.5" y2="13" />
          <polyline points="2.5,1 12,4.5 2.5,8" />
        </svg>
      )}
    </button>
  );
}