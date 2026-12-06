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

type DataPoint = { month: string; value: number };

type Props = {
  data: DataPoint[];
};

function formatDollar(value: number) {
  const abs = Math.abs(value);
  return `${value < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function CustomTooltip({ active, payload, label }: { active?: boolean; payload?: { value: number }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  const val = payload[0].value;
  const isNeg = val < 0;
  return (
    <div className="bg-card border border-border rounded-lg shadow-lg px-3 py-2">
      <p className="text-xs text-muted mb-0.5">{label}</p>
      <p className={`text-sm font-bold ${isNeg ? "text-neg" : "text-pos"}`}>
        {isNeg ? "-" : ""}${Math.abs(val).toLocaleString()}
      </p>
    </div>
  );
}

export function NetWorthChart({ data }: Props) {
  const min = Math.min(...data.map((d) => d.value));
  const max = Math.max(...data.map((d) => d.value));
  const latest = data[data.length - 1]?.value ?? 0;
  const isNegative = latest < 0;

  const gradientId = isNegative ? "chartRed" : "chartGreen";
  const strokeColor = isNegative ? "#ef4444" : "#22c55e";
  const gradientStart = isNegative ? "rgba(239,68,68,0.15)" : "rgba(34,197,94,0.15)";

  return (
    <ResponsiveContainer width="100%" height={180}>
      <AreaChart data={data} margin={{ top: 5, right: 8, bottom: 0, left: 8 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={strokeColor} stopOpacity={0.2} />
            <stop offset="95%" stopColor={strokeColor} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#232c39" vertical={false} />
        <XAxis
          dataKey="month"
          tick={{ fontSize: 10, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          interval={0}
          minTickGap={0}
        />
        <YAxis
          tickFormatter={formatDollar}
          tick={{ fontSize: 11, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          width={40}
          domain={[Math.floor(min * 1.1), Math.ceil(max * 0.9)]}
        />
        <Tooltip content={<CustomTooltip />} />
        <Area
          type="monotone"
          dataKey="value"
          stroke={strokeColor}
          strokeWidth={2}
          fill={`url(#${gradientId})`}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 0 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}