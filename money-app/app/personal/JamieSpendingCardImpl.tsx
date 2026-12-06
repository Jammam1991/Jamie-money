"use client";

import { useState } from "react";
import Link from "next/link";
import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

type JamieTx = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
};

const LOAN_CAT = "Private Loans:Jamie";
const GIFT_CAT = "Gifts:Jamie Gift";
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function pad2(n: number) { return String(n).padStart(2, "0"); }

function fmtShort(n: number) {
  return `$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtFull(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(d: string) {
  return new Date(d + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

export function JamieSpendingCard({
  jamieTxs,
  monthStart,
  monthLabel,
}: {
  jamieTxs: JamieTx[];
  monthStart: string;
  monthLabel: string;
}) {
  const [open, setOpen] = useState(false);

  const mtd = jamieTxs.filter((t) => t.date >= monthStart);
  // Both Jamie loan categories — the joint-account one is Jamie's too.
  const loans = mtd.filter((t) => t.amount < 0 && t.category?.startsWith(LOAN_CAT));
  // A gift refund (credit) nets the gift, as on the page's Jamie tile.
  const gifts = mtd.filter((t) => t.category === GIFT_CAT);

  const loansTotal = loans.reduce((s, t) => s + Math.abs(t.amount), 0);
  const giftsTotal = Math.max(0, gifts.reduce((s, t) => s - t.amount, 0));
  const combined = loansTotal + giftsTotal;

  // Build last-6-months chart data from the full jamieTxs dataset
  const now = new Date();
  const chartData = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
    const total = jamieTxs
      .filter((t) => t.amount < 0 && t.date.startsWith(key))
      .reduce((s, t) => s + Math.abs(t.amount), 0);
    return { month: MONTHS[d.getMonth()], total, isCurrent: i === 5 };
  });

  const txParams = (cat: string) =>
    `period=this_month&q=&category=${encodeURIComponent(cat)}`;

  return (
    <div className="card-v3 overflow-hidden">
      <button
        onClick={() => setOpen((v) => !v)}
        className={`w-full px-5 py-4 flex items-center justify-between gap-3 text-left${open ? " border-b border-border" : ""}`}
      >
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">Jamie Spending</h2>
          <p className="text-xs text-faint mt-0.5">{monthLabel} · month-to-date</p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="text-right">
            <p className="text-lg font-bold text-foreground">{fmtShort(combined)}</p>
            <p className="text-[10px] text-faint">combined</p>
          </div>
          <svg
            className={`w-4 h-4 text-faint transition-transform${open ? " rotate-180" : ""}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {open && (
        <>
          <div className="px-4 pt-4 pb-2">
            <p className="text-[11px] text-faint mb-2 font-medium uppercase tracking-wide">
              Last 6 months
            </p>
            <ResponsiveContainer width="100%" height={110}>
              <BarChart
                data={chartData}
                barSize={30}
                margin={{ top: 4, right: 4, bottom: 0, left: 0 }}
              >
                <XAxis
                  dataKey="month"
                  tick={{ fontSize: 11, fill: "#94a3b8" }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis hide />
                <Tooltip
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  formatter={(v: any) => [
                    `$${Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`,
                    "Spent",
                  ]}
                  contentStyle={{
                    fontSize: 12,
                    borderRadius: 8,
                    background: "#161c25",
                    color: "#e6edf3",
                    border: "1px solid #232c39",
                    boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
                  }}
                  cursor={{ fill: "var(--surface-2)" }}
                />
                <Bar dataKey="total" radius={[4, 4, 0, 0]}>
                  {chartData.map((entry, i) => (
                    <Cell
                      key={i}
                      fill={entry.isCurrent ? "#10b981" : "#cbd5e1"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="divide-y divide-border">
            <Row
              label="Private Loans"
              sublabel={`${loans.length} txn${loans.length === 1 ? "" : "s"}`}
              total={loansTotal}
              txs={loans}
              href={`/personal/transactions?${txParams(LOAN_CAT)}`}
            />
            <Row
              label="Gifts"
              sublabel={`${gifts.length} txn${gifts.length === 1 ? "" : "s"}`}
              total={giftsTotal}
              txs={gifts}
              href={`/personal/transactions?${txParams(GIFT_CAT)}`}
            />
          </div>
        </>
      )}
    </div>
  );
}

function Row({
  label,
  sublabel,
  total,
  txs,
  href,
}: {
  label: string;
  sublabel: string;
  total: number;
  txs: JamieTx[];
  href: string;
}) {
  return (
    <div className="px-5 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{label}</p>
          <p className="text-xs text-faint">{sublabel}</p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-sm font-bold text-foreground">{fmtShort(total)}</p>
          <Link
            href={href}
            className="text-[10px] font-medium text-pos hover:text-pos"
          >
            view →
          </Link>
        </div>
      </div>
      {txs.length > 0 && (
        <div className="mt-2 space-y-0.5">
          {txs
            .slice()
            .sort((a, b) => b.date.localeCompare(a.date))
            .slice(0, 5)
            .map((t) => (
              <div
                key={t.id}
                className="flex items-center justify-between text-[11px] text-muted"
              >
                <span className="truncate">
                  {fmtDate(t.date)} · {t.payee || "—"}
                </span>
                <span className={`tabular-nums font-medium ${t.amount > 0 ? "text-pos" : "text-muted"}`}>
                  {t.amount > 0 ? "+" : ""}${fmtFull(Math.abs(t.amount))}
                </span>
              </div>
            ))}
          {txs.length > 5 && (
            <p className="text-[10px] text-faint mt-0.5">
              + {txs.length - 5} more
            </p>
          )}
        </div>
      )}
    </div>
  );
}