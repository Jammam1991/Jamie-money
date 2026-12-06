"use client";

import { useState } from "react";
import { TX_DETAIL_EVENT, type TxDetailPayload } from "@/app/personal/transactions/TransactionDetailShim";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

export interface VarSpendCategory {
  cat: string;
  total: number;
  transactions: {
    id: string;
    date: string;
    payee: string | null;
    amount: number;
  }[];
}

interface Props {
  subtitle: string;
  categories: VarSpendCategory[];
  fixedCategories?: VarSpendCategory[];
  allCategories?: VarSpendCategory[];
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
  return `${months[Number(parts[1]) - 1]} ${Number(parts[2])}`;
}

const COLORS = [
  "#6366f1","#8b5cf6","#ec4899","#f59e0b",
  "#10b981","#3b82f6","#ef4444","#14b8a6",
];

function shortLabel(cat: string) {
  return cat.includes(":") ? cat.split(":").pop()! : cat;
}

interface TooltipPayload {
  name: string;
  value: number;
}

function CustomTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { name: string; value: number }[];
}) {
  if (!active || !payload?.length) return null;
  const item = payload[0] as TooltipPayload;
  return (
    <div className="bg-card border border-border rounded-lg px-3 py-2 shadow-md text-xs">
      <p className="font-semibold text-foreground">{item.name}</p>
      <p className="text-muted">${fmt(item.value)}</p>
    </div>
  );
}

export function ExpandableVarSpendingCard({ subtitle, categories, fixedCategories = [], allCategories = [] }: Props) {
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [mode, setMode] = useState<"all" | "variable" | "fixed">(
    allCategories.length > 0 ? "all" : "variable"
  );

  const activeCategories =
    mode === "all" ? allCategories : mode === "variable" ? categories : fixedCategories;
  const maxTotal = activeCategories[0]?.total ?? 1;

  const pieData = activeCategories.map((c) => ({
    name: shortLabel(c.cat),
    value: c.total,
  }));

  return (
    <div className="card-v3 overflow-hidden">
      <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">
            Top {mode === "all" ? "" : mode === "variable" ? "Variable " : "Fixed "}Spending
          </h2>
          <p className="text-xs text-faint mt-0.5">{subtitle}</p>
        </div>
        <div className="flex rounded-lg overflow-hidden border border-border shrink-0 text-xs font-medium">
          {([["all", "All"], ["variable", "Variable"], ["fixed", "Fixed"]] as const).map(
            ([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => { setMode(value); setOpenCat(null); }}
                className={`px-3 py-1 transition-colors ${mode === value ? "bg-indigo-600 text-white" : "bg-card text-muted hover:bg-surface"}`}
              >
                {label}
              </button>
            ),
          )}
        </div>
      </div>

      {activeCategories.length > 0 && (
        <div className="px-5 pt-4 pb-2">
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={pieData} margin={{ top: 4, right: 4, bottom: 40, left: 36 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#232c39" />
              <XAxis
                dataKey="name"
                tick={{ fontSize: 10, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                interval={0}
                angle={-30}
                textAnchor="end"
                dy={4}
              />
              <YAxis
                tick={{ fontSize: 10, fill: "#94a3b8" }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => `$${Math.round(v).toLocaleString("en-US")}`}
                width={58}
              />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={48}>
                {pieData.map((_, i) => (
                  <Cell key={i} fill={COLORS[i % COLORS.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      <div className="px-5 pb-5 space-y-0.5">
        {activeCategories.length === 0 ? (
          <p className="text-sm text-faint">No {mode} spending in this period.</p>
        ) : (
          activeCategories.map(({ cat, total, transactions }, idx) => {
            const pct = (total / maxTotal) * 100;
            const label = shortLabel(cat);
            const isOpen = openCat === cat;
            return (
              <div key={cat}>
                <button
                  type="button"
                  onClick={() => setOpenCat(isOpen ? null : cat)}
                  className="w-full text-left hover:bg-surface -mx-2 px-2 py-2 rounded-lg transition-colors"
                >
                  <div className="flex items-center justify-between mb-1 gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: COLORS[idx % COLORS.length] }}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{label}</p>
                        {cat.includes(":") && (
                          <p className="text-[10px] text-faint truncate">
                            {cat.split(":")[0]}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="text-right">
                        <p className="text-sm font-semibold text-foreground">${fmt(total)}</p>
                        {idx === 0 && (
                          <p className="text-[10px] text-faint">top category</p>
                        )}
                      </div>
                      <svg
                        className={`w-3 h-3 text-faint transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </div>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-surface overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: COLORS[idx % COLORS.length],
                      }}
                    />
                  </div>
                </button>

                {isOpen && (
                  <div className="mx-2 mb-2 mt-0.5 border-l-2 border-accent/30 pl-3 max-h-44 overflow-y-auto">
                    {transactions.length === 0 ? (
                      <p className="text-xs text-faint py-1">No transactions</p>
                    ) : (
                      <div className="space-y-1 py-1">
                        {transactions.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              const payload: TxDetailPayload = {
                                txId: t.id,
                                payee: t.payee,
                                amount: t.amount,
                                accountLabel: "",
                                href: window.location.pathname + window.location.search,
                              };
                              window.dispatchEvent(new CustomEvent(TX_DETAIL_EVENT, { detail: payload }));
                            }}
                            className="w-full flex items-center justify-between gap-2 -mx-1 px-1 py-0.5 rounded hover:bg-accent/10 transition-colors cursor-pointer text-left"
                          >
                            <div className="min-w-0">
                              <span className="text-xs text-muted truncate block">
                                {t.payee || "—"}
                              </span>
                              <span className="text-[10px] text-faint">
                                {fmtDate(t.date)}
                              </span>
                            </div>
                            <span className="text-xs font-semibold text-foreground shrink-0 tabular-nums">
                              ${fmt(t.amount)}
                            </span>
                          </button>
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