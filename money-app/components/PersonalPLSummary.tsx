"use client";

import Link from "next/link";
import { useState } from "react";
import { NetWorthChart } from "@/components/NetWorthChart";
import { CashflowTrendChart } from "@/components/CashflowTrendChart";
import type { MiniChartExpandItem } from "@/components/ExpandableMiniChartCard";
import {
  MonthBreakdownAccordion,
  type MonthBreakdownRow,
} from "@/components/MonthBreakdownAccordion";
import type { MonthDrillMap } from "@/lib/month-drill";

export interface PLMonthPoint {
  key: string;
  month: string;
  income: number;
  spending: number;
  net: number;
}

interface Props {
  monthlyData: PLMonthPoint[];
  cumulativeNet: { month: string; value: number }[];
  total6moIncome: number;
  total6moSpending: number;
  total6moNet: number;
  topIncomeItems: MiniChartExpandItem[];
  topSpendingItems: MiniChartExpandItem[];
  monthBreakdown?: MonthBreakdownRow[];
  rangeLabel?: string;
  /**
   * How many months the totals actually cover. The chart may include extra
   * context months (a single-month range shows 2 prior months for trend), but
   * totals only sum the selected range — so averages must divide by this, not
   * by the number of bars.
   */
  totalsMonthCount?: number;
  /** Plain-language explanation shown behind an "i" next to the Spending row. */
  spendingInfo?: string;
  /**
   * Set false to render just the trend chart with no Income/Spending/Net
   * Cash Flow summary rows below it. Personal hides them because its Total
   * Cash Flow card right below already shows that breakdown for the selected
   * month — having both was two disconnected-looking "cash flow" numbers on
   * the same page. Business and Global don't have an equivalent card, so
   * they keep the full breakdown (default true).
   */
  showBreakdown?: boolean;
  /** Per-month (YYYY-MM) Income / Spending breakdown behind each bar, so a
   *  tapped month opens down to categories and transactions. */
  monthDrill?: MonthDrillMap;
}

function InfoDot({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-label="How this is calculated"
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        className="w-4 h-4 rounded-full border border-faint/40 text-faint hover:text-muted hover:border-muted flex items-center justify-center text-[10px] font-semibold leading-none shrink-0"
      >
        i
      </button>
      {open && (
        <div className="absolute z-20 top-5 left-0 w-56 text-left text-xs font-normal normal-case tracking-normal text-muted bg-card border border-border rounded-lg shadow-lg p-2.5">
          {text}
        </div>
      )}
    </span>
  );
}

type RowKey = "income" | "spending" | "net";

