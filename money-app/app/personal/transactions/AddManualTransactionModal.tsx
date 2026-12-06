"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { createPersonalTransaction, createPendingTransaction } from "./actions";
import { rankCategorySearch } from "@/lib/category-search";

type Direction = "expense" | "income";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ─── CategorySearchPicker ────────────────────────────────────────────────
// An inline searchable category list that the user can filter by typing.
// Replaces a plain text input + datalist, which on iOS still requires
// scrolling through everything.

function CategorySearchPicker({
  value,
  onChange,
  categories,
}: {
  value: string;
  onChange: (next: string) => void;
  categories: string[];
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Keep the matches on screen when the keyboard opens — the picker sits
  // at the bottom of the sheet, under the iOS keyboard.
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      wrapRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }, 250);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  const filtered = useMemo(() => {
    // Best match first: typing "rest" lists "Dining & Drinks:Restaurants"
    // above the "Debt & Interest:…" rows that only contain it mid-word.
    return rankCategorySearch(categories, search, (c) => c);
  }, [search, categories]);

  const trimmed = search.trim();
  const showCreate =
    trimmed.length > 0 &&
    !categories.some((c) => c.toLowerCase() === trimmed.toLowerCase());

  function pick(next: string) {
    onChange(next);
    setSearch("");
    setOpen(false);
  }

  // Return picks the top row (the "Use …" row when the text is new, else
  // the first match) instead of submitting the whole form.
  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setSearch("");
      setOpen(false);
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!trimmed) return;
    const exact = categories.find((c) => c.toLowerCase() === trimmed.toLowerCase());
    pick(exact ?? (showCreate ? trimmed : filtered[0] ?? trimmed));
  }

  return (
    <div ref={wrapRef}>
      {value && !open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full text-left bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground flex items-center justify-between gap-2 hover:bg-surface"
        >
          <span className="truncate">{value}</span>
          <span
            role="button"
            aria-label="Clear category"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
              setSearch("");
            }}
            className="text-faint hover:text-foreground text-xs shrink-0"
          >
            ✕
          </span>
        </button>
      ) : (
        <input
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={value || "Search or type a new category…"}
          enterKeyHint="done"
          autoFocus={!!value}
          className={INPUT}
        />
      )}

      {/* In the page flow (not absolutely positioned) so the sheet's own
          scroll reaches it — an overlay here got buried under the keyboard. */}
      {open && (
        <div className="mt-1 bg-card border border-border rounded-lg shadow-lg max-h-60 overflow-y-auto overscroll-contain">
          {filtered.length === 0 && !showCreate && (
            <p className="px-3 py-2 text-xs text-faint">No matches</p>
          )}
          {showCreate && (
            <button
              type="button"
              onClick={() => pick(trimmed)}
              className="w-full text-left px-3 py-2 text-sm text-pos hover:bg-pos/10 border-b border-border"
            >
              Use &ldquo;{trimmed}&rdquo;
            </button>
          )}
          {filtered.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => pick(c)}
              className="w-full text-left px-3 py-2 text-sm text-foreground hover:bg-surface"
            >
              {c}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── CashTransactionDialog ───────────────────────────────────────────────
// The controlled modal body. Renders nothing when closed. Both the FAB
// (transactions page) and the overview quick-add button share this.

export function CashTransactionDialog({
  open,
  onClose,
  categories,
  accountSuggestions,
  plaidAccounts = [],
  defaultAccount = "Cash",
}: {
  open: boolean;
  onClose: () => void;
  categories: string[];
  accountSuggestions: string[];
  plaidAccounts?: { id: string; name: string; label?: string }[];
  defaultAccount?: string;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [direction, setDirection] = useState<Direction>("expense");
  const [category, setCategory] = useState<string>("");
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(() => todayLocal());
  const [account, setAccount] = useState<string>(defaultAccount);
  const [isPending, setIsPending] = useState(false);
  const [pendingAccountId, setPendingAccountId] = useState<string>("");
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");

  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) {
      setError(null);
      setDirection("expense");
      setCategory("");
      setPayee("");
      setAmount("");
      setDate(todayLocal());
      setAccount(defaultAccount);
      setIsPending(false);
      setPendingAccountId(plaidAccounts[0]?.id ?? "");
      setSelectedAccountId("");
    }
  }

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const trimmedPayee = payee.trim();
    const rawAmount = parseFloat(amount);

    if (!trimmedPayee) { setError("Payee is required."); return; }
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) { setError("Enter an amount greater than zero."); return; }

    const signed = direction === "expense" ? -Math.abs(rawAmount) : Math.abs(rawAmount);
    setSaving(true);

    try {
      if (isPending) {
        if (!pendingAccountId) { setError("Select an account so Plaid can match this when it posts."); setSaving(false); return; }
        const acctName = plaidAccounts.find((a) => a.id === pendingAccountId)?.name ?? "";
        const res = await createPendingTransaction({
          date,
          plaid_account_id: pendingAccountId,
          account: acctName,
          payee: trimmedPayee,
          category: category.trim() || null,
          amount: signed,
          usage: "Personal",
        });
        if (res.error || !res.id) { setError(res.error ?? "Save did not return a transaction id."); return; }
      } else {
        const selectedPlaid = selectedAccountId ? plaidAccounts.find((a) => a.id === selectedAccountId) : null;
        const acct = selectedPlaid?.name || account.trim() || "Cash";
        const isCash = !selectedPlaid && acct.toLowerCase() === "cash";
        const res = await createPersonalTransaction({
          date,
          account: acct,
          plaid_account_id: selectedPlaid?.id ?? null,
          payee: trimmedPayee,
          category: category.trim() || null,
          amount: signed,
          usage: "Personal",
          source: isCash ? "cash" : "manual",
        });
        if (res.error || !res.id) { setError(res.error ?? "Save did not return a transaction id."); return; }
      }
      onClose();
      router.refresh();
    } catch (err) {
      console.error("[CashTransactionDialog] save failed", err);
      setError(err instanceof Error ? err.message : "Save failed — please retry.");
    } finally {
      setSaving(false);
    }
  }

  // Portal to <body>: the overview renders this inside its sticky z-30
  // header, which trapped the modal under the bottom tab bar.
  return createPortal(
    <div
      className="fixed inset-0 bg-black/50 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-card border border-border rounded-t-2xl sm:rounded-xl w-full sm:max-w-md shadow-xl max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border sticky top-0 bg-card">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              {isPending ? "Add pending transaction" : "Add transaction"}
            </h2>
            <p className="text-xs text-muted mt-0.5">
              {isPending
                ? "Will auto-clear when Plaid posts the real charge."
                : "Manually log a cash purchase or any tx Plaid missed."}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-faint hover:text-foreground text-lg leading-none">✕</button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Direction toggle */}
          <div className="flex rounded-lg border border-border p-0.5 bg-surface">
            <button
              type="button"
              onClick={() => setDirection("expense")}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                direction === "expense" ? "bg-card text-foreground shadow-sm" : "text-muted"
              }`}
            >
              Expense
            </button>
            <button
              type="button"
              onClick={() => setDirection("income")}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                direction === "income" ? "bg-card text-pos shadow-sm" : "text-muted"
              }`}
            >
              Income
            </button>
          </div>

          {/* Pending toggle */}
          {plaidAccounts.length > 0 && (
            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isPending}
                onChange={(e) => {
                  setIsPending(e.target.checked);
                  if (e.target.checked && !pendingAccountId) {
                    setPendingAccountId(plaidAccounts[0]?.id ?? "");
                  }
                }}
                className="mt-0.5 w-4 h-4 rounded border-ring text-warn focus:ring-amber-400"
              />
              <span className="text-xs text-foreground leading-tight">
                <span className="font-semibold">This is pending</span>
                <span className="text-muted"> — auto-clears when Plaid posts it</span>
              </span>
            </label>
          )}

          <div>
            <label className={LABEL}>Payee *</label>
            <input
              value={payee}
              onChange={(e) => setPayee(e.target.value)}
              required
              placeholder="e.g. Starbucks"
              className={INPUT}
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>Amount ($) *</label>
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                required
                placeholder="0.00"
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>Date *</label>
              <input
                value={date}
                onChange={(e) => setDate(e.target.value)}
                type="date"
                required
                className={`${INPUT} appearance-none min-w-0`}
              />
            </div>
          </div>

          {/* Account — always a proper select when plaid accounts are available */}
          {isPending ? (
            <div>
              <label className={LABEL}>Account * <span className="text-warn">(required for auto-match)</span></label>
              <select
                value={pendingAccountId}
                onChange={(e) => setPendingAccountId(e.target.value)}
                required
                className={INPUT}
              >
                <option value="">Select account…</option>
                {plaidAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.label ?? a.name}</option>
                ))}
              </select>
            </div>
          ) : plaidAccounts.length > 0 ? (
            <div>
              <label className={LABEL}>Account</label>
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className={INPUT}
              >
                <option value="">Cash</option>
                {plaidAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.label ?? a.name}</option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className={LABEL}>Account</label>
              <input
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                list="manual-tx-accounts"
                placeholder="Cash"
                className={INPUT}
              />
              <datalist id="manual-tx-accounts">
                <option value="Cash" />
                {accountSuggestions.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </div>
          )}

          <div>
            <label className={LABEL}>Category</label>
            <CategorySearchPicker
              value={category}
              onChange={setCategory}
              categories={categories}
            />
          </div>

          {isPending && (
            <div className="bg-warn/10 border border-warn/30 rounded-lg px-3 py-2.5 text-xs text-warn leading-snug">
              <span className="font-semibold">How it works:</span> This shows up as Pending now.
              When Plaid posts the real charge on the same account within 2 days of this date,
              it automatically takes over and this entry disappears — no duplicates, no manual cleanup.
            </div>
          )}

          {error && (
            <p className="text-xs text-neg bg-neg/10 border border-neg/30 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className={`flex-1 py-2 text-sm font-semibold text-white rounded-lg disabled:opacity-50 transition-colors ${
                isPending
                  ? "bg-amber-500 hover:bg-amber-600"
                  : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {saving ? "Saving…" : isPending ? "Add as pending" : "Add transaction"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

// ─── AddManualTransactionModal ───────────────────────────────────────────
// FAB on the bottom-right of /personal/transactions.

export function AddManualTransactionModal({
  categories,
  accountSuggestions,
  plaidAccounts = [],
}: {
  categories: string[];
  accountSuggestions: string[];
  plaidAccounts?: { id: string; name: string; label?: string }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Add transaction"
        aria-label="Add transaction"
        className="fixed bottom-5 right-5 z-40 w-14 h-14 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg flex items-center justify-center transition-colors"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
        </svg>
      </button>
      <CashTransactionDialog
        open={open}
        onClose={() => setOpen(false)}
        categories={categories}
        accountSuggestions={accountSuggestions}
        plaidAccounts={plaidAccounts}
      />
    </>
  );
}

// ─── QuickAddCashButton ──────────────────────────────────────────────────
// Inline button for the overview / dashboard. Clicking pops a tiny menu
// with two choices: log a one-off cash transaction (opens the dialog) or
// jump to the dedicated Cash page for browsing history + balance.

export function QuickAddCashButton({
  categories,
  accountSuggestions = [],
  plaidAccounts = [],
}: {
  categories: string[];
  accountSuggestions?: string[];
  plaidAccounts?: { id: string; name: string; label?: string }[];
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close the menu when the user clicks anywhere outside it. Important on
  // the overview where the rest of the page is clickable — without this the
  // dropdown sticks around and intercepts the next interaction.
  useEffect(() => {
    if (!menuOpen) return;
    function onOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [menuOpen]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold transition-colors shadow-sm"
      >
        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4" />
        </svg>
        Cash
        <svg className={`w-3 h-3 transition-transform ${menuOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-20 w-48 bg-card border border-border rounded-lg shadow-lg overflow-hidden"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setDialogOpen(true);
            }}
            className="w-full text-left px-3 py-2 text-sm text-foreground hover:bg-surface flex items-center gap-2"
          >
            <svg className="w-4 h-4 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Add cash transaction
          </button>
          <Link
            href="/personal/cash"
            role="menuitem"
            onClick={() => setMenuOpen(false)}
            className="w-full text-left px-3 py-2 text-sm text-foreground hover:bg-surface flex items-center gap-2 border-t border-border"
          >
            <svg className="w-4 h-4 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17h6m-6-4h6m-6-4h6M5 21h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2z" />
            </svg>
            Cash page
          </Link>
        </div>
      )}

      <CashTransactionDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        categories={categories}
        accountSuggestions={accountSuggestions}
        plaidAccounts={plaidAccounts}
      />
    </div>
  );
}