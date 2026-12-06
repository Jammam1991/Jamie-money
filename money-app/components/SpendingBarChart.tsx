"use client";

import { useState } from "react";
import Link from "next/link";
import type { MonthBreakdownRow } from "./MonthBreakdownAccordion";

export interface SpendingBarMonth {
  month: string;
  income: number;
  spending: number;
}

/** "$12,480" — full dollars, no "$12k". Unsigned; callers add +/-. */
function fmtMoney(n: number) {
  return `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;
}

function fmt2(n: number) {
  return Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function dayLabel(dateStr: string) {
  const [, m, d] = dateStr.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[m - 1]} ${d}`;
}

// Mirrors the income-category pattern fallback in app/personal/page.tsx so the
// drill-down splits inflows the same way the header numbers do: positive +
// income category = income; positive non-income = refund that reduces
// spending. (The page also checks explicit DB income categories, which aren't
// available in this client component — patterns cover the common cases.)
const INCOME_PATTERNS = [
  /\bincome\b/i,
  /paycheck|payroll/i,
  /\bsalary\b/i,
  /\bwages?\b/i,
  /\bgifts?\b/i,
  /dividend/i,
  /\bbonus\b/i,
  /social\s+security/i,
  /tax\s+refund/i,
  /rental\s+income/i,
];

function isIncomeCategory(category: string | null): boolean {
  if (!category || category === "NA") return false;
  return INCOME_PATTERNS.some((p) => p.test(category));
}

