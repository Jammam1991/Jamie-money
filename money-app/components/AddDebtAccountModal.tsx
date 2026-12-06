"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createDebtAccount } from "@/lib/debt-actions";
import { DEBT_SECTIONS, DEBT_TYPES, type DebtScope, type DebtType } from "@/lib/debt";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

const SCOPE_OPTIONS: { value: DebtScope; label: string }[] = [
  { value: "chris", label: "Chris" },
  { value: "jamie", label: "Jamie" },
  { value: "joint", label: "Joint" },
];

interface LinkablePlaidAccount {
  id: string;
  plaid_account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  current_balance: number | null;
  institution_name: string | null;
}

function plaidSubtypeToDebtType(subtype: string | null): DebtType {
  const s = (subtype ?? "").toLowerCase().replace(/_/g, " ");
  if (s === "credit card") return "credit_card";
  if (s === "auto" || s === "automobile") return "auto_loan";
  if (s === "mortgage") return "mortgage";
  if (s === "student" || s === "student loan") return "student_loan";
  if (s.includes("line of credit") || s.includes("home equity")) return "line_of_credit";
  if (s === "personal" || s === "personal loan") return "personal_loan";
  return "other";
}

export function AddDebtAccountModal({
  defaultScope,
  mode,
  sections,
}: {
  defaultScope: DebtScope;
  mode: "personal" | "business";
  sections?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  const [linkableAccounts, setLinkableAccounts] = useState<LinkablePlaidAccount[]>([]);
  const [selectedPlaidId, setSelectedPlaidId] = useState("");

  // pre-fillable controlled fields
  const [name, setName] = useState("");
  const [debtType, setDebtType] = useState<DebtType>("credit_card");
  const [balance, setBalance] = useState("");

  useEffect(() => {
    if (!open) return;
    fetch(`/api/plaid/accounts/linkable?mode=${mode}`)
      .then((r) => r.json())
      .then((d) => setLinkableAccounts(d.accounts ?? []));
  }, [open]);

  function handlePlaidSelect(plaidAccountId: string) {
    setSelectedPlaidId(plaidAccountId);
    if (!plaidAccountId) return;
    const acct = linkableAccounts.find((a) => a.plaid_account_id === plaidAccountId);
    if (!acct) return;
    const displayName = acct.official_name || acct.name;
    const label = acct.mask ? `${displayName} (••••${acct.mask})` : displayName;
    setName(label);
    setDebtType(plaidSubtypeToDebtType(acct.subtype));
    setBalance(acct.current_balance != null ? String(Math.abs(acct.current_balance)) : "");
  }

  function handleClose() {
    setOpen(false);
    setSelectedPlaidId("");
    setName("");
    setDebtType("credit_card");
    setBalance("");
    setLinkableAccounts([]);
  }

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      await createDebtAccount(formData);
      formRef.current?.reset();
      handleClose();
    });
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="text-sm font-semibold px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-sm"
      >
        + Add debt
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) handleClose();
          }}
        >
          <div className="bg-card border border-border rounded-xl w-full max-w-md shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border sticky top-0 bg-card">
              <h2 className="text-sm font-semibold text-foreground">Add debt account</h2>
              <button
                onClick={handleClose}
                className="text-faint hover:text-foreground text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <form ref={formRef} action={handleSubmit} className="p-5 space-y-4">
              {mode === "business" && <input type="hidden" name="scope" value="business" />}
              <input type="hidden" name="plaid_account_id" value={selectedPlaidId} />

              {/* Plaid account picker */}
              {linkableAccounts.length > 0 && (
                <div className="bg-accent/10 border border-accent/30 rounded-lg p-3 space-y-1">
                  <label className="text-xs font-semibold text-accent block">
                    Import from connected account
                  </label>
                  <select
                    className="w-full bg-card border border-accent/30 rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400"
                    value={selectedPlaidId}
                    onChange={(e) => handlePlaidSelect(e.target.value)}
                  >
                    <option value="">— pick an account to auto-fill —</option>
                    {linkableAccounts.map((a) => {
                      const accountLabel = a.official_name || a.name;
                      const prefix = a.institution_name && !accountLabel.toLowerCase().includes(a.institution_name.toLowerCase())
                        ? `${a.institution_name} – `
                        : "";
                      return (
                        <option key={a.plaid_account_id} value={a.plaid_account_id}>
                          {prefix}{accountLabel}
                          {a.mask ? ` (••••${a.mask})` : ""}
                          {a.current_balance != null
                            ? ` — $${Math.abs(a.current_balance).toLocaleString()}`
                            : ""}
                        </option>
                      );
                    })}
                  </select>
                  <p className="text-xs text-accent">
                    Selecting one fills in the fields below — you can still edit anything.
                  </p>
                </div>
              )}

              <div>
                <label className={LABEL}>Name *</label>
                <input
                  name="name"
                  required
                  placeholder="e.g. Chase Sapphire, Toyota Auto Loan"
                  className={INPUT}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Type *</label>
                  <select
                    name="type"
                    required
                    className={INPUT}
                    value={debtType}
                    onChange={(e) => setDebtType(e.target.value as DebtType)}
                  >
                    {DEBT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                {mode === "personal" && (
                  <div>
                    <label className={LABEL}>Owner *</label>
                    <select name="scope" required className={INPUT} defaultValue={defaultScope}>
                      {SCOPE_OPTIONS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Balance ($) *</label>
                  <input
                    name="balance"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    placeholder="0.00"
                    className={INPUT}
                    value={balance}
                    onChange={(e) => setBalance(e.target.value)}
                  />
                </div>
                <div>
                  <label className={LABEL}>APR (%)</label>
                  <input
                    name="interest_rate"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="e.g. 24.99"
                    className={INPUT}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Min payment / mo ($)</label>
                  <input
                    name="min_monthly_payment"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>Opened</label>
                  <input name="opened_date" type="date" className={INPUT} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Loan term (months)</label>
                  <input
                    name="term_months"
                    type="number"
                    min="1"
                    step="1"
                    placeholder="e.g. 60"
                    className={INPUT}
                  />
                  <p className="text-[10px] text-faint mt-1">e.g. 60 = 5 yr · 360 = 30 yr</p>
                </div>
              </div>

              <div>
                <label className={LABEL}>Section</label>
                <select name="section" className={INPUT} defaultValue="">
                  <option value="">Personal</option>
                  {(sections ?? [...DEBT_SECTIONS]).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className={LABEL}>Notes</label>
                <textarea
                  name="notes"
                  rows={2}
                  placeholder="Optional notes..."
                  className={INPUT + " resize-none"}
                />
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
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