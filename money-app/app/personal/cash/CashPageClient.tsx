"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CashTransactionDialog } from "../transactions/AddManualTransactionModal";

type CashAccount = {
  id: string;
  name: string;
  mask: string | null;
  balance: number;
  lastUpdated: string | null;
};

type CashTx = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
  exclusion: boolean | null;
};

function fmt(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string): string {
  // Render YYYY-MM-DD as "MMM D" — strip the year for compact rows. The DB
  // stores dates without tz info, so split rather than `new Date()` (which
  // would apply local-tz drift and could shift the day by ±1).
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthName = months[Number(m) - 1] ?? m;
  return `${monthName} ${Number(d)}`;
}

export function CashPageClient({
  accounts,
  totalBalance,
  transactions,
  categories,
  defaultAccountName,
}: {
  accounts: CashAccount[];
  totalBalance: number;
  transactions: CashTx[];
  categories: string[];
  defaultAccountName: string;
}) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = useState(false);

  // Multi-account stat strip — only shown when the user has more than one
  // cash account (rare). Single-account users just see the big total above.
  const showPerAccount = accounts.length > 1;

  // Roll-up "this month" income vs expense for the balance widget subtitle —
  // gives the user a quick read on direction without scanning the list.
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  let monthIn = 0;
  let monthOut = 0;
  for (const t of transactions) {
    if (!t.date.startsWith(monthKey)) continue;
    if (t.exclusion) continue;
    if (t.amount > 0) monthIn += t.amount;
    else monthOut += Math.abs(t.amount);
  }

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap mb-5">
        <div>
          <div className="flex items-center gap-2">
            <Link
              href="/personal/accounts"
              className="text-xs text-faint hover:text-muted"
            >
              ← All accounts
            </Link>
          </div>
          <h1 className="text-2xl font-bold text-foreground mt-1">Cash</h1>
          <p className="text-sm text-muted">
            Wallet cash &amp; anywhere else you spend physical money.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
          </svg>
          Add cash transaction
        </button>
      </div>

      {/* Balance widget */}
      <div className="rounded-2xl border border-pos/30 bg-gradient-to-br from-emerald-50 to-white px-6 py-5 mb-6 shadow-sm">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-pos">
              Cash balance
            </p>
            <p className={`text-4xl font-bold mt-1 tabular-nums ${totalBalance < 0 ? "text-neg" : "text-foreground"}`}>
              ${fmt(totalBalance)}
            </p>
            <p className="text-xs text-muted mt-2">
              {transactions.length === 0
                ? "No transactions yet"
                : `${transactions.length} transaction${transactions.length === 1 ? "" : "s"} on record`}
            </p>
          </div>
          {(monthIn > 0 || monthOut > 0) && (
            <div className="text-right">
              <p className="text-[10px] uppercase tracking-wider text-faint font-semibold">This month</p>
              <div className="flex items-center gap-3 mt-1">
                <div>
                  <p className="text-[10px] text-faint">In</p>
                  <p className="text-sm font-semibold text-pos tabular-nums">+${fmt(monthIn)}</p>
                </div>
                <div>
                  <p className="text-[10px] text-faint">Out</p>
                  <p className="text-sm font-semibold text-neg tabular-nums">-${fmt(monthOut)}</p>
                </div>
              </div>
            </div>
          )}
        </div>

        {showPerAccount && (
          <div className="mt-4 pt-4 border-t border-pos/30 grid grid-cols-2 sm:grid-cols-3 gap-3">
            {accounts.map((a) => (
              <div key={a.id} className="bg-card rounded-lg border border-border px-3 py-2">
                <p className="text-[11px] text-muted truncate">{a.name}{a.mask ? ` ••${a.mask}` : ""}</p>
                <p className="text-base font-semibold text-foreground tabular-nums">${fmt(a.balance)}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Transactions list */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="px-5 py-3 border-b border-border flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Transactions</h2>
          <span className="text-[11px] text-faint">
            Showing {transactions.length === 500 ? "latest 500" : `all ${transactions.length}`}
          </span>
        </div>

        {transactions.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-sm text-muted">No cash transactions yet.</p>
            <button
              type="button"
              onClick={() => setDialogOpen(true)}
              className="mt-3 text-sm font-semibold text-pos hover:text-pos"
            >
              Log your first one →
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {transactions.map((t) => {
              const positive = t.amount > 0;
              return (
                <li key={t.id}>
                  <Link
                    // `from` tells TransactionDetailModal where to return on
                    // close — without it, the modal falls back to
                    // /personal/transactions and the user gets bounced off
                    // the Cash page.
                    href={`/personal/cash?txId=${t.id}&from=${encodeURIComponent("/personal/cash")}`}
                    className="flex items-center gap-3 px-5 py-3 hover:bg-surface transition-colors"
                    scroll={false}
                  >
                    <div className="w-12 text-center shrink-0">
                      <p className="text-[10px] uppercase font-semibold text-faint tracking-wide">
                        {fmtDate(t.date)}
                      </p>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-foreground truncate">
                        {t.payee || "(no payee)"}
                      </p>
                      {t.category && (
                        <p className="text-xs text-muted truncate">{t.category}</p>
                      )}
                    </div>
                    <p className={`text-sm font-semibold tabular-nums shrink-0 ${positive ? "text-pos" : "text-foreground"} ${t.exclusion ? "line-through opacity-50" : ""}`}>
                      {positive ? "+" : "-"}${fmt(Math.abs(t.amount))}
                    </p>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <CashTransactionDialog
        open={dialogOpen}
        onClose={() => {
          setDialogOpen(false);
          // The server action revalidates /personal/cash, but we explicitly
          // refresh too so the new transaction + updated balance paint
          // immediately without a manual reload.
          router.refresh();
        }}
        categories={categories}
        accountSuggestions={accounts.map((a) => a.name)}
        defaultAccount={defaultAccountName}
      />

      <p className="mt-4 text-[11px] text-faint">
        Tip: Cash balance updates automatically each time you log or delete a
        cash transaction. Edit a transaction from /personal/transactions to
        recategorize or recombine with the rest of your spending.
      </p>
    </div>
  );
}