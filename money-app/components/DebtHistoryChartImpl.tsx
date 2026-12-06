"use client";

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";

type Point = { date: string; label: string; balance: number };

function formatDollar(v: number) {
  const abs = Math.abs(v);
  return `${v < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function CustomTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { value: number }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-card border border-border rounded-lg shadow-lg px-3 py-2">
      <p className="text-xs text-muted mb-0.5">{label}</p>
      <p className="text-sm font-bold text-foreground tabular-nums">
        ${payload[0].value.toLocaleString()}
      </p>
    </div>
  );
}

/** Renders a small balance-over-time area chart. Expects newest-first input but renders oldest-first. */
export function DebtHistoryChart({ data }: { data: Point[] }) {
  if (data.length === 0) return null;
  const ordered = [...data].reverse(); // oldest → newest for the chart
  const min = Math.min(0, ...ordered.map((d) => d.balance));
  const max = Math.max(1, ...ordered.map((d) => d.balance));

  return (
    <ResponsiveContainer width="100%" height={160}>
      <AreaChart data={ordered} margin={{ top: 5, right: 8, bottom: 0, left: 8 }}>
        <defs>
          <linearGradient id="debtBalance" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.25} />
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
          minTickGap={16}
        />
        <YAxis
          tickFormatter={formatDollar}
          tick={{ fontSize: 11, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          width={40}
          domain={[Math.floor(min), Math.ceil(max * 1.05)]}
        />
        <Tooltip content={<CustomTooltip />} />
        <Area
          type="monotone"
          dataKey="balance"
          stroke="#f43f5e"
          strokeWidth={2}
          fill="url(#debtBalance)"
          dot={{ r: 2.5, strokeWidth: 0, fill: "#f43f5e" }}
          activeDot={{ r: 4, strokeWidth: 0 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}