"use client";

import { useState } from "react";

export type ProjectedItem = {
  payee: string;
  amount: number;
  expectedDate: string;
  type: "income" | "expense";
};

interface Props {
  monthName: string;
  dayOfMonth: number;
  daysInMonth: number;
  actualIncome: number;
  actualSpending: number;
  projectedAddIncome: number;
  projectedAddSpending: number;
  remainingItems: ProjectedItem[];
}

function fmtShort(n: number) {
  const abs = Math.abs(n);
  return `${n < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtDate(iso: string) {
  const [, m, d] = iso.split("-").map(Number);
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${months[(m ?? 1) - 1]} ${d}`;
}

export function ProjectedMonthCard({
  monthName,
  dayOfMonth,
  daysInMonth,
  actualIncome,
  actualSpending,
  projectedAddIncome,
  projectedAddSpending,
  remainingItems,
}: Props) {
  const [expanded, setExpanded] = useState(false);

  const projectedIncome = actualIncome + projectedAddIncome;
  const projectedSpending = actualSpending + projectedAddSpending;
  const projectedNet = projectedIncome - projectedSpending;
  const pctThrough = Math.round((dayOfMonth / daysInMonth) * 100);

  const expenseItems = remainingItems
    .filter((i) => i.type === "expense")
    .sort((a, b) => b.amount - a.amount);
  const incomeItems = remainingItems.filter((i) => i.type === "income");
  const allItems = [...incomeItems, ...expenseItems];

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Month Projection</h2>
          <p className="text-xs text-faint mt-0.5">
            {monthName} · day {dayOfMonth} of {daysInMonth}
            {allItems.length > 0 && ` · ${allItems.length} pending`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <div className="flex items-center gap-2 justify-end">
            <div className="w-20 h-1.5 bg-surface rounded-full overflow-hidden">
              <div
                className="h-full bg-surface rounded-full"
                style={{ width: `${pctThrough}%` }}
              />
            </div>
            <span className="text-xs text-muted tabular-nums">{pctThrough}%</span>
          </div>
          <p className="text-[10px] text-faint mt-0.5">through month</p>
        </div>
      </div>

      <div className="grid grid-cols-3 divide-x divide-border">
        <div className="p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">Income</p>
          <p className="text-base sm:text-lg font-bold text-pos">{fmtShort(projectedIncome)}</p>
          <div className="mt-1 space-y-0.5">
            <p className="text-[10px] text-faint">{fmtShort(actualIncome)} actual</p>
            {projectedAddIncome > 0 && (
              <p className="text-[10px] text-pos">+{fmtShort(projectedAddIncome)} expected</p>
            )}
          </div>
        </div>
        <div className="p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">Spending</p>
          <p className="text-base sm:text-lg font-bold text-foreground">{fmtShort(projectedSpending)}</p>
          <div className="mt-1 space-y-0.5">
            <p className="text-[10px] text-faint">{fmtShort(actualSpending)} actual</p>
            {projectedAddSpending > 0 && (
              <p className="text-[10px] text-orange-800">+{fmtShort(projectedAddSpending)} expected</p>
            )}
          </div>
        </div>
        <div className="p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">Net</p>
          <p className={`text-base sm:text-lg font-bold ${projectedNet >= 0 ? "text-pos" : "text-neg"}`}>
            {projectedNet >= 0 ? "+" : ""}{fmtShort(projectedNet)}
          </p>
          <p className="text-[10px] text-faint mt-1">projected month end</p>
        </div>
      </div>

      {allItems.length > 0 ? (
        <div className="border-t border-border">
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            className="w-full flex items-center justify-between px-5 py-3 hover:bg-surface transition-colors text-left"
          >
            <span className="text-xs text-muted">
              {allItems.length} item{allItems.length !== 1 ? "s" : ""} still expected this month
            </span>
            <svg
              className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform duration-150 ${expanded ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {expanded && (
            <div className="bg-surface/60 px-5 pb-4 pt-1 divide-y divide-border max-h-64 overflow-y-auto">
              {allItems.map((item, i) => (
                <div key={i} className="flex items-center justify-between py-2 gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">{item.payee}</p>
                    <p className="text-[10px] text-faint">expected {fmtDate(item.expectedDate)}</p>
                  </div>
                  <span
                    className={`text-xs font-semibold tabular-nums shrink-0 ${
                      item.type === "income" ? "text-pos" : "text-foreground"
                    }`}
                  >
                    {item.type === "income" ? "+" : "−"}{fmtShort(item.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="border-t border-border px-5 py-3">
          <p className="text-xs text-faint">All recurring items for this month have been recorded.</p>
        </div>
      )}
    </div>
  );
}