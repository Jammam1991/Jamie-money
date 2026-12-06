"use client";

import { useState, useTransition } from "react";
import { markDebtPaidOff } from "@/lib/debt-actions";
import { thrownActionMessage } from "@/lib/action-error";

export type PayoffSourceOption = { id: string; name: string };

export function MarkPaidOffButton({
  accountId,
  sources = [],
}: {
  accountId: string;
  /** Other debts that could have funded the payoff. Omit to hide the picker. */
  sources?: PayoffSourceOption[];
}) {
  const [confirming, setConfirming] = useState(false);
  const [fundedBy, setFundedBy] = useState("");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleConfirm() {
    setError(null);
    startTransition(async () => {
      try {
        await markDebtPaidOff(accountId, fundedBy || null);
      } catch (e) {
        setError(thrownActionMessage(e, "Couldn't mark it paid off"));
      }
    });
  }

  if (confirming) {
    return (
      <div className="flex flex-col gap-2 items-start">
        <span className="text-xs text-muted">Mark as $0 and log forgiveness?</span>
        {error && <span role="alert" className="text-xs text-neg">{error}</span>}
        {sources.length > 0 && (
          <label className="flex flex-col gap-1 text-xs text-muted">
            {/* Paying a line off with borrowed money moves the debt rather than
                retiring it. Captured here because this is the one moment the
                answer is still fresh in someone's head. */}
            <span>Where did the money come from?</span>
            <select
              value={fundedBy}
              onChange={(e) => setFundedBy(e.target.value)}
              disabled={isPending}
              className="text-xs px-2 py-1.5 rounded-lg border border-border bg-card text-foreground min-w-[16rem]"
            >
              <option value="">Cash / savings — not borrowed</option>
              {sources.map((sourceAccount) => (
                <option key={sourceAccount.id} value={sourceAccount.id}>
                  Borrowed from {sourceAccount.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex items-center gap-2">
          <button
            onClick={handleConfirm}
            disabled={isPending}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm"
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
      </div>
    );
  }

  return (
    <button
      onClick={() => setConfirming(true)}
      className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-pos/30 bg-pos/10 text-pos hover:bg-pos/10 transition-colors shadow-sm"
    >
      Mark paid off
    </button>
  );
}
