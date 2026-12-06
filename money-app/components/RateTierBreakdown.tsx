"use client";

export type RateTier = { label: string; apr: number; balance: number };

const TIER_COLORS = [
  { bar: "#0ea5e9", bg: "bg-accent/10",    border: "border-accent/30",    text: "text-accent",    dot: "bg-sky-500"    },
  { bar: "#8b5cf6", bg: "bg-violet-50", border: "border-violet-200", text: "text-violet-700", dot: "bg-violet-500" },
  { bar: "#10b981", bg: "bg-pos/10",border: "border-pos/30",text: "text-pos",dot: "bg-emerald-500"},
  { bar: "#f59e0b", bg: "bg-warn/10",  border: "border-warn/30",  text: "text-warn",  dot: "bg-amber-500"  },
  { bar: "#ef4444", bg: "bg-neg/10",   border: "border-neg/30",   text: "text-neg",   dot: "bg-rose-500"   },
  { bar: "#6366f1", bg: "bg-accent/10", border: "border-accent/30", text: "text-accent", dot: "bg-indigo-500" },
];

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function RateTierBreakdown({ tiers }: { tiers: RateTier[] }) {
  const total = tiers.reduce((s, t) => s + t.balance, 0);
  const sorted = [...tiers].sort((a, b) => a.apr - b.apr);
  const colors = sorted.map((_, i) => TIER_COLORS[i % TIER_COLORS.length]);

  return (
    <div className="space-y-3">
      <div className="flex h-3 rounded-full overflow-hidden gap-px">
        {sorted.map((tier, i) => (
          <div
            key={i}
            style={{ width: `${(tier.balance / total) * 100}%`, backgroundColor: colors[i].bar }}
            title={`${tier.label}: $${fmt(tier.balance)} at ${tier.apr}%`}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {sorted.map((tier, i) => {
          const pct = ((tier.balance / total) * 100).toFixed(1);
          const c = colors[i];
          return (
            <div key={i} className={`rounded-lg border px-3 py-2.5 ${c.bg} ${c.border}`}>
              <div className="flex items-center gap-1.5 mb-1">
                <span className={`w-2 h-2 rounded-full shrink-0 ${c.dot}`} />
                <span className="text-[10px] font-semibold text-muted leading-tight line-clamp-1">
                  {tier.label}
                </span>
              </div>
              <p className={`text-sm font-bold tabular-nums ${c.text}`}>
                ${fmt(tier.balance)}
              </p>
              <p className="text-[10px] text-muted mt-0.5">
                {tier.apr === 0 ? "0% APR" : `${tier.apr}% APR`}
                {" · "}
                {pct}% of balance
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}