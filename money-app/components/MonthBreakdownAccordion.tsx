"use client";

import Link from "next/link";
import { useState } from "react";

export interface MonthBreakdownTx {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
}

export interface MonthBreakdownRow {
  key: string;          // YYYY-MM
  label: string;        // e.g. "May 2026"
  income: number;
  spending: number;
  net: number;
  transactions: MonthBreakdownTx[];
}

interface Props {
  months: MonthBreakdownRow[];
  fromPath?: string;
}

function fmt0(n: number) {
  return Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function fmt2(n: number) {
  return Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function dayLabel(dateStr: string) {
  const [, m, d] = dateStr.split("-").map(Number);
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${months[m - 1]} ${d}`;
}

export function MonthBreakdownAccordion({ months, fromPath = "/personal" }: Props) {
  const [openKey, setOpenKey] = useState<string | null>(null);

  // Most recent first
  const ordered = [...months].reverse();

  return (
    <div>
      <div className="divide-y divide-border">
        {ordered.map((m) => {
          const isOpen = openKey === m.key;
          const positive = m.net >= 0;
          return (
            <div key={m.key}>
              <button
                type="button"
                onClick={() => setOpenKey(isOpen ? null : m.key)}
                className="w-full px-5 sm:px-6 py-3 flex items-center justify-between gap-3 hover:bg-surface active:bg-surface transition-colors text-left"
                aria-expanded={isOpen}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <svg
                    className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform duration-200 ${isOpen ? "rotate-90" : ""}`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                  <span className="text-sm font-medium text-foreground">{m.label}</span>
                  <span className="text-[11px] text-faint hidden sm:inline">
                    {m.transactions.length} {m.transactions.length === 1 ? "tx" : "txs"}
                  </span>
                </div>
                <span
                  className={`text-sm font-semibold tabular-nums shrink-0 ${
                    positive ? "text-pos" : "text-neg"
                  }`}
                >
                  {positive ? "+" : "-"}${fmt0(m.net)}
                </span>
              </button>

              {isOpen && (
                <div className="bg-surface/60 px-5 sm:px-6 pb-4">
                  {/* Mini P&L */}
                  <div className="grid grid-cols-3 gap-2 py-3">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                        Income
                      </p>
                      <p className="text-sm font-bold text-pos tabular-nums">
                        ${fmt0(m.income)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                        Expenses
                      </p>
                      <p className="text-sm font-bold text-neg tabular-nums">
                        ${fmt0(m.spending)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                        Net
                      </p>
                      <p
                        className={`text-sm font-bold tabular-nums ${
                          positive ? "text-pos" : "text-neg"
                        }`}
                      >
                        {positive ? "+" : "-"}${fmt0(m.net)}
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px] text-muted mb-2">
                    ${fmt0(m.income)} in − ${fmt0(m.spending)} out = {positive ? "+" : "-"}${fmt0(m.net)}
                  </p>

                  {/* Transactions */}
                  {m.transactions.length === 0 ? (
                    <p className="text-xs text-faint py-3 text-center">No transactions</p>
                  ) : (
                    <div className="bg-card rounded-xl border border-border divide-y divide-border max-h-80 overflow-y-auto">
                      {m.transactions.map((t) => {
                        const pos = t.amount > 0;
                        const href = `/personal/transactions?txId=${t.id}&from=${encodeURIComponent(fromPath)}`;
                        return (
                          <Link
                            key={t.id}
                            href={href}
                            className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-surface active:bg-surface transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium text-foreground truncate">
                                {t.payee || "—"}
                              </p>
                              <p className="text-[10px] text-faint truncate">
                                {dayLabel(t.date)}
                                {t.category && t.category !== "NA" ? ` · ${t.category}` : ""}
                              </p>
                            </div>
                            <span
                              className={`text-xs font-semibold tabular-nums shrink-0 ${
                                pos ? "text-pos" : "text-foreground"
                              }`}
                            >
                              {pos ? "+" : "-"}${fmt2(t.amount)}
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}