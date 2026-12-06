"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useFreshness } from "@/components/useFreshness";

// Shared by both Cash Flow pages: the same banks back both sides, so one
// throttle slot is right — Business shouldn't re-ask Plaid because Personal
// just did.
const AUTO_SYNC_KEY = "moneyapp_cf_autosync";
const AUTO_SYNC_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export function SyncButton({ dataAsOf }: { dataAsOf: string | null }) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  // Ages in place without a reload; null until hydration (local-clock text).
  const fresh = useFreshness(dataAsOf);

  // `force` makes Plaid re-pull from the bank (billed, throttled per bank) —
  // only ever on a click the user made, never the automatic sync below.
  async function doSync(force: boolean) {
    setSyncing(true);
    try {
      await Promise.all([
        fetch("/api/plaid/sync", { method: "POST" }),
        fetch("/api/plaid/sync-transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force }),
        }),
      ]);
      router.refresh();
    } finally {
      setSyncing(false);
    }
  }

  // Auto-sync on page load, throttled to once per hour via localStorage.
  useEffect(() => {
    try {
      const last = localStorage.getItem(AUTO_SYNC_KEY);
      const stale = !last || Date.now() - new Date(last).getTime() > AUTO_SYNC_INTERVAL_MS;
      if (stale) {
        localStorage.setItem(AUTO_SYNC_KEY, new Date().toISOString());
        void doSync(false);
      }
    } catch {
      // localStorage unavailable — skip auto-sync
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSync() {
    try {
      localStorage.setItem(AUTO_SYNC_KEY, new Date().toISOString());
    } catch { /* ignore */ }
    await doSync(true);
  }

  return (
    <button
      onClick={handleSync}
      disabled={syncing}
      className={`flex items-center gap-1 text-[11px] disabled:opacity-60 transition-colors ${
        fresh?.stale ? "text-warn hover:text-warn/80" : "text-faint hover:text-muted"
      }`}
      title={fresh?.title ?? "Sync balances and transactions with bank"}
    >
      <svg
        className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`}
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2.5}
      >
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
      </svg>
      <span>{syncing ? "Checking banks…" : (fresh?.label ?? "Sync now")}</span>
    </button>
  );
}
