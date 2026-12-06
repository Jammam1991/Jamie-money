// The "Plan to Stabilize" view of the payoff plan.
//
// Nothing here is a second planner. The waves and the payoffs come from the
// saved Refinance & Payoff plan (`refinance_plans`), and every number is run
// through the same month-by-month engine that page uses. This file only
// re-cuts that result the way /divorce/stabilize tells it: what the monthly
// payments are today, what each wave of money does to them, and where they
// land — with the balance and the interest alongside.
//
// Two deliberate differences from the planner's own headline:
//   • Every debt of the owners picked on the plan counts (apart from
//     LEFT_OUT_DEBT_IDS, and car loans when "Exclude cars" is on), mortgages
//     included, whatever the planner's "leave out" toggles say. Those toggles
//     decide what money may be aimed at; this page is about what the whole
//     monthly bill is.
//   • Waves are told one at a time, each measured on its own date against the
//     balances every earlier wave already left behind.

import type { DebtAccount } from "@/lib/debt";
import {
  isTransfer,
  loanDebtsFromWaves,
  resolveWaves,
  simulate,
  toPlanDebt,
  waveCash,
  waveLoanId,
  ymd,
  type PlanDebt,
  type Snapshot,
  type Wave,
} from "@/lib/refinance";
import { planOwnerOf, type PlanOwner, type RefinancePlan } from "@/lib/refinance-plan";

/** One debt at one moment: what it owes, costs a month, and accrues. */
export type DebtLine = {
  id: string;
  name: string;
  owner: PlanOwner;
  type: string;
  balance: number;
  apr: number;
  /** Monthly payment on file. Zero once the balance is gone. */
  payment: number;
  /** Interest this balance accrues in a month at its current rate. */
  interest: number;
  isNew: boolean;
};

export type Totals = { balance: number; payment: number; interest: number };

/** What one wave did to one debt. */
export type StepChange = {
  before: DebtLine;
  after: DebtLine;
  /**
   * Cash the wave actually put on it — never more than it owed that day. Zero
   * for a debt that only moved or was created.
   */
  paid: number;
  /** Set when the balance was moved onto another debt rather than paid. */
  movedTo: string | null;
  cleared: boolean;
};

export type StabilizeStep = {
  wave: Wave;
  /** What the wave brings in. */
  cash: number;
  /**
   * Cash that lands on nothing: never pointed at a debt, or more than the debt
   * will owe by then (its regular payments keep shrinking it until the wave
   * arrives).
   */
  leftOver: number;
  before: Totals;
  after: Totals;
  changes: StepChange[];
};

export type Stabilize = {
  asOf: string;
  /** Whose debts count: the plan's owner picks (debts a payment is aimed at count too). */
  owners: PlanOwner[];
  today: { totals: Totals; debts: DebtLine[] };
  steps: StabilizeStep[];
  end: { date: string; totals: Totals; debts: DebtLine[] };
  /** Interest over the next 10 years, doing nothing extra vs. following the plan. */
  interest10y: { baseline: number; plan: number };
  /** Debts with no payment on file, so the payment totals can't include them. */
  noPayment: DebtLine[];
};

/**
 * Debts this page leaves out entirely — not in today's total, not in any
 * step. Chris's calls (09/30/2026):
 *   • The TD Bank mortgage on Lennon Court isn't part of the stabilize plan
 *     and doesn't touch Jamie. The deferred balance is the same loan.
 *   • Both Amex Platinums are pay-in-full cards. Their "minimum" is the whole
 *     month's bill, so counting it as a payment made the monthly total look
 *     far bigger than the debt really costs. (Jamie's own AMEX stays.)
 * Keyed by id so a rename can't bring them back or catch a different account
 * with a similar name (the Nordstrom/TD card, Jamie's AMEX).
 */
