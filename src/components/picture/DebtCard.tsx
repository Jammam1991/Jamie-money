"use client";

import { useState } from "react";
import { money } from "@/lib/data";
import { settlementBeyondGymShare } from "@/lib/monthlyExtras";

// The Debt card on Financial Picture: one big number, a switch between the
// whole household's debt and Jamie's part of it, and what's been added
// lately. Chris, 2026-11-08: "Have toggles (1. Total Joint Debt 2. Jamie
// Responsible Total). Recent Debt (This month, This year added debt)".
// Chris, 2026-12-05: the joint total is Money App's "spending debt", which
// leaves out TD Bank and the car loans (see debtTotals). Then: "make another
// section next to Jamie responsible, Jamie Secured. This would show all the
// debt secured in his name", and "a toggle (Current vs. Future)" that uses
// Money App's refinance plan — where things stand once its waves (pay-downs,
// refinances) have landed (see refinanceFuture).
// Chris, 2026-12-05: "add the same neg equity toggle to the card" — Money
// App's "Include Neg Equity" switch on Total Spending Debt. On, the joint total
// counts the old-car debt rolled into the car loan; off, it goes back with the
// car loans. Starts on, the way Chris asked the total to read.

type View = "joint" | "jamie" | "secured";
type When = "current" | "future";

export type DebtTotals = {
  joint: number | null; // null when Money App couldn't be reached
  tdBank: number; // what the joint total leaves out
  carLoans: number; // less the old-car debt inside them, which joint counts
  negEquity: number; // old-car debt rolled into a car loan, counted in joint
  jamie: number;
  gymShare: number; // what Jamie owes Chris for the gym — inside jamie, and inside the settlement
  secured: number | null; // null when Money App couldn't be reached
};

