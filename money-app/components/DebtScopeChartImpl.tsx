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
import type { ScopedMonthPoint, DebtScope } from "@/lib/debt";
import { fmtMoney } from "@/lib/debt";

const SCOPE_COLOR: Record<DebtScope, string> = {
  chris: "#3b82f6",
  jamie: "#8b5cf6",
  joint: "#f59e0b",
  business: "#ef4444",
  lennon: "#10b981",
};

const SCOPE_LABEL: Record<DebtScope, string> = {
  chris: "Chris",
  jamie: "Jamie",
  joint: "Joint",
  business: "Business",
  lennon: "Lennon",
};

const SCOPES: DebtScope[] = ["chris", "jamie", "joint", "business", "lennon"];

// Full dollars everywhere — no "$340k"/"$1.2M" shorthand. The Y-axis gutter is
// sized to fit the longest tick instead of shortening the number to fit it.
function fmt$(v: number) {
  return `$${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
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
                <span className="text-muted">
                  {SCOPE_LABEL[p.name as DebtScope] ?? p.name}
                </span>
              </span>
              <span className="font-semibold text-foreground tabular-nums">
                {fmt$(p.value)}
              </span>
            </div>
          ))}
        <div className="border-t border-border pt-1 mt-1 flex items-center justify-between gap-4">
          <span className="text-faint">Total</span>
          <span className="font-bold text-foreground tabular-nums">{fmt$(total)}</span>
        </div>
      </div>
    </div>
  );
}

export function DebtScopeChart({
  data,
  activeScopes,
}: {
  data: ScopedMonthPoint[];
  activeScopes: DebtScope[];
}) {
  if (data.length < 2) return null;

  // Flatten byScope into the chart data shape recharts expects.
  const flat = data.map((p) => {
    const row: Record<string, number | string> = { label: p.label };
    for (const scope of activeScopes) {
      row[scope] = p.byScope[scope] ?? 0;
    }
    return row;
  });

  return (
    <ResponsiveContainer width="100%" height={220}>
      <AreaChart data={flat} margin={{ top: 8, right: 12, bottom: 0, left: 8 }}>
        <defs>
          {activeScopes.map((scope) => (
            <linearGradient key={scope} id={`grad-${scope}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={SCOPE_COLOR[scope]} stopOpacity={0.25} />
              <stop offset="95%" stopColor={SCOPE_COLOR[scope]} stopOpacity={0.05} />
            </linearGradient>
          ))}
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

        <Tooltip content={<CustomTooltip />} />
        <Legend
          wrapperStyle={{ fontSize: "11px", paddingTop: "4px" }}
          formatter={(value) => SCOPE_LABEL[value as DebtScope] ?? value}
        />

        {activeScopes.map((scope) => (
          <Area
            key={scope}
            type="monotone"
            dataKey={scope}
            name={scope}
            stackId="1"
            stroke={SCOPE_COLOR[scope]}
            fill={`url(#grad-${scope})`}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, strokeWidth: 0 }}
          />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

export { SCOPES as ALL_SCOPES, SCOPE_COLOR, SCOPE_LABEL };
export function fmtMoneySummary(n: number) { return fmtMoney(n, { decimals: 0 }); }