"use client";

import { useState, useTransition } from "react";
import { addRateTier, deleteRateTier } from "@/lib/debt-rate-tier-actions";
import { fmtApr, fmtMoney, type RateTier } from "@/lib/debt";
import { fmtLocalDate } from "@/lib/date-utils";

export function DebtRateTiersEditor({
  accountId,
  tiers,
  statementDate = null,
}: {
  accountId: string;
  tiers: RateTier[];
  /** Close date (YYYY-MM-DD) of the newest statement applied, if any. */
  statementDate?: string | null;
}) {
  const [isPending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [isPromo, setIsPromo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleAdd(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("is_promo", String(isPromo));
    setError(null);
    startTransition(async () => {
      try {
        await addRateTier(accountId, fd);
        setShowForm(false);
        setIsPromo(false);
        (e.target as HTMLFormElement).reset();
      } catch {
        setError("Couldn't save the tier. Please try again.");
      }
    });
  }

  function handleDelete(tierId: string) {
    setError(null);
    startTransition(async () => {
      try {
        await deleteRateTier(tierId, accountId);
      } catch {
        setError("Couldn't remove the tier. Please try again.");
      }
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
            Rate tiers
          </p>
          {tiers.length > 0 && (
            <p className="text-[11px] text-faint mt-0.5">
              {statementDate
                ? `Balances as of the ${fmtLocalDate(statementDate, { month: "short", day: "numeric", year: "numeric" })} statement`
                : "Balances as of the last statement"}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => { setShowForm((s) => !s); setError(null); }}
          className="text-xs font-medium text-accent hover:text-accent transition-colors"
        >
          {showForm ? "Cancel" : "+ Add tier"}
        </button>
      </div>

      {/* Existing tiers */}
      {tiers.length > 0 && (
        <div className="divide-y divide-border border border-border rounded-xl overflow-hidden">
          {tiers.map((t) => (
            <div key={t.id} className="flex items-center justify-between px-3 py-2.5 text-sm bg-card">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-foreground">{t.label}</span>
                  {t.is_promo && (
                    <span className="text-[9px] font-bold px-1 rounded bg-warn/10 text-warn uppercase">
                      PROMO
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-faint mt-0.5">
                  {fmtMoney(t.balance, { decimals: 0 })} @ {fmtApr(t.apr)}
                  {t.promo_expires && ` · exp. ${fmtLocalDate(t.promo_expires, { month: "short", year: "numeric" })}`}
                </p>
              </div>
              <button
                type="button"
                disabled={isPending}
                onClick={() => handleDelete(t.id)}
                className="text-faint hover:text-neg transition-colors p-1 rounded"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </button>
            </div>
          ))}
        </div>
      )}

      {error && !showForm && <p className="text-xs text-neg">{error}</p>}

      {tiers.length === 0 && !showForm && (
        <p className="text-xs text-faint">
          No rate tiers yet. Add tiers to track different APRs per balance bucket (e.g. purchases vs. balance transfers).
        </p>
      )}

      {/* Add tier form */}
      {showForm && (
        <form onSubmit={handleAdd} className="border border-border rounded-xl p-3 space-y-3 bg-surface">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-muted block mb-1">Label</label>
              <input
                name="label"
                required
                placeholder="Purchases"
                className="w-full text-[16px] sm:text-sm border border-border rounded-lg px-2.5 py-1.5 bg-card focus:outline-none focus:ring-2 focus:ring-indigo-300"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-muted block mb-1">APR (%)</label>
              <input
                name="apr"
                type="number"
                step="0.001"
                min="0"
                required
                placeholder="24.99"
                className="w-full text-[16px] sm:text-sm border border-border rounded-lg px-2.5 py-1.5 bg-card focus:outline-none focus:ring-2 focus:ring-indigo-300"
              />
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-muted block mb-1">Balance ($)</label>
            <input
              name="balance"
              type="number"
              step="0.01"
              min="0"
              required
              placeholder="1200.00"
              className="w-full text-[16px] sm:text-sm border border-border rounded-lg px-2.5 py-1.5 bg-card focus:outline-none focus:ring-2 focus:ring-indigo-300"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              id="is_promo"
              checked={isPromo}
              onChange={(e) => setIsPromo(e.target.checked)}
              className="rounded border-ring"
            />
            <label htmlFor="is_promo" className="text-sm text-muted">Promotional rate</label>
          </div>
          {isPromo && (
            <div>
              <label className="text-[11px] font-medium text-muted block mb-1">Promo expires</label>
              <input
                name="promo_expires"
                type="date"
                className="w-full text-[16px] sm:text-sm border border-border rounded-lg px-2.5 py-1.5 bg-card focus:outline-none focus:ring-2 focus:ring-indigo-300"
              />
            </div>
          )}
          {error && <p className="text-xs text-neg">{error}</p>}
          <button
            type="submit"
            disabled={isPending}
            className="w-full text-sm font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg px-3 py-2 transition-colors disabled:opacity-50"
          >
            {isPending ? "Adding…" : "Add tier"}
          </button>
        </form>
      )}
    </div>
  );
}