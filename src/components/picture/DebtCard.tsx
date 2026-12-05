"use client";

import { useState } from "react";
import { money } from "@/lib/data";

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

type View = "joint" | "jamie" | "secured";
type When = "current" | "future";

export type DebtTotals = {
  joint: number | null; // null when Money App couldn't be reached
  tdBank: number; // what the joint total leaves out
  carLoans: number; // less the old-car debt inside them, which joint counts
  negEquity: number; // old-car debt rolled into a car loan, counted in joint
  jamie: number;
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
  const shown = when === "future" && future ? future : current;
  const value = view === "joint" ? shown.joint : view === "secured" ? shown.secured : shown.jamie;
  const today = view === "joint" ? current.joint : view === "secured" ? current.secured : current.jamie;
  const isFuture = when === "future" && future !== null;
  const change = isFuture && value !== null && today !== null ? value - today : null;
  const by = future ? `By ${longDate(future.date)}, once the waves in Chris's payoff plan land.` : "";

  const note =
    view === "joint"
      ? `${isFuture ? `${by} ` : ""}Everything Chris and Jamie owe together, gym included${shown.negEquity > 0 ? `, plus ${money(shown.negEquity)} of old-car debt rolled into the car loan` : ""}. Not counted: TD Bank, ${money(shown.tdBank)}; car loans, ${money(shown.carLoans)}`
      : view === "secured"
        ? `${isFuture ? `${by} ` : ""}Everything in Jamie's name: his own cards and loans, his car, and the gym debts he signed for.`
        : `${isFuture ? `${by} ` : ""}Not counted: divorce settlement, ${money(settlement)}`;

  return (
    <div className="rounded-3xl border border-border bg-card p-5">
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
