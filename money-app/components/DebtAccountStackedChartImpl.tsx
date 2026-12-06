"use client";

import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  ResponsiveContainer,
  CartesianGrid,
} from "recharts";
import type { AccountMonthPoint, DebtAccount } from "@/lib/debt";

// Visually distinct palette — chosen to contrast well against each other.
const PALETTE = [
  "#ef4444", // red
  "#3b82f6", // blue
  "#f59e0b", // amber
  "#8b5cf6", // violet
  "#10b981", // emerald
  "#f97316", // orange
  "#ec4899", // pink
  "#14b8a6", // teal
  "#6366f1", // indigo
  "#84cc16", // lime
];

/** Full dollars — no "$1.2M" shorthand. Axis width is sized to fit. */
function fmt$(v: number) {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function CustomTooltip({
  active,
  payload,
  label,
  nameMap,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color?: string }>;
  label?: string;
  nameMap: Map<string, string>;
}) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((s, p) => s + (p.value || 0), 0);
  return (
    <div className="bg-card border border-border rounded-lg shadow-lg px-3 py-2.5 text-xs min-w-[160px]">
      <p className="font-semibold text-muted mb-2">{label}</p>
      <div className="space-y-1">
        {payload
          .filter((p) => p.value > 0)
          .map((p) => (
            <div key={p.name} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5">
                <span
                  className="inline-block w-2 h-2 rounded-full"
                  style={{ backgroundColor: p.color }}
                />
                <span className="text-muted truncate max-w-[120px]">
                  {nameMap.get(p.name) ?? p.name}
                </span>
              </span>
              <span className="font-semibold text-foreground tabular-nums">{fmt$(p.value)}</span>
            </div>
          ))}
        {payload.length > 1 && (
          <div className="border-t border-border pt-1 mt-1 flex items-center justify-between gap-4">
            <span className="text-faint">Total</span>
            <span className="font-bold text-foreground tabular-nums">{fmt$(total)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function DebtAccountStackedChart({
  data,
  accounts,
}: {
  data: AccountMonthPoint[];
  accounts: DebtAccount[];
}) {
  if (data.length < 2) return null;

  const nameMap = new Map(accounts.map((a) => [a.id, a.name]));

  // Flatten byAccount into recharts-compatible rows.
  const flat = data.map((p) => {
    const row: Record<string, number | string> = { label: p.label };
    for (const acc of accounts) {
      row[acc.id] = p.byAccount[acc.id] ?? 0;
    }
    return row;
  });

  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={flat} margin={{ top: 8, right: 12, bottom: 0, left: 8 }}>
        <defs>
          {accounts.map((acc, i) => {
            const color = PALETTE[i % PALETTE.length];
            return (
              <linearGradient key={acc.id} id={`acc-grad-${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={color} stopOpacity={0.25} />
                <stop offset="95%" stopColor={color} stopOpacity={0.05} />
              </linearGradient>
            );
          })}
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
        <YAxis
          tickFormatter={fmt$}
          tick={{ fontSize: 10, fill: "#94a3b8" }}
          axisLine={false}
          tickLine={false}
          width={64}
        />

        <Tooltip content={<CustomTooltip nameMap={nameMap} />} />
        <Legend
          wrapperStyle={{ fontSize: "11px", paddingTop: "4px" }}
          formatter={(value) => nameMap.get(value) ?? value}
        />

        {accounts.map((acc, i) => {
          const color = PALETTE[i % PALETTE.length];
          return (
            <Area
              key={acc.id}
              type="monotone"
              dataKey={acc.id}
              name={acc.id}
              stackId="1"
              stroke={color}
              fill={`url(#acc-grad-${i})`}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, strokeWidth: 0 }}
            />
          );
        })}
      </AreaChart>
    </ResponsiveContainer>
  );
}