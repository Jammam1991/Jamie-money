"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFreshness } from "./useFreshness";

interface Props {
  /** When we last ASKED Plaid. Only used if no `dataAsOf` is supplied. */
  lastSyncedAt: string | null;
  /**
   * When the data on screen actually came back from the banks (oldest account
   * wins). Prefer this: asking Plaid bumps `lastSyncedAt` even when Plaid hands
   * back the same day-old snapshot, which is how a header could claim "Synced
   * 7m ago" over an eight-hour-old balance.
   */
  dataAsOf?: string | null;
  variant?: "light" | "dark";
}

export function LastSyncedBadge({ lastSyncedAt, dataAsOf, variant = "light" }: Props) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const fresh = useFreshness(dataAsOf ?? lastSyncedAt);

  const handleClick = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      // User-initiated, so force Plaid to re-pull from the bank rather than
      // re-reading its cached snapshot (billed + throttled per bank).
      await fetch("/api/plaid/sync-transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      router.refresh();
    } finally {
      setSyncing(false);
    }
  };

  const colorClass = fresh?.stale
    ? "text-warn hover:text-warn/80"
    : variant === "dark"
      ? "text-white/50 hover:text-white/80"
      : "text-faint hover:text-muted";

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={syncing}
      title={fresh?.title ?? "Click to sync now"}
      className={`inline-flex items-center gap-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${colorClass}`}
    >
      <svg
        className={`w-3 h-3 shrink-0 ${syncing ? "animate-spin" : ""}`}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
        />
      </svg>
      {syncing ? "Checking banks…" : (fresh?.label ?? "Sync now")}
    </button>
  );
}
