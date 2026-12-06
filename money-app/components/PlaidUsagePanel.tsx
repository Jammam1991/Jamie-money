import type { PlaidUsage } from "@/lib/plaid-usage";

// Compact read-only panel: how many billed Plaid calls the app made this month,
// with last month for comparison. Balance shows against its 125/mo ($12.50) cap.
export function PlaidUsagePanel({
  current,
  previous,
}: {
  current: PlaidUsage;
  previous: PlaidUsage;
}) {
  const rows: { label: string; now: number; prev: number; suffix?: string }[] = [
    { label: "Debt checks", now: current.liabilities, prev: previous.liabilities },
    { label: "Investment checks", now: current.investments, prev: previous.investments },
    { label: "Balance checks", now: current.balance, prev: previous.balance, suffix: " / 125 cap" },
    {
      label: "Bank re-checks",
      now: current.transactionsRefresh,
      prev: previous.transactionsRefresh,
      suffix: " / 150 cap",
    },
  ];

  return (
    <div className="mb-5 rounded-xl border border-border bg-card p-4">
      <div className="flex items-baseline justify-between gap-2 mb-3">
        <h3 className="text-sm font-semibold text-foreground">Plaid usage this month</h3>
        <span className="text-[11px] text-faint">resets on the 1st · vs. last month</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {rows.map((r) => {
          const delta = r.now - r.prev;
          return (
            <div key={r.label} className="rounded-lg bg-surface px-3 py-2">
              <p className="text-[11px] text-muted">{r.label}</p>
              <p className="text-lg font-semibold text-foreground tabular-nums">
                {r.now}
                {r.suffix && <span className="text-xs font-normal text-faint">{r.suffix}</span>}
              </p>
              <p className="text-[11px] text-faint tabular-nums">
                last mo {r.prev}
                {delta !== 0 && (
                  <span className={delta < 0 ? "text-pos" : "text-neg"}>
                    {" "}
                    ({delta > 0 ? "+" : ""}
                    {delta})
                  </span>
                )}
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-faint leading-snug">
        Fewer checks = a smaller Plaid bill. Set an account to a slower refresh
        frequency below to cut its bank&apos;s checks. &ldquo;Bank re-checks&rdquo; are
        the ones a Sync click makes when a bank&apos;s data is more than a few
        hours old.
      </p>
    </div>
  );
}
