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
  Cell,
  ReferenceLine,
} from "recharts";
import type { MonthPoint } from "@/lib/debt";
import { jamieBusinessDebtShare } from "@/lib/business-debt-split";

/** Full dollars — no "$1.2M" shorthand. Axis width is sized to fit. */
function fmt$(v: number) {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmt0(n: number) {
  return Math.abs(Math.round(n)).toLocaleString("en-US");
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
  const balance = payload.find((p) => p.name === "balance")?.value ?? 0;
  const delta = payload.find((p) => p.name === "delta")?.value ?? 0;
  return (
    <div className="bg-card border border-border rounded-lg shadow-lg px-3 py-2 text-xs min-w-[130px]">
      <p className="font-semibold text-muted mb-1">{label}</p>
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted">Balance</span>
        <span className="font-bold text-foreground">{fmt$(balance)}</span>
      </div>
      {delta !== 0 && (
        <div className="flex items-center justify-between gap-3 mt-0.5">
          <span className="text-muted">vs prior</span>
          <span
            className={`font-semibold ${delta < 0 ? "text-pos" : "text-neg"}`}
          >
            {delta > 0 ? "+" : ""}
            {fmt$(delta)}
          </span>
        </div>
      )}
    </div>
  );
}

export type BizDebtAccountRow = {
  id: string;
  name: string;
  balance: number;
  /** Who personally guarantees it — drives Jamie's half of the gym's cost. */
  secured_by?: "chris" | "jamie" | null;
};

function SplitRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className={`text-xs ${strong ? "font-semibold text-foreground" : "text-muted"}`}>
        {label}
      </span>
      <span
        className={`text-xs ml-3 shrink-0 tabular-nums ${
          strong ? "font-bold text-foreground" : "font-semibold text-muted"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

interface Props {
  totalDebt: number;
  trend: MonthPoint[];
  accounts: BizDebtAccountRow[];
  /** Live `Due to Chris` net from loadDueToChris(). 0 falls back to the last
   *  known good figure rather than handing Jamie half the gym for free. */
  dueToChris?: number;
}

export function BoxingRxDebtCard({ totalDebt, trend, accounts, dueToChris = 0 }: Props) {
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

  // Scroll to the most recent data (right end) on initial render
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [containerWidth]);

  const split = jamieBusinessDebtShare(accounts, dueToChris);
  const hasTrend = trend.length >= 2;
  // A chart can only sum the accounts that have a balance on record. When the
  // earliest month covers fewer accounts than the latest one, the step where
  // coverage grows is composition, not borrowing — say so under the chart
  // rather than letting it read as a jump in debt.
  const firstCoverage = trend[0]?.accounts ?? 0;
  const lastCoverage = trend[trend.length - 1]?.accounts ?? 0;
  const partialEarlyCoverage =
    firstCoverage > 0 && lastCoverage > firstCoverage;
  const chartWidth = Math.max(containerWidth - 40, trend.length * 48);
  const maxDelta = Math.max(...trend.map((d) => Math.abs(d.delta)), 1);
  const barDomain = [-(maxDelta * 2), maxDelta * 3];

  return (
    <div
      ref={containerRef}
      className="card-v3 overflow-hidden"
    >
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full text-left px-5 pt-4 pb-3 flex items-start justify-between cursor-pointer hover:bg-surface transition-colors"
      >
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1">
            What the Gym Owes Banks
          </p>
          <p className="text-2xl font-bold text-neg">${fmt0(totalDebt)}</p>
          <p className="text-[11px] text-faint mt-0.5">
            Loans and cards in the gym&apos;s own name — not what it owes you
          </p>
          <p className="text-[11px] text-muted mt-1.5 leading-snug">
            Jamie&apos;s half: he owes you ${fmt0(split.jamieOnPersonal)} toward
            the personal debt you took on for the gym
          </p>
        </div>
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
      </button>

      {hasTrend && (
        <div className="px-5 pb-3">
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-[9px] font-semibold uppercase tracking-wider text-faint">
              Balance over time — scroll to explore
            </p>
            <div className="flex items-center gap-3 text-[9px] text-faint">
              <span className="flex items-center gap-1">
                <span className="inline-block w-1.5 h-1.5 rounded-sm bg-rose-400" />{" "}
                Added
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block w-1.5 h-1.5 rounded-sm bg-emerald-400" />{" "}
                Reduced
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
                <linearGradient id="bizDebtGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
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
                yAxisId="bal"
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
              <ReferenceLine
                yAxisId="bar"
                y={0}
                stroke="#232c39"
                strokeWidth={1}
              />
              <Tooltip content={<ChartTooltip />} />
              <Area
                yAxisId="bal"
                type="monotone"
                dataKey="balance"
                name="balance"
                stroke="#f43f5e"
                strokeWidth={2}
                fill="url(#bizDebtGrad)"
                dot={false}
                activeDot={{ r: 3, strokeWidth: 0, fill: "#f43f5e" }}
              />
              <Bar
                yAxisId="bar"
                dataKey="delta"
                name="delta"
                radius={[2, 2, 0, 0]}
                barSize={5}
                opacity={0.8}
              >
                {trend.map((d, i) => (
                  <Cell
                    key={i}
                    fill={
                      d.delta < 0
                        ? "#22c55e"
                        : d.delta > 0
                          ? "#f43f5e"
                          : "#cbd5e1"
                    }
                  />
                ))}
              </Bar>
            </ComposedChart>
          </div>
          {partialEarlyCoverage && (
            <p className="text-[9px] text-faint leading-snug mt-1">
              Earlier months cover only {firstCoverage} of {lastCoverage}{" "}
              accounts — the step up is when the rest first had a balance on
              record, not new borrowing.
            </p>
          )}
        </div>
      )}

      {open && (
        <div className="border-t border-border px-5 pb-4 pt-3 space-y-4">
          {accounts.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
                Direct Business Debt
              </p>
              <div className="space-y-1.5">
                {accounts.map((acct) => (
                  <div key={acct.id} className="flex items-center justify-between">
                    <span className="text-xs text-muted truncate">
                      {acct.name}
                    </span>
                    <span className="text-xs font-semibold text-foreground ml-3 shrink-0">
                      ${fmt0(acct.balance)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
              Jamie&apos;s Share of Personal Debt Used for Business
            </p>
            <div className="space-y-1.5">
              <SplitRow
                label="The gym's own debt"
                value={`$${fmt0(split.directBusinessDebt)}`}
              />
              <SplitRow
                label="Personal debt used for the business"
                value={`$${fmt0(split.personalUsedForBusiness)}`}
              />
              <SplitRow
                label="What the gym cost, all in"
                value={`$${fmt0(split.combined)}`}
              />
              <SplitRow
                label="Jamie's half (50%)"
                value={`$${fmt0(split.jamieHalf)}`}
              />
              <SplitRow
                label="Less business loans in his name"
                value={`−$${fmt0(split.directBusinessDebt)}`}
              />
            </div>
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-border">
              <span className="text-xs font-semibold text-foreground">
                Jamie owes on the personal debt
              </span>
              <span className="text-sm font-bold text-foreground tabular-nums">
                ${fmt0(split.jamieOnPersonal)}
              </span>
            </div>
            <p className="text-[10px] text-faint mt-2 leading-snug">
              He pays the ${fmt0(split.directBusinessDebt)} of business loans
              directly, since his name is on them. The rest of his half comes
              out of the personal debt.
            </p>
          </div>

          <p className="text-[10px] text-faint leading-snug border-t border-border pt-3">
            The personal debt used for the business is already counted inside
            your personal debt — it is not added to the total again.
          </p>
        </div>
      )}
    </div>
  );
}