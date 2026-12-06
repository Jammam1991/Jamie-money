"use client";

import { useTransition } from "react";

type Props = {
  flagged: boolean;
  onToggle: (next: boolean) => void | Promise<void>;
};

// Presentational flag toggle. Deliberately holds NO flag state of its own —
// the parent owns the single source of truth and passes it down, so this
// button and the row's swipe-flag action can never drift apart. (That drift
// was the "flag it, then can't unflag it" bug: two independent optimistic
// states, neither revalidating, so whichever control you used second was
// reading a stale value and just re-applied the same flag.)
export function FlagButton({ flagged, onToggle }: Props) {
  const [isPending, startTransition] = useTransition();

  function handleClick(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    startTransition(async () => {
      await onToggle(!flagged);
    });
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={isPending}
      title={flagged ? "Flagged — click to unflag" : "Flag for review"}
      aria-label={flagged ? "Unflag transaction" : "Flag transaction for review"}
      className={`shrink-0 p-0.5 rounded transition-colors ${isPending ? "opacity-50" : ""} ${
        flagged ? "text-warn" : "text-faint hover:text-warn"
      }`}
    >
      {flagged ? (
        <svg className="w-3.5 h-3.5" viewBox="0 0 14 14" aria-hidden="true">
          <rect x="1.5" y="1" width="1.5" height="12" rx="0.75" fill="currentColor" />
          <polygon points="3,1 13,4.5 3,8" fill="currentColor" />
        </svg>
      ) : (
        <svg className="w-3.5 h-3.5" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="2.5" y1="1" x2="2.5" y2="13" />
          <polyline points="2.5,1 12,4.5 2.5,8" />
        </svg>
      )}
    </button>
  );
}
