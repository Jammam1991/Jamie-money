"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function SyncTransactionsButton() {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const onClick = async () => {
    setSyncing(true);
    setStatus(null);

    try {
      const r = await fetch("/api/plaid/sync-transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      const j = await r.json();
      if (!r.ok) {
        setStatus(`Error: ${j.error ?? "sync failed"}`);
      } else {
        const added = j.added ?? 0;
        const modified = j.modified ?? 0;
        const removed = j.removed ?? 0;
        if (added + modified + removed === 0) {
          setStatus("Up to date");
        } else {
          const parts = [];
          if (added) parts.push(`${added} new`);
          if (modified) parts.push(`${modified} updated`);
          if (removed) parts.push(`${removed} removed`);
          setStatus(parts.join(" · "));
        }
        router.refresh();
      }
    } catch (e) {
      setStatus(`Error: ${e instanceof Error ? e.message : "sync failed"}`);
    } finally {
      setSyncing(false);
      setTimeout(() => setStatus(null), 5000);
    }
  };

  return (
    <div className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={onClick}
        disabled={syncing}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold text-foreground bg-card border border-border hover:bg-surface disabled:opacity-50 shadow-sm"
      >
        <svg
          className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`}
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
        {syncing ? "Syncing…" : "Sync transactions"}
      </button>
      {status && (
        <span
          className={`text-[11px] font-medium ${
            status.startsWith("Error") ? "text-neg" : "text-pos"
          }`}
        >
          {status}
        </span>
      )}
    </div>
  );
}