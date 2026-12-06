"use client";

import {
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  ReferenceLine,
} from "recharts";

type DataPoint = { month: string; value: number };

type Props = {
  data: DataPoint[];
  label: string;
  total: number;
};

/** "-$12,480" — full dollars, no "$12k"/"$1.2M". Axis width is sized to fit. */
function formatDollar(value: number) {
  const abs = Math.abs(value);
  return `${value < 0 ? "-" : ""}$${abs.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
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
  const val = payload[0].value;
  const isNeg = val < 0;
  return (
    <div className="bg-card border border-border rounded-lg shadow-lg px-3 py-2">
      <p className="text-xs text-muted mb-0.5">{label}</p>
      <p className={`text-sm font-bold ${isNeg ? "text-neg" : "text-pos"}`}>
        {isNeg ? "-" : "+"}${Math.abs(val).toLocaleString("en-US", { maximumFractionDigits: 0 })}
      </p>
    </div>
  );
}

export function MonthlyProfitChart({ data, label, total }: Props) {
  const hasNegative = data.some((d) => d.value < 0);
  const isPositive = total >= 0;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 sm:px-6 pt-5 pb-2">
        <p className="text-xs font-semibold uppercase tracking-wider text-faint mb-1">{label}</p>
        <span className={`text-3xl sm:text-4xl font-bold ${isPositive ? "text-pos" : "text-neg"}`}>
          {isPositive ? "+" : "-"}${Math.abs(Math.round(total)).toLocaleString("en-US")}
        </span>
      </div>
      <div className="px-2 pb-5">
        <ResponsiveContainer width="100%" height={180}>
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }} barCategoryGap="25%">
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
              width={68}
            />
            {hasNegative && <ReferenceLine y={0} stroke="#cbd5e1" strokeWidth={1} />}
            <Tooltip content={<CustomTooltip />} cursor={{ fill: "rgba(148,163,184,0.08)" }} />
            <Bar dataKey="value" radius={[4, 4, 0, 0]}>
              {data.map((d, i) => (
                <Cell key={i} fill={d.value >= 0 ? "#22c55e" : "#ef4444"} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}