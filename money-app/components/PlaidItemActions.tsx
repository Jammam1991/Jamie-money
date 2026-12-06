"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Props = { itemId: string; institutionName?: string; isManual?: boolean };

// "Sync now" + "Remove" actions for a single Plaid Item.
// Manual items hide the Sync button — there's no Plaid token to refresh against.
export function PlaidItemActions({ itemId, institutionName, isManual = false }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<"sync" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function syncNow() {
    setBusy("sync");
    setError(null);

    try {
      const r = await fetch("/api/plaid/sync-transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, force: true }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Sync failed");
        return;
      }
      // Refresh balances after transaction sync — sync-transactions only pulls
      // new transactions; it never calls accountsBalanceGet.
      await fetch("/api/plaid/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId }),
      });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm(`Remove ${institutionName ?? "this institution"} and its accounts?`)) return;
    setBusy("remove");
    setError(null);
    try {
      const r = await fetch("/api/plaid/remove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Remove failed");
        return;
      }
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Remove failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex items-center gap-1">
      {!isManual && (
        <button
          type="button"
          onClick={syncNow}
          disabled={busy !== null}
          className="text-xs font-semibold text-muted hover:text-foreground px-2.5 py-1 rounded-md hover:bg-surface disabled:opacity-50"
          title="Sync transactions and refresh balances"
        >
          {busy === "sync" ? "Syncing…" : "Sync"}
        </button>
      )}
      <button
        type="button"
        onClick={remove}
        disabled={busy !== null}
        className="text-xs font-semibold text-neg hover:text-neg px-2.5 py-1 rounded-md hover:bg-neg/10 disabled:opacity-50"
        title="Remove this institution"
      >
        {busy === "remove" ? "Removing…" : "Remove"}
      </button>
      {error && <span className="text-[11px] text-neg ml-1">{error}</span>}
    </div>
  );
}