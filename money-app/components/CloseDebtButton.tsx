"use client";

import { useState, useTransition } from "react";
import { markDebtClosed, markDebtForgiven, markDebtReopened } from "@/lib/debt-actions";
import { thrownActionMessage } from "@/lib/action-error";

// ── Active account: Archive or Mark Forgiven ────────────────────────────────
export function CloseDebtButton({
  accountId,
  hasBalance,
}: {
  accountId: string;
  hasBalance: boolean;
}) {
  const [mode, setMode] = useState<null | "archive" | "forgive">(null);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run(fn: () => Promise<void>, what: string) {
    setError(null);
    startTransition(async () => {
      try { await fn(); } catch (e) { setError(thrownActionMessage(e, what)); }
    });
  }

  if (mode === "archive") {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted">{error ? <span role="alert" className="text-neg">{error}</span> : "Archive this account?"}</span>
        <button
          onClick={() => run(() => markDebtClosed(accountId), "Couldn't archive it")}
          disabled={isPending}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-inverted text-white hover:bg-inverted disabled:opacity-50 transition-colors shadow-sm"
        >
          {isPending ? "Saving…" : "Confirm"}
        </button>
        <button
          onClick={() => setMode(null)}
          disabled={isPending}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-muted hover:bg-surface transition-colors shadow-sm"
        >
          Cancel
        </button>
      </div>
    );
  }

  if (mode === "forgive") {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted">{error ? <span role="alert" className="text-neg">{error}</span> : <>Mark as forgiven — zeroes balance &amp; archives?</>}</span>
        <button
          onClick={() => run(() => markDebtForgiven(accountId), "Couldn't mark it forgiven")}
          disabled={isPending}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm"
        >
          {isPending ? "Saving…" : "Confirm"}
        </button>
        <button
          onClick={() => setMode(null)}
          disabled={isPending}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-muted hover:bg-surface transition-colors shadow-sm"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => setMode("archive")}
        className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-muted hover:bg-surface transition-colors shadow-sm"
      >
        Archive
      </button>
      {hasBalance && (
        <button
          onClick={() => setMode("forgive")}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-pos/30 bg-pos/10 text-pos hover:bg-pos/10 transition-colors shadow-sm"
        >
          Mark Forgiven
        </button>
      )}
    </div>
  );
}

// ── Archived account: Reopen ────────────────────────────────────────────────
export function ReopenDebtButton({ accountId }: { accountId: string }) {
  const [confirming, setConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleConfirm() {
    setError(null);
    startTransition(async () => {
      try { await markDebtReopened(accountId); } catch (e) { setError(thrownActionMessage(e, "Couldn't reopen it")); }
    });
  }

  if (confirming) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted">{error ? <span role="alert" className="text-neg">{error}</span> : "Reopen this account?"}</span>
        <button
          onClick={handleConfirm}
          disabled={isPending}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors shadow-sm"
        >
          {isPending ? "Saving…" : "Confirm"}
        </button>
        <button
          onClick={() => setConfirming(false)}
          disabled={isPending}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-muted hover:bg-surface transition-colors shadow-sm"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <button
      onClick={() => setConfirming(true)}
      className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-accent/30 bg-accent/10 text-accent hover:bg-accent/10 transition-colors shadow-sm"
    >
      Reopen
    </button>
  );
}