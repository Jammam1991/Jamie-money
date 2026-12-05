"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { money } from "@/lib/data";
import { settlementBeyondGymShare } from "@/lib/monthlyExtras";
import { breakdownGroups, breakdownRows, gymShareSteps, type BreakdownRow, type DebtParts } from "@/lib/debtBreakdown";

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
  parts: DebtParts; // the accounts behind each number, for "See what's in this"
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
  const [open, setOpen] = useState(false);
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
        : `${isFuture ? `${by} ` : ""}${settlementNote(settlement, gymShareSteps(shown.parts.jamie.gymShare).owes)}`;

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

      {value !== null && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className="mx-auto flex items-center gap-1 rounded-full px-3 py-1.5 text-[13px] font-semibold text-rose-700 hover:bg-rose-100/60"
          >
            {open ? "Hide what's in this" : "See what's in this"}
            <ChevronDown size={15} className={`transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <Breakdown
              key={`${view}-${when}-${negEquityOn}`}
              view={view}
              today={negEquityOn ? current : withoutNegEquity(current)}
              future={isFuture ? shown : null}
              futureDate={isFuture && future ? future.date : null}
              negEquityOn={negEquityOn}
              settlement={settlement}
            />
          )}
        </div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-2">
        <Added label="Added this month" amount={thisMonth} />
        <Added label="Added this year" amount={thisYear} />
      </div>
    </div>
  );
}

// ── "See what's in this" ─────────────────────────────────────────────────────
// Chris, 2026-12-05: "i want to be able to drill down to see details." Two
// levels, both closed until tapped: the groups that make up the big number
// (they add up to it to the dollar), then the accounts inside a group. In
// Future mode each line reads today → on the plan's date, so the debts the
// waves pay down stand out.
function Breakdown({
  view,
  today,
  future,
  futureDate,
  negEquityOn,
  settlement,
}: {
  view: View;
  today: DebtTotals;
  future: DebtTotals | null;
  futureDate: string | null;
  negEquityOn: boolean;
  settlement: number;
}) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const now = breakdownGroups(view, today.parts, negEquityOn);
  const later = future ? breakdownGroups(view, future.parts, negEquityOn) : null;
  const counted = breakdownRows(now.counted, later?.counted ?? null, true);
  const notCounted = breakdownRows(now.notCounted, later?.notCounted ?? null, false);
  const picked = future ?? today;
  const steps = gymShareSteps(picked.parts.jamie.gymShare);
  const proposal = Math.round(settlement);
  const rest = settlementBeyondGymShare(proposal, steps.owes);
  const toggle = (key: string) => setOpenGroup((g) => (g === key ? null : key));

  return (
    <div className="mt-2 space-y-2 text-left">
      {futureDate && (
        <div className="flex justify-end gap-1 px-3 text-[11px] text-muted">
          Today → {longDate(futureDate)}
        </div>
      )}
      <div className="overflow-hidden rounded-2xl bg-tint">
        {counted.map((row, i) => (
          <GroupRow key={row.key} row={row} open={openGroup === row.key} onTap={() => toggle(row.key)} first={i === 0}>
            {row.key === "gymShare" ? <GymShareMath steps={steps} futureDate={futureDate} /> : null}
          </GroupRow>
        ))}
      </div>

      {(notCounted.length > 0 || (view === "jamie" && proposal >= 1)) && (
        <div>
          <div className="px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Not counted</div>
          <div className="overflow-hidden rounded-2xl border border-border/70 text-muted">
            {notCounted.map((row, i) => (
              <GroupRow key={row.key} row={row} open={openGroup === row.key} onTap={() => toggle(row.key)} first={i === 0} />
            ))}
            {view === "jamie" && proposal >= 1 && (
              <div className="px-3 py-2.5 text-[13px]">
                <div className="flex items-start justify-between gap-3">
                  <span>Rest of the divorce proposal</span>
                  <span className="shrink-0 font-semibold tabular-nums">{money(rest)}</span>
                </div>
                <p className="mt-1 text-[12px]">
                  The {money(proposal)} proposal (a rough estimate) already includes the {money(steps.owes)} he owes
                  Chris for the gym, so only the other {money(rest)} would be on top. The two are never added together.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function GroupRow({
  row,
  open,
  onTap,
  first,
  children,
}: {
  row: BreakdownRow;
  open: boolean;
  onTap: () => void;
  first: boolean;
  children?: React.ReactNode;
}) {
  const hasDetail = row.items.length > 0 || children;
  return (
    <div className={first ? "" : "border-t border-border/60"}>
      <button
        type="button"
        onClick={onTap}
        disabled={!hasDetail}
        aria-expanded={open}
        className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left text-[14px]"
      >
        <span className="flex items-start gap-1 font-medium">
          {hasDetail && <ChevronDown size={15} className={`mt-0.5 shrink-0 text-muted transition-transform ${open ? "" : "-rotate-90"}`} />}
          {row.label}
        </span>
        <Figures today={row.today} future={row.future} bold />
      </button>
      {open && hasDetail && (
        <div className="pb-2 pl-8 pr-3">
          {children ??
            row.items.map((it) => (
              <div key={it.id} className="flex items-start justify-between gap-3 py-1 text-[13px]">
                <span className="text-muted">{it.name}</span>
                <Figures today={it.today} future={it.future} />
              </div>
            ))}
        </div>
      )}
    </div>
  );
}

// Today's figure, or today → future with the future in green when it fell.
function Figures({ today, future, bold }: { today: number; future: number | null; bold?: boolean }) {
  const weight = bold ? "font-semibold" : "";
  if (future === null) return <span className={`shrink-0 tabular-nums ${weight}`}>{money(today)}</span>;
  const color = future < today ? "var(--good)" : future > today ? "var(--neg)" : undefined;
  return (
    <span className="shrink-0 whitespace-nowrap text-right tabular-nums">
      <span className="text-muted">{money(today)}</span>
      <span className="text-muted"> → </span>
      <span className={weight} style={{ color }}>
        {money(future)}
      </span>
    </span>
  );
}

// The gym share in plain words, with figures that add up.
function GymShareMath({ steps, futureDate }: { steps: ReturnType<typeof gymShareSteps>; futureDate: string | null }) {
  const lines: [string, string][] = [
    ["Gym loans in his name", money(steps.gymLoans)],
    ["Chris's own money put into the gym (less the deposit coming back)", `+ ${money(steps.chrisPutIn)}`],
    ["All that went into the gym", `= ${money(steps.wentIn)}`],
    [`Jamie's split: ${steps.splitPct}% of that`, money(steps.share)],
    ["Less the gym loans already in his name", `− ${money(steps.gymLoans)}`],
  ];
  return (
    <div className="text-[13px]">
      {futureDate && <div className="pb-1 text-[11px] text-muted">On {longDate(futureDate)}:</div>}
      {lines.map(([label, fig]) => (
        <div key={label} className="flex items-start justify-between gap-3 py-0.5">
          <span className="text-muted">{label}</span>
          <span className="shrink-0 tabular-nums">{fig}</span>
        </div>
      ))}
      <div className="mt-1 flex items-start justify-between gap-3 border-t border-border/60 pt-1 font-semibold">
        <span>What he owes Chris</span>
        <span className="shrink-0 tabular-nums">= {money(steps.owes)}</span>
      </div>
    </div>
  );
}

// The divorce proposal already includes what Jamie owes Chris for the gym, and
// that's counted in this total. So only the rest of the proposal is "not
// counted" — the card used to name the whole of it, which read as though Jamie
// owed it on top of everything here (Chris, 2026-12-05).
// Both figures are whole dollars worked out from each other (the gym share
// rounded first, the rest taken from that), so they always add up to the
// proposal — rounding each on its own once showed $46,266 + $153,735.
function settlementNote(settlement: number, gymShare: number): string {
  settlement = Math.round(settlement);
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