export function SpendingBarChart({
  data,
  months,
  maxMonths = 3,
  fromPath = "/personal",
}: {
  data: SpendingBarMonth[];
  months?: MonthBreakdownRow[];
  maxMonths?: number;
  fromPath?: string;
}) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const start = Math.max(0, data.length - maxMonths);
  const visible = data.slice(start);
  const visibleMonths = months?.slice(start);

  const maxVal = Math.max(1, ...visible.flatMap((d) => [d.income, d.spending]));

  return (
    <div>
      <div className="flex items-end gap-3 h-16">
        {visible.map((d, i) => {
          const breakdown = visibleMonths?.[i];
          const isOpen = openIdx === i;
          const net = d.income - d.spending;

          return (
            <div
              key={d.month}
              className="flex-1 flex flex-col relative cursor-pointer"
              onClick={() => breakdown && setOpenIdx(isOpen ? null : i)}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {/* Hover tooltip */}
              <div className={`absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-20 bg-card border border-border rounded-xl shadow-lg px-3 py-2 w-36 pointer-events-none transition-opacity duration-150 ${hoverIdx === i ? "opacity-100" : "opacity-0"}`}>
                <p className="text-[11px] font-semibold text-foreground mb-1.5">
                  {breakdown?.label ?? d.month}
                </p>
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-faint">In</span>
                    <span className="text-[10px] font-semibold text-pos">{fmtMoney(d.income)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-faint">Out</span>
                    <span className="text-[10px] font-semibold text-neg">{fmtMoney(d.spending)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-border pt-1 mt-1">
                    <span className="text-[10px] text-faint">Net</span>
                    <span className={`text-[10px] font-bold ${net >= 0 ? "text-pos" : "text-neg"}`}>
                      {net >= 0 ? "+" : "−"}{fmtMoney(net)}
                    </span>
                  </div>
                </div>
                {breakdown && (
                  <p className="text-[9px] text-faint mt-1.5 text-center">
                    {isOpen ? "click to close" : "click to expand"}
                  </p>
                )}
              </div>

              {/* Bars */}
              <div className="w-full flex items-end gap-px h-12">
                <div
                  className={`flex-1 rounded-t transition-all ${isOpen || hoverIdx === i ? "bg-emerald-500" : "bg-emerald-400"}`}
                  style={{ height: `${Math.max(4, (d.income / maxVal) * 100)}%` }}
                />
                <div
                  className={`flex-1 rounded-t transition-all ${isOpen || hoverIdx === i ? "bg-rose-500" : "bg-rose-400"}`}
                  style={{ height: `${Math.max(4, (d.spending / maxVal) * 100)}%` }}
                />
              </div>
              <span className={`text-[10px] truncate w-full text-center block mt-0.5 transition-colors ${isOpen ? "text-muted font-semibold" : "text-faint"}`}>
                {d.month}
              </span>
            </div>
          );
        })}
      </div>

      {/* Expanded month transactions */}
      {openIdx !== null && visibleMonths?.[openIdx] && (() => {
        const m = visibleMonths[openIdx]!;
        const d = visible[openIdx]!;
        const net = d.income - d.spending;
        // Same rule as the header numbers: income = inflow in an income
        // category; positive non-income = refund that REDUCES spending, so it
        // lists in the expense section (shown as +) and offsets the total.
        const incomeTxs = m.transactions.filter((t) => t.amount > 0 && isIncomeCategory(t.category));
        const expenseTxs = m.transactions.filter((t) => t.amount < 0 || (t.amount > 0 && !isIncomeCategory(t.category)));
        const incomeTotal = incomeTxs.reduce((s, t) => s + t.amount, 0);
        const expenseTotal = Math.max(0, expenseTxs.reduce((s, t) => s - t.amount, 0));

        const renderTx = (t: typeof m.transactions[number]) => {
          const pos = t.amount > 0;
          const href = `${fromPath}/transactions?txId=${t.id}&from=${encodeURIComponent(fromPath)}`;
          return (
            <Link
              key={t.id}
              href={href}
              className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-surface active:bg-surface transition-colors"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-foreground truncate">{t.payee || "—"}</p>
                <p className="text-[10px] text-faint truncate">
                  {dayLabel(t.date)}
                  {t.category && t.category !== "NA" ? ` · ${t.category}` : ""}
                </p>
              </div>
              <span className={`text-xs font-semibold tabular-nums shrink-0 ${pos ? "text-pos" : "text-foreground"}`}>
                {pos ? "+" : "-"}${fmt2(t.amount)}
              </span>
            </Link>
          );
        };

        return (
          <div className="mt-3 rounded-xl border border-border bg-card overflow-hidden">
            {/* Mini stats */}
            <div className="grid grid-cols-3 gap-0 divide-x divide-border bg-surface border-b border-border">
              <div className="px-3 py-2.5">
                <p className="text-[9px] font-semibold uppercase tracking-wider text-faint">Income</p>
                <p className="text-sm font-bold text-pos tabular-nums">{fmtMoney(d.income)}</p>
              </div>
              <div className="px-3 py-2.5">
                <p className="text-[9px] font-semibold uppercase tracking-wider text-faint">Spending</p>
                <p className="text-sm font-bold text-neg tabular-nums">{fmtMoney(d.spending)}</p>
              </div>
              <div className="px-3 py-2.5">
                <p className="text-[9px] font-semibold uppercase tracking-wider text-faint">Net</p>
                <p className={`text-sm font-bold tabular-nums ${net >= 0 ? "text-pos" : "text-neg"}`}>
                  {net >= 0 ? "+" : "−"}{fmtMoney(net)}
                </p>
              </div>
            </div>

            {/* Transactions, grouped by income vs expenses */}
            <div className="max-h-80 overflow-y-auto">
              {m.transactions.length === 0 ? (
                <p className="text-xs text-faint text-center py-4">No transactions</p>
              ) : (
                <>
                  {incomeTxs.length > 0 && (
                    <div>
                      <div className="flex items-center justify-between gap-3 px-4 py-1.5 bg-pos/10 border-y border-pos/30 sticky top-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-pos">
                          Income · {incomeTxs.length}
                        </span>
                        <span className="text-xs font-bold text-pos tabular-nums">
                          +${fmt2(incomeTotal)}
                        </span>
                      </div>
                      <div className="divide-y divide-border">
                        {incomeTxs.map(renderTx)}
                      </div>
                    </div>
                  )}
                  {expenseTxs.length > 0 && (
                    <div>
                      <div className="flex items-center justify-between gap-3 px-4 py-1.5 bg-neg/10 border-y border-neg/30 sticky top-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-neg">
                          Expenses · {expenseTxs.length}
                        </span>
                        <span className="text-xs font-bold text-neg tabular-nums">
                          -${fmt2(expenseTotal)}
                        </span>
                      </div>
                      <div className="divide-y divide-border">
                        {expenseTxs.map(renderTx)}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}