export default function DebtCard({
  current,
  future,
  settlement,
  thisMonth,
  thisYear,
}: {
  current: DebtTotals;
  /** Null when there's no plan with waves still to come, or Money App is down. */
  future: (DebtTotals & { date: string }) | null;
  settlement: number;
  thisMonth: number;
  thisYear: number;
}) {
  const [view, setView] = useState<View>(current.joint === null ? "jamie" : "joint");
  const [when, setWhen] = useState<When>("current");
  const [negEquityOn, setNegEquityOn] = useState(true);
  const picked = when === "future" && future ? future : current;
  const shown = negEquityOn ? picked : withoutNegEquity(picked);
  const now = negEquityOn ? current : withoutNegEquity(current);
  const value = view === "joint" ? shown.joint : view === "secured" ? shown.secured : shown.jamie;
  const today = view === "joint" ? now.joint : view === "secured" ? now.secured : now.jamie;
  const hasNegEquity = current.negEquity > 0 || (future?.negEquity ?? 0) > 0;
  const isFuture = when === "future" && future !== null;
  const change = isFuture && value !== null && today !== null ? value - today : null;
  const by = future ? `By ${longDate(future.date)}, once the waves in Chris's payoff plan land.` : "";

  const note =
    view === "joint"
      ? `${isFuture ? `${by} ` : ""}Everything Chris and Jamie owe together, gym included${shown.negEquity > 0 ? `, plus ${money(shown.negEquity)} of old-car debt rolled into the car loan` : ""}. Not counted: TD Bank, ${money(shown.tdBank)}; car loans, ${money(shown.carLoans)}`
      : view === "secured"
        ? `${isFuture ? `${by} ` : ""}Everything in Jamie's name: his own cards and loans, his car, and the gym debts he signed for.`
        : `${isFuture ? `${by} ` : ""}${settlementNote(settlement, shown.gymShare)}`;

  return (
    <div className="rounded-[1.6rem] border border-rose-200/80 bg-gradient-to-br from-rose-50 to-white p-5 shadow-sm">
      <div className="grid grid-cols-3 gap-1 rounded-full bg-tint p-1 text-[13px] font-medium">
        {(
          [
            ["joint", "Total joint debt"],
            ["jamie", "Jamie responsible"],
            ["secured", "Jamie secured"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setView(key)}
            disabled={(key === "joint" && current.joint === null) || (key === "secured" && current.secured === null)}
            className={`rounded-full px-1 py-2 leading-tight transition-colors disabled:opacity-40 ${view === key ? "bg-card shadow-sm" : "text-muted"}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mt-3 flex justify-center">
        <div className="inline-grid grid-cols-2 gap-1 rounded-full bg-tint p-1 text-[12px] font-medium">
          {(
            [
              ["current", "Current"],
              ["future", "Future"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setWhen(key)}
              disabled={key === "future" && future === null}
              title={key === "future" && future === null ? "No payoff plan with waves still to come" : undefined}
              className={`rounded-full px-4 py-1 transition-colors disabled:opacity-40 ${when === key ? "bg-card shadow-sm" : "text-muted"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {view === "joint" && hasNegEquity && (
        <div className="mt-3 flex justify-center">
          <button
            type="button"
            role="switch"
            aria-checked={negEquityOn}
            onClick={() => setNegEquityOn((v) => !v)}
            className="flex items-center gap-2 text-[12px] font-medium text-muted"
          >
            Include neg equity
            <span
              className="relative inline-flex h-4 w-7 items-center rounded-full transition-colors"
              style={{ background: negEquityOn ? "var(--good)" : "var(--border)" }}
            >
              <span
                className={`inline-block h-3 w-3 rounded-full bg-white shadow transition-transform ${negEquityOn ? "translate-x-3.5" : "translate-x-0.5"}`}
              />
            </span>
          </button>
        </div>
      )}

      <div className="mt-4 text-center">
        <div className="text-[40px] font-black leading-none tracking-tight tabular-nums">{value === null ? "—" : money(value)}</div>
        {change !== null && Math.round(change) !== 0 && (
          <div
            className="mt-1 text-[13px] font-semibold tabular-nums"
            style={{ color: change < 0 ? "var(--good)" : "var(--neg)" }}
          >
            {money(Math.abs(change))} {change < 0 ? "less" : "more"} than today
          </div>
        )}
        <p className="mt-2 text-[12px] text-muted">{note}</p>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2">
        <Added label="Added this month" amount={thisMonth} />
        <Added label="Added this year" amount={thisYear} />
      </div>
    </div>
  );
}

// The divorce proposal already includes what Jamie owes Chris for the gym, and
// that's counted in this total. So only the rest of the proposal is "not
// counted" — the card used to name the whole of it, which read as though Jamie
// owed it on top of everything here (Chris, 2026-12-05).
function settlementNote(settlement: number, gymShare: number): string {
  if (settlement < 1) return "";
  const rest = settlementBeyondGymShare(settlement, gymShare);
  const proposal = `the ${money(settlement)} divorce proposal (a rough estimate)`;
  if (gymShare < 1) return `Not counted: ${proposal}.`;
  if (rest < 1) return `Includes the ${money(gymShare)} he owes Chris for the gym, which covers ${proposal}.`;
  return `Includes the ${money(gymShare)} he owes Chris for the gym. Not counted: the other ${money(rest)} of ${proposal}.`;
}

// The joint total with the old-car debt handed back to the car loans.
function withoutNegEquity<T extends DebtTotals>(t: T): T {
  return {
    ...t,
    joint: t.joint === null ? null : t.joint - t.negEquity,
    carLoans: t.carLoans + t.negEquity,
    negEquity: 0,
  };
}

// "2028-03-31" → "Mar 31, 2028".
function longDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

// Red when the pile grew, green when more went back than went out.
function Added({ label, amount }: { label: string; amount: number }) {
  const color = Math.round(amount) === 0 ? "var(--muted)" : amount > 0 ? "var(--neg)" : "var(--good)";
  return (
    <div className="rounded-2xl bg-tint px-3 py-2.5 text-center">
      <div className="text-[12px] text-muted">{label}</div>
      <div className="text-[18px] font-semibold tabular-nums" style={{ color }}>
        {amount > 0 ? "+" : amount < 0 ? "−" : ""}
        {money(Math.abs(amount))}
      </div>
    </div>
  );
}
