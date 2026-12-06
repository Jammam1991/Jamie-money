"use client";

import { useState, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPersonalTransaction, getPersonalAccountsForScan } from "@/app/personal/transactions/actions";
import type { PersonalAccountOpt } from "@/app/personal/transactions/actions";

type Kind = "expense" | "income";

const LABEL = "text-xs font-medium text-foreground mb-1 block";
const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const SELECT = INPUT;

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Pick the user's Cash account first (subtype === "cash") so the modal
// defaults to logging a cash transaction with one click.
function pickDefaultAccountId(accounts: PersonalAccountOpt[]): string {
  const cash = accounts.find((a) => (a.subtype ?? "").toLowerCase() === "cash");
  return cash?.id ?? accounts[0]?.id ?? "";
}

export function AddManualTransactionModal() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<PersonalAccountOpt[]>([]);
  const [acctsLoading, setAcctsLoading] = useState(false);
  const [isPending, startTransition] = useTransition();

  const [kind, setKind] = useState<Kind>("expense");
  const [date, setDate] = useState(todayISO());
  const [amount, setAmount] = useState("");
  const [payee, setPayee] = useState("");
  const [category, setCategory] = useState("");
  const [accountId, setAccountId] = useState("");

  useEffect(() => {
    if (!open || accounts.length > 0 || acctsLoading) return;
    setAcctsLoading(true);
    getPersonalAccountsForScan()
      .then((list) => {
        setAccounts(list);
        setAccountId((prev) => prev || pickDefaultAccountId(list));
      })
      .catch(() => {})
      .finally(() => setAcctsLoading(false));
  }, [open, accounts.length, acctsLoading]);

  function handleOpen() {
    setError(null);
    setKind("expense");
    setDate(todayISO());
    setAmount("");
    setPayee("");
    setCategory("");
    setAccountId(pickDefaultAccountId(accounts));
    setOpen(true);
  }

  function handleSave() {
    startTransition(async () => {
      setError(null);
      const amtNum = parseFloat(amount);
      if (isNaN(amtNum) || amtNum <= 0) {
        setError("Enter a valid amount.");
        return;
      }
      if (!accountId) {
        setError("Pick an account.");
        return;
      }
      const selected = accounts.find((a) => a.id === accountId);
      if (!selected) {
        setError("Account not found — try reopening the modal.");
        return;
      }
      const signed = kind === "expense" ? -Math.abs(amtNum) : Math.abs(amtNum);

      const result = await createPersonalTransaction({
        date,
        account: selected.name,
        plaid_account_id: selected.id,
        payee: payee.trim() || "Cash",
        category: category.trim() || null,
        amount: signed,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <button
        onClick={handleOpen}
        className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm font-medium transition-all hover:bg-surface"
        style={{ color: "var(--sidebar-muted)" }}
      >
        <span style={{ opacity: 0.7 }}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </span>
        Add Cash Transaction
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="bg-card rounded-xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Add cash transaction</h2>
                <p className="text-[11px] text-faint mt-0.5">
                  Log spending or income that didn&apos;t come through a linked account.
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

            <div className="p-5 space-y-4">
              {/* Kind toggle */}
              <div className="inline-flex rounded-lg border border-border overflow-hidden text-xs font-semibold w-full">
                {(["expense", "income"] as Kind[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    className={`flex-1 py-2 transition-colors ${
                      kind === k
                        ? k === "expense"
                          ? "bg-rose-600 text-white"
                          : "bg-emerald-600 text-white"
                        : "bg-card text-muted hover:bg-surface"
                    }`}
                  >
                    {k === "expense" ? "Expense" : "Income"}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Date *</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>Amount ($) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className={INPUT}
                  />
                </div>
              </div>

              <div>
                <label className={LABEL}>Payee</label>
                <input
                  type="text"
                  value={payee}
                  onChange={(e) => setPayee(e.target.value)}
                  placeholder="Who you paid (or who paid you)"
                  className={INPUT}
                />
              </div>

              <div>
                <label className={LABEL}>Account *</label>
                {acctsLoading ? (
                  <div className="flex items-center gap-2 px-3 py-2 border border-border rounded-lg text-xs text-faint">
                    <div className="w-3 h-3 border-2 border-border border-t-border rounded-full animate-spin" />
                    Loading accounts…
                  </div>
                ) : accounts.length === 0 ? (
                  <div className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2.5 text-xs text-warn">
                    No accounts yet.{" "}
                    <a href="/personal/accounts" className="font-semibold underline">
                      Add a Cash account in Personal → Accounts
                    </a>
                    .
                  </div>
                ) : (
                  <select
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    className={SELECT}
                  >
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                        {a.subtype ? ` (${a.subtype})` : ""}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className={LABEL}>Category</label>
                <input
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="e.g. Groceries, Dining & Drinks"
                  className={INPUT}
                />
              </div>

              {error && (
                <p className="text-sm text-neg bg-neg/10 border border-neg/30 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}
            </div>

            <div className="flex gap-3 px-5 py-4 border-t border-border">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={isPending || accounts.length === 0}
                className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
              >
                {isPending ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}