export const LEFT_OUT_DEBT_IDS = new Set([
  "bf55b3a2-8b23-4825-97e4-eae6d1d3a6b8", // TD Bank Mortgage
  "d278fd0f-15f6-4b3a-976c-bc2258bbf01b", // TD Bank (Deferred)
  "6d72c632-721b-4940-b714-eddda4d863cd", // Business Platinum Card® ••••2003
  "77b45c49-51e2-43e6-94cc-254bbbe77a57", // AMEX Platinum Card® (Chris)
]);

function lineFor(d: PlanDebt, balance: number): DebtLine {
  const b = Math.max(0, balance);
  const open = b > 0.005;
  return {
    id: d.id,
    name: d.name,
    owner: d.isNew ? "chris" : planOwnerOf(d.scope, d.securedBy),
    type: d.type,
    balance: open ? b : 0,
    apr: d.apr,
    payment: open ? d.minPayment : 0,
    interest: open ? (b * d.apr) / 100 / 12 : 0,
    isNew: !!d.isNew,
  };
}

function totalsOf(s: Snapshot): Totals {
  return { balance: s.totalBalance, payment: s.totalMinPayment, interest: s.monthlyInterest };
}

function sumTotals(lines: DebtLine[]): Totals {
  return lines.reduce(
    (t, l) => ({
      balance: t.balance + l.balance,
      payment: t.payment + l.payment,
      interest: t.interest + l.interest,
    }),
    { balance: 0, payment: 0, interest: 0 },
  );
}

/** Biggest monthly payment first — that's the number this page is about. */
function byPayment(a: DebtLine, b: DebtLine): number {
  return b.payment - a.payment || b.balance - a.balance;
}

