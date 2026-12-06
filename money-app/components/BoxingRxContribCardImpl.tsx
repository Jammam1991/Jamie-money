"use client";

import { useEffect, useRef, useState } from "react";
import {
  ComposedChart,
  Area,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";

/** Full dollars — no "$1.2M" shorthand. Axis width is sized to fit. */
function fmt$(v: number) {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmt0(n: number) {
  return Math.abs(Math.round(n)).toLocaleString("en-US");
}

function fmtDate(d: string) {
  const parts = d.split("-");
  if (parts.length < 3) return d;
  const months = [
    "Jan","Feb","Mar","Apr","May","Jun",
    "Jul","Aug","Sep","Oct","Nov","Dec",
  ];
  return `${months[Number(parts[1]) - 1]} ${Number(parts[2])}, ${parts[0]}`;
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  const cumulative = payload.find((p) => p.name === "cumulative")?.value ?? 0;
  const amount = payload.find((p) => p.name === "amount")?.value ?? 0;
  return (
    <div className="bg-card border border-border rounded-lg shadow-lg px-3 py-2 text-xs min-w-[140px]">
      <p className="font-semibold text-muted mb-1">{label}</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted">Total sent</span>
        <span className="font-bold text-foreground">{fmt$(cumulative)}</span>
      </div>
      {amount > 0 && (
        <div className="flex items-center justify-between gap-3 mt-0.5">
          <span className="text-muted">This month</span>
          <span className="font-semibold text-pos">
            +{fmt$(amount)}
          </span>
        </div>
      )}
    </div>
  );
}

export type ContribPoint = {
  month: string;
  label: string;
  amount: number;
  cumulative: number;
};

export type ContribTxn = {
  date: string;
  name: string | null;
  amount: number;
  href: string;
};

interface Props {
  totalContribs: number;
  trend: ContribPoint[];
  transactions: ContribTxn[];
  /** The line under the number — what this total is made of. Callers that
   *  fold extra sources in (the Overview adds personal-card gym charges) say
   *  so here; the default is the plain books-only figure. */
  subtitle?: string;
}

export function BoxingRxContribCard({
  totalContribs,
  trend,
  transactions,
  subtitle = "Owner money you put in, per the gym's books (all time)",
}: Props) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(400);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(el.offsetWidth);
    const ro = new ResizeObserver(() => setContainerWidth(el.offsetWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scroll to most recent data (right end) on initial render
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [containerWidth]);

  const hasTrend = trend.length >= 2;
  const chartWidth = Math.max(containerWidth - 40, trend.length * 48);
  const maxAmount = Math.max(...trend.map((d) => d.amount), 1);
  const barDomain = [0, maxAmount * 4];

  return (
    <div
      ref={containerRef}
      className="card-v3 overflow-hidden"
    >
      <button
        onClick={() => transactions.length > 0 && setOpen((o) => !o)}
        disabled={transactions.length === 0}
        className={`w-full text-left px-5 pt-4 pb-3 flex items-start justify-between ${
          transactions.length > 0
            ? "cursor-pointer hover:bg-surface transition-colors"
            : "cursor-default"
        }`}
      >
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
            Your Money Into the Gym
          </p>
          <p className="text-2xl font-bold text-pos">
            ${fmt0(totalContribs)}
          </p>
          <p className="text-[11px] text-faint mt-0.5">
            {subtitle}
          </p>
        </div>
        {transactions.length > 0 && (
          <svg
            className={`w-4 h-4 text-faint shrink-0 mt-1 ml-2 transition-transform duration-200 ${
              open ? "rotate-180" : ""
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
        )}
      </button>

      {hasTrend && (
        <div className="px-5 pb-3">
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-[9px] font-semibold uppercase tracking-wider text-faint">
              Cumulative contributions — scroll to explore
            </p>
            <div className="flex items-center gap-3 text-[9px] text-faint">
              <span className="flex items-center gap-1">
                <span className="inline-block w-1.5 h-1.5 rounded-sm bg-emerald-400" />{" "}
                Monthly
              </span>
            </div>
          </div>
          <div
            ref={scrollRef}
            className="overflow-x-auto"
            style={{ WebkitOverflowScrolling: "touch" } as React.CSSProperties}
          >
            <ComposedChart
              width={chartWidth}
              height={200}
              data={trend}
              margin={{ top: 8, right: 12, bottom: 0, left: 8 }}
            >
              <defs>
                <linearGradient
                  id="bizContribGrad"
                  x1="0"
                  y1="0"
                  x2="0"
                  y2="1"
                >
                  <stop offset="5%" stopColor="#22c55e" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#232c39"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 9, fill: "#94a3b8" }}
                axisLine={false}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                yAxisId="cum"
                orientation="left"
                tickFormatter={fmt$}
                tick={{ fontSize: 9, fill: "#94a3b8" }}
                axisLine={false}
                tickLine={false}
                width={58}
              />
              <YAxis
                yAxisId="bar"
                orientation="right"
                hide
                domain={barDomain}
              />
              <Tooltip content={<ChartTooltip />} />
              <Area
                yAxisId="cum"
                type="monotone"
                dataKey="cumulative"
                name="cumulative"
                stroke="#22c55e"
                strokeWidth={2}
                fill="url(#bizContribGrad)"
                dot={false}
                activeDot={{ r: 3, strokeWidth: 0, fill: "#22c55e" }}
              />
              <Bar
                yAxisId="bar"
                dataKey="amount"
                name="amount"
                fill="#22c55e"
                radius={[2, 2, 0, 0]}
                barSize={5}
                opacity={0.65}
              />
            </ComposedChart>
          </div>
        </div>
      )}

      {open && transactions.length > 0 && (
        <div className="border-t border-border px-5 pb-4 pt-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
            All contributions ({transactions.length})
          </p>
          <div className="space-y-1 max-h-64 overflow-y-auto">
            {transactions
              .slice()
              .sort((a, b) => b.date.localeCompare(a.date))
              .map((txn, i) => (
                <a
                  key={i}
                  href={txn.href}
                  className="flex items-center justify-between hover:bg-surface -mx-2 px-2 py-1 rounded transition-colors"
                >
                  <div className="min-w-0">
                    <span className="text-xs text-foreground font-medium truncate block">
                      {txn.name ?? "Contribution"}
                    </span>
                    <span className="text-[10px] text-faint">
                      {fmtDate(txn.date)}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-pos ml-3 shrink-0">
                    +${fmt0(txn.amount)}
                  </span>
                </a>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}