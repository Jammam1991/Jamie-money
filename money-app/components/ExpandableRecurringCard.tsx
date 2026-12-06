"use client";

import { useState } from "react";

export interface RecurringItem {
  payee: string;
  monthCount: number;
  avgAmount: number;
  // Which card/bank the charge lands on. A generic payee like
  // "INTEREST CHARGE-BALANCE T" is meaningless without it — the same string
  // shows up on Citi, Amex, and Barclays. accountLabel is the single account
  // when the payee only hits one; accountCount > 1 means it spans several, and
  // the per-transaction account is shown in the drill-down instead.
  accountLabel: string;
  accountCount: number;
  transactions: { id: string; date: string; amount: number; account: string }[];
}

interface Props {
  items: RecurringItem[];
}

function fmtShort(n: number) {
  const abs = Math.abs(n);
  return `${n < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmt(n: number) {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDate(d: string) {
  const parts = d.split("-");
  const months = [
    "Jan","Feb","Mar","Apr","May","Jun",
    "Jul","Aug","Sep","Oct","Nov","Dec",
  ];
  return `${months[Number(parts[1]) - 1]} ${Number(parts[2])}, ${parts[0]}`;
}

export function ExpandableRecurringCard({ items }: Props) {
  const [openPayee, setOpenPayee] = useState<string | null>(null);

  return (
    <div className="card-v3 overflow-hidden">
      <div className="px-5 py-4 border-b border-border">
        <h2 className="text-sm font-semibold text-foreground">Recurring Expenses</h2>
        <p className="text-xs text-faint mt-0.5">Payees active 3+ of last 6 months</p>
      </div>
      <div className="divide-y divide-border">
        {items.length === 0 ? (
          <p className="p-5 text-sm text-faint">No recurring payees detected yet.</p>
        ) : (
          items.map(({ payee, monthCount, avgAmount, accountLabel, accountCount, transactions }) => {
            const isOpen = openPayee === payee;
            return (
              <div key={payee}>
                <button
                  type="button"
                  onClick={() => setOpenPayee(isOpen ? null : payee)}
                  className="w-full flex items-start justify-between px-5 py-3 hover:bg-surface transition-colors gap-3"
                >
                  <div className="min-w-0 text-left">
                    <p className="text-sm font-medium text-foreground break-words line-clamp-2 leading-snug">{payee}</p>
                    <p className="text-xs text-faint mt-0.5 truncate">
                      {accountCount > 1
                        ? `${accountCount} accounts`
                        : accountLabel || null}
                      {(accountCount > 1 || accountLabel) && " \u00B7 "}
                      {monthCount}/6 months
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <p className="text-sm font-semibold text-foreground">
                        {fmtShort(avgAmount)}
                      </p>
                      <p className="text-[10px] text-faint">avg/mo</p>
                    </div>
                    <svg
                      className={`w-3.5 h-3.5 text-faint transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                </button>

                {isOpen && (
                  <div className="border-t border-border bg-surface/60 px-5 pb-3 pt-2 max-h-48 overflow-y-auto">
                    {transactions.length === 0 ? (
                      <p className="text-xs text-faint">No transactions</p>
                    ) : (
                      <div className="space-y-1.5">
                        {transactions.map((t) => (
                          <div key={t.id} className="flex items-center justify-between gap-2">
                            <span className="text-xs text-muted min-w-0 truncate">
                              {fmtDate(t.date)}
                              {accountCount > 1 && t.account && (
                                <span className="text-faint"> &middot; {t.account}</span>
                              )}
                            </span>
                            <span className="text-xs font-semibold text-foreground tabular-nums shrink-0">
                              ${fmt(t.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}