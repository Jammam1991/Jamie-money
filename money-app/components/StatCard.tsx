type Props = {
  label: string;
  value: string;
  sub?: string;
  trend?: "up" | "down" | "neutral";
  trendValue?: string;
  accent?: "emerald" | "blue" | "amber" | "red" | "zinc";
};

const ACCENT_MAP = {
  emerald: "text-pos",
  blue: "text-accent",
  amber: "text-warn",
  red: "text-neg",
  zinc: "text-foreground",
};

export function StatCard({ label, value, sub, trend, trendValue, accent = "zinc" }: Props) {
  const trendColor =
    trend === "up" ? "text-pos" : trend === "down" ? "text-neg" : "text-muted";
  const trendArrow = trend === "up" ? "↑" : trend === "down" ? "↓" : "→";

  return (
    // The number is the point of the card, so it gets the size. The label is
    // demoted to a small tracked caption above it rather than competing.
    <div className="bg-card rounded-2xl p-5">
      <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-faint mb-2">{label}</p>
      <p className={`text-3xl font-bold tracking-tight ${ACCENT_MAP[accent]}`}>{value}</p>
      {(sub || trendValue) && (
        <div className="flex items-center gap-2 mt-2">
          {sub && <p className="text-xs text-faint">{sub}</p>}
          {trendValue && (
            <span className={`text-xs font-semibold ${trendColor}`}>
              {trendArrow} {trendValue}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