function fmtAbs(n: number) {
  return `$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function MiniBars({
  data,
  color,
}: {
  data: { key: string; month: string; value: number }[];
  color: "emerald" | "red";
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const barColor = color === "emerald" ? "bg-emerald-400" : "bg-red-400";
  return (
    <div className="flex items-end gap-1 h-20">
      {data.map((d) => (
        <div key={d.key} className="flex-1 flex flex-col items-center gap-1">
          <div
            className={`w-full rounded-t ${barColor} transition-all`}
            style={{ height: `${Math.max(2, (d.value / max) * 100)}%` }}
            title={`${d.month}: ${fmtAbs(d.value)}`}
          />
          <span className="text-[9px] text-faint">{d.month}</span>
        </div>
      ))}
    </div>
  );
}

function PayeeList({
  items,
  color,
  emptyText,
}: {
  items: MiniChartExpandItem[];
  color: "emerald" | "red";
  emptyText: string;
}) {
  const textColor = color === "emerald" ? "text-pos" : "text-neg";
  if (items.length === 0) return <p className="text-xs text-faint">{emptyText}</p>;
  return (
    <div className="divide-y divide-border">
      {items.map((item, i) => {
        const inner = (
          <>
            <div className="min-w-0 flex-1">
              <span className="text-xs text-muted block break-words">{item.label}</span>
              {item.sublabel && (
                <span className="text-[10px] text-faint block">{item.sublabel}</span>
              )}
            </div>
            <span className={`text-xs font-semibold shrink-0 tabular-nums ${textColor}`}>
              {item.amount}
            </span>
          </>
        );
        return item.href ? (
          <Link
            key={i}
            href={item.href}
            className="flex items-start justify-between gap-2 py-1.5 -mx-2 px-2 rounded hover:bg-surface active:bg-surface transition-colors"
          >
            {inner}
          </Link>
        ) : (
          <div key={i} className="flex items-start justify-between gap-2 py-1.5">
            {inner}
          </div>
        );
      })}
    </div>
  );
}

export function PersonalPLSummary({
  monthlyData,
  cumulativeNet,
  total6moIncome,
  total6moSpending,
  total6moNet,
  topIncomeItems,
  topSpendingItems,
  monthBreakdown,
  rangeLabel = "Last 6 Months",
  totalsMonthCount,
  spendingInfo,
  showBreakdown = true,
  monthDrill,
}: Props) {
  const monthCount = Math.max(1, totalsMonthCount ?? monthlyData.length);
  const [open, setOpen] = useState<Set<RowKey>>(new Set());
  const toggle = (k: RowKey) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const incomeBars = monthlyData.map((d) => ({ key: d.key, month: d.month, value: d.income }));
  const spendingBars = monthlyData.map((d) => ({ key: d.key, month: d.month, value: d.spending }));

  const rows: Array<{
    key: RowKey;
    label: string;
    total: number;
    avg: number;
    signed: boolean;
    valueColor: string;
    detail: React.ReactNode;
    info?: string;
  }> = [
    {
      key: "income",
      label: "Income",
      total: total6moIncome,
      avg: total6moIncome / monthCount,
      signed: false,
      valueColor: "text-pos",
      detail: (
        <div className="space-y-4">
          <MiniBars data={incomeBars} color="emerald" />
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
              Top income sources — {rangeLabel.toLowerCase()}
            </p>
            <PayeeList items={topIncomeItems} color="emerald" emptyText="No income recorded" />
          </div>
        </div>
      ),
    },
    {
      key: "spending",
      label: "Spending",
      total: total6moSpending,
      avg: total6moSpending / monthCount,
      signed: false,
      valueColor: "text-foreground",
      info: spendingInfo,
      detail: (
        <div className="space-y-4">
          <MiniBars data={spendingBars} color="red" />
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
              Top spending payees — {rangeLabel.toLowerCase()}
            </p>
            <PayeeList items={topSpendingItems} color="red" emptyText="No spending recorded" />
          </div>
        </div>
      ),
    },
    {
      key: "net",
      label: "Net Cash Flow",
      total: total6moNet,
      avg: total6moNet / monthCount,
      signed: true,
      valueColor: total6moNet >= 0 ? "text-pos" : "text-neg",
      detail: (
        <div className="space-y-3">
          <div className="-mx-2">
            <NetWorthChart data={cumulativeNet} />
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
              Monthly net — {rangeLabel.toLowerCase()}
            </p>
            {monthBreakdown && monthBreakdown.length > 0 ? (
              <div className="-mx-5">
                <MonthBreakdownAccordion months={monthBreakdown} fromPath="/personal" />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {monthlyData.map((m) => {
                  const positive = m.net >= 0;
                  return (
                    <div
                      key={m.key}
                      className="flex items-center justify-between gap-2 py-1.5"
                    >
                      <span className="text-xs text-muted">{m.month}</span>
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          positive ? "text-pos" : "text-neg"
                        }`}
                      >
                        {positive ? "+" : "-"}
                        {fmtAbs(m.net)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="card-v3 overflow-hidden">
      <div className="px-5 py-4 flex items-baseline justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <span className="dot-accent shrink-0" aria-hidden />
            Cash Flow · {rangeLabel}
          </h2>
          <p className="text-xs text-faint mt-0.5">Income vs spending, with the net line on top</p>
        </div>
        {showBreakdown && (
          <span
            className={`text-xs font-semibold tabular-nums px-2 py-1 rounded-full shrink-0 ${
              total6moNet >= 0 ? "text-pos bg-pos/10" : "text-neg bg-neg/10"
            }`}
          >
            {total6moNet >= 0 ? "+" : "-"}
            {fmtAbs(total6moNet)} net
          </span>
        )}
      </div>
      <div className={showBreakdown ? "px-2 pb-1" : "px-2 pb-3"}>
        <CashflowTrendChart
          drill={monthDrill}
          data={monthlyData.map((m) => ({
            key: m.key,
            month: m.month,
            income: Math.round(m.income),
            spending: Math.round(m.spending),
            net: Math.round(m.net),
          }))}
        />
      </div>
      {showBreakdown && (
        <div className="divide-y divide-border border-t border-border/60">
          {rows.map((row) => {
            const isOpen = open.has(row.key);
            const sign = row.signed ? (row.total >= 0 ? "+" : "-") : "";
            return (
              <div key={row.key}>
                <button
                  type="button"
                  onClick={() => toggle(row.key)}
                  className="w-full text-left px-5 py-3.5 hover:bg-surface transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                      {row.label}
                      {row.info && <InfoDot text={row.info} />}
                    </p>
                    {monthCount > 1 && (
                      <p className="text-xs text-faint">
                        {fmtAbs(row.avg)} / mo avg
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <p className={`text-lg font-bold tabular-nums ${row.valueColor}`}>
                      {sign}
                      {fmtAbs(row.total)}
                    </p>
                    <svg
                      className={`w-3.5 h-3.5 text-faint transition-transform duration-200 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 9l-7 7-7-7"
                      />
                    </svg>
                  </div>
                </button>
                {isOpen && <div className="px-5 pb-4 pt-1 bg-surface/40">{row.detail}</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
