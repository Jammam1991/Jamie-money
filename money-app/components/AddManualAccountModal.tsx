"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

// Subtypes mirror the Plaid taxonomy so the existing grouping rules in
// app/personal/accounts/page.tsx pick the right bucket without changes.
const SUBTYPES_BY_TYPE: Record<string, { value: string; label: string }[]> = {
  depository: [
    { value: "cash", label: "Cash" },
    { value: "checking", label: "Checking" },
    { value: "savings", label: "Savings" },
    { value: "money market", label: "Money market" },
    { value: "cd", label: "CD" },
    { value: "cash management", label: "Cash management" },
  ],
  credit: [
    { value: "credit card", label: "Credit card" },
    { value: "line of credit", label: "Line of credit" },
  ],
  loan: [
    { value: "mortgage", label: "Mortgage" },
    { value: "student", label: "Student loan" },
    { value: "auto", label: "Auto loan" },
    { value: "personal", label: "Personal loan" },
    { value: "other", label: "Other loan" },
  ],
  investment: [
    { value: "brokerage", label: "Brokerage" },
    { value: "401k", label: "401(k)" },
    { value: "ira", label: "IRA" },
    { value: "roth", label: "Roth IRA" },
    { value: "529", label: "529" },
    { value: "hsa", label: "HSA" },
    { value: "other", label: "Other investment" },
  ],
  asset: [
    { value: "vehicle", label: "Vehicle" },
    { value: "real_estate", label: "Real estate" },
    { value: "other", label: "Other asset" },
  ],
  other: [{ value: "other", label: "Other" }],
};

type Props = {
  variant?: "primary" | "secondary" | "menu";
  scope?: "personal" | "business";
};

export function AddManualAccountModal({ variant = "secondary", scope = "personal" }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<string>("depository");
  const formRef = useRef<HTMLFormElement>(null);

  const subtypes = SUBTYPES_BY_TYPE[type] ?? [];

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const fd = new FormData(e.currentTarget);
    const payload = {
      institution_name: String(fd.get("institution_name") ?? "").trim(),
      account_name: String(fd.get("account_name") ?? "").trim(),
      type: String(fd.get("type") ?? "").trim(),
      subtype: String(fd.get("subtype") ?? "").trim() || null,
      mask: String(fd.get("mask") ?? "").trim() || null,
      current_balance: String(fd.get("current_balance") ?? "").trim() || null,
      iso_currency_code: "USD",
      scope,
    };

    try {
      const r = await fetch("/api/accounts/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Failed to add account");
        return;
      }
      formRef.current?.reset();
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add account");
    } finally {
      setSubmitting(false);
    }
  }

  const triggerCls =
    variant === "primary"
      ? "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-inverted hover:bg-inverted text-white text-sm font-semibold shadow-sm transition-colors"
      : variant === "menu"
      ? "w-full flex items-center gap-2 px-3 py-2 text-sm text-faint hover:bg-inverted/60 rounded-lg transition-colors text-left"
      : "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-surface text-foreground text-sm font-semibold shadow-sm transition-colors";

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={triggerCls}>
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
        </svg>
        {variant === "menu" ? "Add manually" : "Manual"}
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="bg-card border border-border rounded-xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Add manual account</h2>
                <p className="text-xs text-muted mt-0.5">
                  For accounts Plaid can&apos;t link — cash, foreign banks, crypto, etc.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-faint hover:text-foreground text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <form ref={formRef} onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className={LABEL}>Institution <span className="text-faint font-normal">(optional)</span></label>
                <input
                  name="institution_name"
                  placeholder="e.g. Wallet, Cash, Coinbase, Bank of Foo"
                  className={INPUT}
                />
              </div>

              <div>
                <label className={LABEL}>Account name *</label>
                <input
                  name="account_name"
                  required
                  placeholder="e.g. Cash on Hand, Petty Cash, BTC Wallet"
                  className={INPUT}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Type *</label>
                  <select
                    name="type"
                    required
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                    className={INPUT}
                  >
                    <option value="depository">Banking</option>
                    <option value="credit">Credit</option>
                    <option value="loan">Loan</option>
                    <option value="investment">Investment</option>
                    <option value="asset">Asset</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL}>Subtype</label>
                  <select name="subtype" className={INPUT} defaultValue="">
                    <option value="">—</option>
                    {subtypes.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Last 4 (mask)</label>
                  <input
                    name="mask"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="1234"
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>Balance ($)</label>
                  <input
                    name="current_balance"
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    className={INPUT}
                  />
                </div>
              </div>

              {error && (
                <p className="text-xs text-neg bg-neg/10 border border-neg/30 rounded-md px-3 py-2">
                  {error}
                </p>
              )}

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {submitting ? "Saving…" : "Add account"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}