"use client";

import { useState, useTransition } from "react";

type Props = {
  txId: string;
  reviewed: boolean;
  action: (id: string, reviewed: boolean) => Promise<unknown>;
};

export function ReviewedButton({ txId, reviewed: initialReviewed, action }: Props) {
  const [reviewed, setReviewed] = useState(initialReviewed);
  const [isPending, startTransition] = useTransition();

  function handleClick(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const next = !reviewed;
    setReviewed(next);
    startTransition(async () => {
      await action(txId, next);
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      title={reviewed ? "Reviewed — click to unmark" : "Mark as reviewed"}
      aria-label={reviewed ? "Unmark reviewed" : "Mark as reviewed"}
      className={`shrink-0 p-0.5 rounded-full transition-colors ${isPending ? "opacity-50" : ""} ${
        reviewed
          ? "bg-[#4ade80] text-white shadow-[0_0_6px_rgba(74,222,128,0.7)] hover:bg-[#22c55e]"
          : "border border-dashed border-ring text-transparent hover:border-emerald-400 hover:text-pos"
      }`}
    >
      <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
      </svg>
    </button>
  );
}