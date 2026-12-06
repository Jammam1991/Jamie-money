"use client";

import {
  ComposedChart,
  Area,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
  ReferenceLine,
} from "recharts";
import type { MonthPoint } from "@/lib/debt";

/** Full dollars — no "$1.2M" shorthand. Axis width is sized to fit. */
function fmt$(v: number) {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function fmtDelta(v: number) {
  const sign = v > 0 ? "+" : "";
  return `${sign}${fmt$(v)}`;
}

function CustomTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color?: string }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;

  const balance = payload.find((p) => p.name === "balance")?.value ?? 0;
  const interest = payload.find((p) => p.name === "interest")?.value ?? 0;
  const delta = payload.find((p) => p.name === "delta")?.value ?? 0;

  return (
    <div className="bg-card border border-border rounded-lg shadow-lg px-3 py-2.5 text-xs min-w-[140px]">
      <p className="font-semibold text-muted mb-2">{label}</p>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted">Total debt</span>
          <span className="font-bold text-foreground tabular-nums">
            {fmt$(balance)}
          </span>
        </div>
        {interest > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted">Interest</span>
            <span className="font-semibold text-warn tabular-nums">
              +{fmt$(interest)}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted">vs prior mo</span>
          <span
            className={`font-semibold tabular-nums ${
              delta < 0
                ? "text-pos"
                : delta > 0
                ? "text-neg"
                : "text-faint"
            }`}
          >
            {delta === 0 ? "—" : fmtDelta(delta)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function DebtTrendChart({ data }: { data: MonthPoint[] }) {
  if (data.length < 2) return null;

  const maxDelta = Math.max(...data.map((d) => Math.abs(d.delta)), 1);
  const maxInterest = Math.max(...data.map((d) => d.interest), 1);
  // Right-axis domain sized so bars are a reasonable fraction of the chart height
  // relative to the balance scale — we want them visible but not dominant.
  const barDomain = [-(maxDelta * 2), Math.max(maxDelta, maxInterest) * 3];

  return (
    <ResponsiveContainer width="100%" height={220}>
      <ComposedChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 8 }}>
        <defs>
          <linearGradient id="debtTrend" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.2} />
            <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
          </linearGradient>
        </defs>

        <CartesianGrid strokeDasharray="3 3" stroke="#232c39" vertical={false} />

        <XAxis
          dataKey="label"
          tick={{ fontSize: 10, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          interval="preserveStartEnd"
          minTickGap={20}
        />

        {/* Left axis: balance */}
        <YAxis
          yAxisId="bal"
          orientation="left"
          tickFormatter={fmt$}
          tick={{ fontSize: 10, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          width={64}
        />

        {/* Right axis: bars (hidden, just for scale) */}
        <YAxis
          yAxisId="bar"
          orientation="right"
          hide
          domain={barDomain}
        />

        <ReferenceLine yAxisId="bar" y={0} stroke="#232c39" strokeWidth={1} />

        <Tooltip content={<CustomTooltip />} />

        {/* Balance area */}
        <Area
          yAxisId="bal"
          type="monotone"
          dataKey="balance"
          name="balance"
          stroke="#f43f5e"
          strokeWidth={2}
          fill="url(#debtTrend)"
          dot={false}
          activeDot={{ r: 4, strokeWidth: 0, fill: "#f43f5e" }}
        />

        {/* Interest bars (amber) */}
        <Bar
          yAxisId="bar"
          dataKey="interest"
          name="interest"
          fill="#f59e0b"
          radius={[2, 2, 0, 0]}
          barSize={5}
          opacity={0.85}
        />

        {/* Delta bars (green = debt fell, rose = debt rose) */}
        <Bar
          yAxisId="bar"
          dataKey="delta"
          name="delta"
          radius={[2, 2, 0, 0]}
          barSize={5}
          opacity={0.8}
        >
          {data.map((d, i) => (
            <Cell
              key={i}
              fill={d.delta < 0 ? "#22c55e" : d.delta > 0 ? "#f43f5e" : "#cbd5e1"}
            />
          ))}
        </Bar>
      </ComposedChart>
    </ResponsiveContainer>
  );
}