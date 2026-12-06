import type { ReactNode } from "react";

function fmtMoney(n: number) {
  const abs = Math.abs(n);
  return `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type Props = {
  title?: string;
  badge?: string;
  monthlyIncome: number;
  monthlyExpenses: number;
  monthlyNet: number;
  action?: ReactNode;
};

export function RecurringSummaryHeader({
  title = "Recurring",
  badge,
  monthlyIncome,
  monthlyExpenses,
  monthlyNet,
  action,
}: Props) {
  const netPositive = monthlyNet >= 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-xl font-bold text-foreground truncate">{title}</h1>
          {badge && (
            <span className="text-xs px-2 py-0.5 rounded-full bg-accent/10 text-accent font-semibold whitespace-nowrap">
              {badge}
            </span>
          )}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <div className="rounded-xl border border-border bg-card px-3 py-2.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">Income</div>
          <div className="mt-0.5 text-base font-semibold text-pos tabular-nums truncate">
            +{fmtMoney(monthlyIncome)}
          </div>
          <div className="text-[10px] text-faint">per month</div>
        </div>

        <div className="rounded-xl border border-border bg-card px-3 py-2.5 shadow-sm">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-faint">Payments</div>
          <div className="mt-0.5 text-base font-semibold text-neg tabular-nums truncate">
            −{fmtMoney(monthlyExpenses)}
          </div>
          <div className="text-[10px] text-faint">per month</div>
        </div>

        <div
          className={`rounded-xl border px-3 py-2.5 shadow-sm col-span-2 sm:col-span-1 ${
            netPositive
              ? "border-pos/30 bg-pos/10"
              : "border-neg/30 bg-neg/10"
          }`}
        >
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">Net</div>
          <div
            className={`mt-0.5 text-xl font-bold tabular-nums truncate ${
              netPositive ? "text-pos" : "text-neg"
            }`}
          >
            {netPositive ? "+" : "−"}
            {fmtMoney(Math.abs(monthlyNet))}
          </div>
          <div className="text-[10px] text-muted">per month</div>
        </div>
      </div>
    </div>
  );
}