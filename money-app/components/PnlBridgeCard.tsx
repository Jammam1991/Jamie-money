"use client";

import { useEffect, useState } from "react";
import type { PnlBridge } from "@/lib/pnl-bridge";

// The same ladder, rendered identically on the Reports P&L and the P&L (Budget)
// screen, from the same server-side computation (lib/pnl-bridge.ts). Whichever
// page you're on, you can read both screens' bottom lines and see exactly what
// separates them.
//
// Three rungs are milestones — they're the numbers that appear as tiles
// somewhere in the app — and they're marked with which screen shows them. The
// rows between are the reconciling items.

type Props = {
  bridge: PnlBridge;
  periodLabel: string;
  /** Highlight the rung the host page's own tile shows. */
  highlight?: "operatingProfit" | "netOperatingIncome" | "netIncome" | "netProfit";
  defaultOpen?: boolean;
};

const money = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

type Rung =
  | { kind: "step"; label: string; value: number; op: "minus" | "plus"; note?: string }
  | { kind: "milestone"; key: string; label: string; value: number; screen: string };

/** What every ⓘ on the P&L screens points at. */
export const PNL_BRIDGE_ANCHOR = "pnl-bridge";

export function PnlBridgeCard({ bridge, periodLabel, highlight, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);

  // The ⓘ buttons scattered across the KPI tiles are plain links to this
  // card's anchor — which means they'd otherwise scroll someone to a COLLAPSED
  // row, which reads as a dead link. Opening on being targeted is what makes
  // one click go all the way to the answer.
  //
  // `hashchange` as well as mount: clicking a second ⓘ while already parked on
  // the anchor doesn't fire navigation at all in some browsers, and a re-click
  // that appears to do nothing is worse than no ⓘ.
  useEffect(() => {
    const openIfTargeted = () => {
      if (window.location.hash === `#${PNL_BRIDGE_ANCHOR}`) setOpen(true);
    };
    openIfTargeted();
    window.addEventListener("hashchange", openIfTargeted);
    return () => window.removeEventListener("hashchange", openIfTargeted);
  }, []);

  const rungs: Rung[] = [
    { kind: "step", label: "Income", value: bridge.income, op: "plus", note: "identical on both screens" },
    { kind: "step", label: "Operating expenses", value: bridge.operatingExpenses, op: "minus" },
    {
      kind: "milestone",
      key: "operatingProfit",
      label: "Operating Profit",
      value: bridge.operatingProfit,
      screen: "P&L (Budget)",
    },
    { kind: "step", label: "Interest", value: bridge.interest, op: "minus", note: "financing cost — Budget stops above this" },
    ...(bridge.jamieExpenseCategories !== 0
      ? [{ kind: "step" as const, label: "Jamie costs booked as expenses", value: bridge.jamieExpenseCategories, op: "minus" as const }]
      : []),
    {
      kind: "milestone",
      key: "netOperatingIncome",
      label: "Net Operating Income",
      value: bridge.netOperatingIncome,
      screen: "Reports",
    },
    ...(bridge.otherIncome !== 0
      ? [{ kind: "step" as const, label: "Other income", value: bridge.otherIncome, op: "plus" as const, note: "grants & forgiveness — outside Revenue" }]
      : []),
    {
      kind: "milestone",
      key: "netIncome",
      label: "Net Income",
      value: bridge.netIncome,
      screen: "Reports",
    },
    {
      kind: "step",
      // The Jamie costs step above is part of his earned pay, so this rung is the rest of it.
      label:
        bridge.jamieDrawsBeyondPay > 0.5
          ? bridge.jamieExpenseCategories !== 0 ? "Rest of Jamie's earned pay" : "Jamie's earned pay"
          : "Jamie's owner draws",
      value: bridge.jamieEquityDraws - bridge.jamieDrawsBeyondPay,
      op: "minus",
      note: bridge.jamieDrawsBeyondPay > 0.5
        ? `the ${money(bridge.jamieDrawsBeyondPay)} he drew on top sits below Net Profit`
        : "equity, not an expense — Reports never counts it",
    },
    {
      kind: "milestone",
      key: "netProfit",
      label: "Net Profit",
      value: bridge.netProfit,
      screen: "P&L (Budget)",
    },
  ];

  return (
    // `scroll-mt-24` keeps the sticky KPI bar on the Budget screen from
    // landing on top of the card the ⓘ just scrolled to.
    <div
      id={PNL_BRIDGE_ANCHOR}
      className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden scroll-mt-24"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface transition-colors"
      >
        <div className="min-w-0">
          <p className="text-xs font-semibold text-foreground">
            Why Budget and Reports show different profit
          </p>
          <p className="text-[10px] text-faint mt-0.5 truncate">
            {periodLabel} · {money(bridge.operatingProfit)} → {money(bridge.netIncome)} → {money(bridge.netProfit)}
          </p>
        </div>
        <svg
          className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M2 4l4 4 4-4" />
        </svg>
      </button>

      {open && (
        <div className="border-t border-border">
          <table className="w-full text-sm">
            <tbody>
              {rungs.map((r, i) =>
                r.kind === "milestone" ? (
                  <tr
                    key={`${r.key}-${i}`}
                    className={`border-t border-border ${
                      highlight === r.key ? "bg-accent/10" : "bg-surface/60"
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <span className="font-bold text-foreground">= {r.label}</span>
                      <span className="ml-2 text-[10px] font-semibold uppercase tracking-wider text-faint">
                        {r.screen}
                      </span>
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold tabular-nums whitespace-nowrap ${
                        r.value < 0 ? "text-neg" : "text-pos"
                      }`}
                    >
                      {money(r.value)}
                    </td>
                  </tr>
                ) : (
                  <tr key={`${r.label}-${i}`} className="border-t border-border/60">
                    <td className="px-4 py-2">
                      <span className="text-foreground">
                        {i === 0 ? "" : r.op === "minus" ? "− " : "+ "}
                        {r.label}
                      </span>
                      {r.note && (
                        <span className="block text-[10px] text-faint leading-snug">{r.note}</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted whitespace-nowrap align-top">
                      {money(r.value)}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          <p className="px-4 py-3 text-[10px] text-faint leading-relaxed border-t border-border">
            All three are correct — they answer different questions.{" "}
            <span className="text-muted">Operating Profit</span> = did the gym itself make money,
            before financing.{" "}
            <span className="text-muted">Net Income</span> = the accounting P&amp;L (what a tax
            return looks like).{" "}
            <span className="text-muted">Net Profit</span> = what&apos;s left after interest, grants
            and Jamie. Computed from the ledger with the same lens both screens are using.
          </p>
        </div>
      )}
    </div>
  );
}
