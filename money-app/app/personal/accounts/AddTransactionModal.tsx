"use client";

import { useState, useTransition } from "react";
import { createPersonalTransaction } from "@/app/personal/transactions/actions";
import { todayLocalISO } from "@/lib/date-utils";

export function AddTransactionModal({
  accountId,
  accountName,
  categories,
}: {
  accountId: string;
  accountName: string;
  categories: string[];
}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"expense" | "income">("expense");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const today = todayLocalISO();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const date = fd.get("date") as string;
    const payee = (fd.get("payee") as string).trim();
    const rawAmount = parseFloat(fd.get("amount") as string);
    const category = (fd.get("category") as string) || null;

    if (!payee) { setError("Description is required."); return; }
    if (isNaN(rawAmount) || rawAmount <= 0) { setError("Enter a positive amount."); return; }

    const amount = type === "expense" ? -Math.abs(rawAmount) : Math.abs(rawAmount);

    setError(null);
    startTransition(async () => {
      const result = await createPersonalTransaction({
        date,
        account: accountName,
        plaid_account_id: accountId,
        payee,
        category,
        amount,
      });
      if (result.error) {
        setError(result.error);
      } else {
        setOpen(false);
      }
    });
  }

  return (
    <>
      <button
        onClick={() => { setOpen(true); setError(null); }}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors"
      >
        + Add Transaction
      </button>

      {open && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/40">
          <div className="bg-card rounded-2xl shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-bold text-foreground mb-4">Add Transaction</h2>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Expense / Income toggle */}
              <div className="flex rounded-lg overflow-hidden border border-border text-sm font-semibold">
                <button
                  type="button"
                  onClick={() => setType("expense")}
                  className={`flex-1 py-2 transition-colors ${type === "expense" ? "bg-rose-500 text-white" : "bg-card text-muted hover:bg-surface"}`}
                >
                  Expense
                </button>
                <button
                  type="button"
                  onClick={() => setType("income")}
                  className={`flex-1 py-2 transition-colors ${type === "income" ? "bg-emerald-500 text-white" : "bg-card text-muted hover:bg-surface"}`}
                >
                  Income
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Date</label>
                <input
                  type="date"
                  name="date"
                  defaultValue={today}
                  required
                  className="w-full rounded-lg border border-border px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-green-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Description</label>
                <input
                  type="text"
                  name="payee"
                  placeholder="e.g. Coffee, ATM Withdrawal"
                  required
                  className="w-full rounded-lg border border-border px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-green-400"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Amount</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint text-sm">$</span>
                  <input
                    type="number"
                    name="amount"
                    min="0.01"
                    step="0.01"
                    placeholder="0.00"
                    required
                    className="w-full rounded-lg border border-border pl-7 pr-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-green-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1">Category <span className="font-normal text-faint">(optional)</span></label>
                <select
                  name="category"
                  className="w-full rounded-lg border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-400 bg-card"
                >
                  <option value="">— No category —</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              {error && (
                <p className="text-xs text-neg font-medium">{error}</p>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex-1 py-2 rounded-lg border border-border text-sm font-semibold text-muted hover:bg-surface transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="flex-1 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors disabled:opacity-40"
                >
                  {isPending ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}