export function buildStabilize(
  accounts: DebtAccount[],
  plan: RefinancePlan,
  today: Date = new Date(),
  opts: { hideCars?: boolean } = {},
): Stabilize {
  const asOf = ymd(today);
  // Off this page: the fixed left-out list, plus every car loan when the
  // "Exclude cars" switch is on. A refinance of a hidden car loan drops out
  // with it (`loanDebtsFromWaves` only keeps one whose debt is still here).
  const hiddenIds = new Set(LEFT_OUT_DEBT_IDS);
  if (opts.hideCars) {
    for (const a of accounts) if (a.type === "auto_loan") hiddenIds.add(a.id);
  }
  const all = accounts
    .filter((a) => a.balance > 0 && !a.closed_at && !hiddenIds.has(a.id))
    .map((a) => toPlanDebt(a, today));

  // Whose debt: the plan's own owner pick, plus anything a wave was pointed at
  // from outside it — same rule the planner uses, so money assigned to a debt
  // never silently disappears here.
  const picked = new Set(plan.owners);
  const touched = new Set(plan.lumps.flatMap((l) => [l.debtId, l.toDebtId ?? ""]));
  const debts = all.filter(
    (d) => picked.has(planOwnerOf(d.scope, d.securedBy)) || touched.has(d.id),
  );
  const debtIds = new Set(debts.map((d) => d.id));

  const sorted = [...plan.waves].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  const newLoans = loanDebtsFromWaves(sorted, debtIds);
  // A loan wave whose loan didn't make it onto the page (a refinance of a debt
  // that's off it — the Taycan with cars excluded) brings no money here either:
  // drop the wave, and with it every payment it would have funded, so it can't
  // show up as cash "borrowed" that goes nowhere.
  const loanIds = new Set(newLoans.map((l) => l.id));
  const waves = sorted.filter((w) => w.kind !== "loan" || loanIds.has(waveLoanId(w.id)));
  const universe = [...debts, ...newLoans];
  const universeIds = new Set(universe.map((d) => d.id));

  // A debt that's been skipped outright can't take money, and a payment whose
  // debt (or destination) has dropped out of the plan would spend cash on
  // nothing — the planner drops both, so this does too.
  const skipped = new Set(plan.skippedDebtIds);
  const lumps = plan.lumps.filter(
    (l) =>
      universeIds.has(l.debtId) &&
      !skipped.has(l.debtId) &&
      waves.some((w) => w.id === l.waveId) &&
      (!l.toDebtId || universeIds.has(l.toDebtId)),
  );
  const { projectedByWave, resolvedLumps } = resolveWaves(universe, waves, lumps, today);

  const todayLines = debts.map((d) => lineFor(d, d.balance)).sort(byPayment);

  // A loan wave's new debt only exists from its own wave on, so each side of
  // a step is simulated with exactly the loans drawn by then.
  const loansThrough = (k: number) => {
    const ids = new Set(waves.slice(0, k).map((w) => waveLoanId(w.id)));
    return newLoans.filter((l) => ids.has(l.id));
  };
  const lumpsThrough = (k: number) => {
    const ids = new Set(waves.slice(0, k).map((w) => w.id));
    return resolvedLumps.filter((l) => ids.has(l.waveId));
  };
  const at = (k: number, date: string) => {
    const sim = simulate([...debts, ...loansThrough(k)], lumpsThrough(k), today, [date]);
    const snap = sim.snapshotsPost[0];
    const byId = new Map(sim.debts.map((d) => [d.id, d]));
    return { snap, byId };
  };

  const steps: StabilizeStep[] = waves.map((wave, k) => {
    const pre = at(k, wave.date);
    const post = at(k + 1, wave.date);
    const own = resolvedLumps.filter((l) => l.waveId === wave.id);

    const changes: StepChange[] = [];
    for (const [id, d] of post.byId) {
      const was = pre.snap.perDebt[id] ?? 0;
      const now = post.snap.perDebt[id] ?? 0;
      const created = !pre.byId.has(id);
      if (!created && Math.abs(was - now) < 0.5) continue;
      if (created && now <= 0.005) continue;
      const mine = own.filter((l) => l.debtId === id);
      const move = mine.find((l) => isTransfer(l));
      const planned = mine.filter((l) => !isTransfer(l)).reduce((s, l) => s + l.amount, 0);
      changes.push({
        before: lineFor(pre.byId.get(id) ?? d, created ? 0 : was),
        after: lineFor(d, now),
        paid: Math.min(planned, was),
        movedTo: move?.toDebtId ? (post.byId.get(move.toDebtId)?.name ?? null) : null,
        cleared: !created && was > 0.005 && now <= 0.005,
      });
    }
    // Payment gone first, then the biggest dent in the balance.
    changes.sort(
      (a, b) =>
        b.before.payment - b.after.payment - (a.before.payment - a.after.payment) ||
        b.before.balance - b.after.balance - (a.before.balance - a.after.balance),
    );

    const cash = waveCash(wave, projectedByWave[wave.id] ?? {});
    // Money aimed at a debt this page leaves out (an Amex Platinum, or a car
    // loan with cars excluded) is still spoken for — it just lands off the
    // page, so it isn't "left over".
    const offPage = plan.lumps
      .filter((l) => l.waveId === wave.id && !l.toDebtId && hiddenIds.has(l.debtId))
      .reduce((s, l) => s + l.amount, 0);
    const spent = changes.reduce((s, c) => s + c.paid, 0) + offPage;

    return {
      wave,
      cash,
      leftOver: Math.max(0, cash - spent),
      before: totalsOf(pre.snap),
      after: totalsOf(post.snap),
      changes,
    };
  });

  const endDate = waves.length ? waves[waves.length - 1].date : asOf;
  const last = at(waves.length, endDate);
  const endLines = Array.from(last.byId.values())
    .map((d) => lineFor(d, last.snap.perDebt[d.id] ?? 0))
    .filter((l) => l.balance > 0.005)
    .sort(byPayment);

  const baseline = simulate(debts, [], today);
  const planned = simulate(universe, resolvedLumps, today);

  return {
    asOf,
    owners: plan.owners,
    today: { totals: sumTotals(todayLines), debts: todayLines },
    steps,
    end: { date: endDate, totals: sumTotals(endLines), debts: endLines },
    interest10y: { baseline: baseline.totalInterest, plan: planned.totalInterest },
    noPayment: todayLines.filter((l) => l.payment <= 0),
  };
}
