// The net-worth hero card, shared by all three overview pages so /personal,
// /business and /global show the same object with different numbers.
//
// Presentational only — each page works out its own assets/debts (personal
// balances + debt accounts, business cash vs business debt, everything
// combined) and hands the totals over.

import type { ReactNode } from "react";
import { NetWorthChart } from "./NetWorthChart";
import { NetWorthDetails } from "./NetWorthDetails";

function fmt(n: number) {
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function signedDollars(n: number) {
  return `${n < 0 ? "-" : ""}$${fmt(Math.abs(n))}`;
}

function fmtDelta(delta: number, prior: number) {
  const sign = delta >= 0 ? "↑" : "↓";
  const dollars = `$${Math.abs(delta).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  const pct = prior !== 0 ? ` (${((Math.abs(delta) / Math.abs(prior)) * 100).toFixed(1)}%)` : "";
  return `${sign} ${dollars}${pct}`;
}

export type NetWorthLine = {
  name: string;
  kind: "asset" | "debt";
  amount: number;
  owner: string;
};

export function NetWorthHeroCard({
  title,
  net,
  assets,
  debts,
  lines,
  delta = null,
  priorValue = null,
  chartData = [],
  action,
}: {
  /** Small caps line above the number, e.g. "Chris's Net Worth". */
  title: string;
  net: number;
  assets: number;
  debts: number;
  /** Individual accounts behind the totals, for the "View all accounts" drawer. */
  lines: NetWorthLine[];
  /** Change since the prior snapshot. Omit when the page has no history. */
  delta?: number | null;
  priorValue?: number | null;
  chartData?: { month: string; value: number }[];
  /** Optional top-right control (the personal page puts Add Balance here). */
  action?: ReactNode;
}) {
  // Assets vs debts proportional split bar. A 50/50 default keeps an empty
  // card from rendering a bar that reads as "all assets".
  const splitTotal = Math.max(0, assets) + Math.max(0, debts);
  const assetPct = splitTotal > 0 ? (Math.max(0, assets) / splitTotal) * 100 : 50;
  const hasChart = chartData.length > 1;

  return (
    <div className="card-v3 card-v3-hero">
      <div className="px-5 sm:px-7 pt-6 pb-5 flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-faint">
            <span className="dot-accent shrink-0" aria-hidden />
            {title}
          </p>
          <div className="flex items-baseline gap-3 flex-wrap mt-3">
            <span
              className={`text-[2.75rem] leading-[1.05] sm:text-5xl font-bold tracking-[-0.03em] tabular-nums break-words ${
                net < 0 ? "text-neg" : "text-foreground"
              }`}
            >
              {signedDollars(net)}
            </span>
            {delta !== null && priorValue !== null && (
              <span
                className={`text-xs font-semibold tabular-nums px-2 py-1 rounded-full ${
                  delta >= 0 ? "text-pos bg-pos/10" : "text-neg bg-neg/10"
                }`}
              >
                {fmtDelta(delta, priorValue)}
              </span>
            )}
          </div>
        </div>
        {action}
      </div>

      {/* Assets vs debts split bar */}
      <div className="px-5 sm:px-7 pb-6">
        <div className="flex h-1.5 rounded-full overflow-hidden bg-surface">
          <div
            className="bg-pos/80 rounded-l-full"
            style={{ width: `${Math.max(2, Math.min(98, assetPct))}%` }}
          />
          <div className="bg-neg/70 flex-1 rounded-r-full" />
        </div>
        <div className="flex items-center justify-between mt-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">Assets</p>
            <p className={`text-sm font-bold tabular-nums ${assets < 0 ? "text-neg" : "text-pos"}`}>{signedDollars(assets)}</p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">Debts</p>
            <p className="text-sm font-bold tabular-nums text-neg">{signedDollars(debts)}</p>
          </div>
        </div>
        <NetWorthDetails
          assets={lines.filter((b) => b.kind === "asset")}
          debts={lines.filter((b) => b.kind === "debt")}
          totalAssets={assets}
          totalDebts={debts}
        />
      </div>

      {hasChart && (
        <div className="border-t border-border/60 pt-2">
          <NetWorthChart data={chartData} />
        </div>
      )}
    </div>
  );
}
