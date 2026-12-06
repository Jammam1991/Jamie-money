"use client";

import { useRef, useState } from "react";
import {
  ComposedChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  ReferenceLine,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import { MonthDrillPanel } from "@/components/MonthDrillPanel";
import type { MonthDrillMap } from "@/lib/month-drill";

export type CashflowPoint = {
  /** YYYY-MM. Identifies the bar (short labels repeat across years) and keys the drill-down. */
  key?: string;
  month: string;
  income: number;
  spending: number;
  net: number;
};

/** "-$12,480" — full dollars, no "12k"/"1.2k". Axis width is sized to fit. */
function fmtShort(n: number) {
  const abs = Math.abs(n);
  return `${n < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

const idOf = (p: CashflowPoint) => p.key ?? p.month;

/** "2026-11" → "Nov 2026"; falls back to the short label. */
function titleOf(p: CashflowPoint) {
  if (!p.key || !/^\d{4}-\d{2}$/.test(p.key)) return p.month;
  return `${p.month} ${p.key.slice(0, 4)}`;
}

export function CashflowTrendChart({ data, drill }: { data: CashflowPoint[]; drill?: MonthDrillMap }) {
  const [activeData, setActiveData] = useState<CashflowPoint | null>(null);
  // Ref flag: Bar onClick fires first (bubbles bottom-up), sets this true.
  // ComposedChart onClick fires next; if flag is set, it was a bar click — skip dismiss.
  const barWasClicked = useRef(false);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function handleBarClick(barData: any) {
    barWasClicked.current = true;
    const point = barData as CashflowPoint;
    setActiveData((prev) => (prev && idOf(prev) === idOf(point) ? null : point));
  }

  function handleChartClick() {
    if (barWasClicked.current) {
      barWasClicked.current = false;
      return;
    }
    // Tapped chart background — dismiss the panel
    setActiveData(null);
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-2 pb-2 text-[11px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" aria-hidden />
          Net positive (in &gt; out)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-red-400" aria-hidden />
          Net negative (out &gt; in)
        </span>
        <span className="text-faint ml-auto hidden sm:inline">
          {drill ? "Tap a month to dig in" : "Tap a month for detail"}
        </span>
      </div>
      <ResponsiveContainer width="100%" height={200}>
        <ComposedChart
          data={data}
          margin={{ top: 8, right: 8, bottom: 0, left: 4 }}
          barGap={3}
          onClick={handleChartClick}
        >
          <defs>
            <linearGradient id="cfNetPos" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34d399" stopOpacity={0.95} />
              <stop offset="100%" stopColor="#34d399" stopOpacity={0.45} />
            </linearGradient>
            <linearGradient id="cfNetNeg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f87171" stopOpacity={0.85} />
              <stop offset="100%" stopColor="#f87171" stopOpacity={0.35} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#232c39" vertical={false} />
          <XAxis
            dataKey="month"
            tick={{ fontSize: 10, fill: "#94a3b8" }}
            axisLine={false}
            tickLine={false}
            interval={0}
          />
          <YAxis
            // Always include $0 so every bar grows from the zero line. Left to
            // itself the axis hugged the data, so an all-negative run started
            // at -$3,000 and a -$3,200 month looked like almost nothing.
            domain={[(min: number) => Math.min(0, min), (max: number) => Math.max(0, max)]}
            tickFormatter={fmtShort}
            tick={{ fontSize: 10, fill: "#64748b" }}
            axisLine={false}
            tickLine={false}
            width={58}
          />
          <ReferenceLine y={0} stroke="#2d3848" />
          <Bar
            dataKey="net"
            radius={[5, 5, 0, 0]}
            maxBarSize={28}
            onClick={handleBarClick}
          >
            {data.map((d) => (
              <Cell
                key={idOf(d)}
                fill={d.net >= 0 ? "url(#cfNetPos)" : "url(#cfNetNeg)"}
              />
            ))}
          </Bar>
        </ComposedChart>
      </ResponsiveContainer>
      {activeData && (
        <MonthDrillPanel
          key={idOf(activeData)}
          title={titleOf(activeData)}
          income={activeData.income}
          spending={activeData.spending}
          net={activeData.net}
          drill={activeData.key ? drill?.[activeData.key] : undefined}
          onClose={() => setActiveData(null)}
        />
      )}
    </div>
  );
}
