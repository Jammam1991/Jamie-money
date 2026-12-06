// Where every debt stands once the saved payoff plan's waves have landed.
//
// Nothing here is a second planner. It runs the saved Refinance & Payoff plan
// (`refinance_plans`, the active version) through the same engine that page
// uses — resolveWaves, then simulate — and reads it on the last wave's date,
// which is the planner's own "after" figure. Two differences, both on purpose:
//
//   • Every open household debt is read, whoever's it is, not just the owners
//     ticked on the plan. A debt no wave touches simply pays its minimum until
//     that date. The planner's engine moves no money between debts except
//     through the waves, so adding debts to the run can't change anyone
//     else's figure.
//   • Only waves still to come count. A wave dated before today has already
//     happened (or won't), and its money is already in today's balances —
//     applying it again would pay the same debt off twice.
//
// Which debts a wave may pay follows the planner exactly: the plan's skip list
// and its "leave out mortgages / car loans / home equity" switches, and a
// payment whose debt has dropped out is dropped with it.
//
// Read by /api/refinance/export, which jamie-money uses for its Future Plan:
// the after-the-waves balances, and — so Jamie can switch each wave on and off
// and see what it does — what every wave pays, debt by debt.

import type { DebtAccount, DebtScope, DebtSecuredBy } from "@/lib/debt";
import { isHelocAccount } from "@/lib/heloc";
import {
  loanDebtsFromWaves,
  resolveWaves,
  simulate,
  toPlanDebt,
  waveLoanId,
  ymd,
  type PlanDebt,
  type Wave,
} from "@/lib/refinance";
import type { RefinancePlan } from "@/lib/refinance-plan";

/** One existing debt, as the plan expects it to stand on `date`. */
export type FutureDebt = { id: string; balance: number };

/** A debt a loan wave takes on. Money App books these as Chris's. */
export type FutureLoan = {
  id: string;
  name: string;
  type: string;
  scope: DebtScope;
  securedBy: DebtSecuredBy | null;
  balance: number;
  /** The debt a refinance pays off out of its own proceeds, if any. */
  replacesDebtId: string | null;
};

/** One move a wave makes on a debt, priced the way the planner priced it. */
export type FuturePayment = {
  debtId: string;
  amount: number;
  /** "Full" — the wave pays the debt off, whatever it stands at by then. A
   *  refinance's payoff of the debt it replaces is full too. */
  full: boolean;
  /** Set: a balance transfer onto this debt rather than a cash payment. */
  toDebtId: string | null;
};

export type FutureWave = {
  id: string;
  label: string;
  date: string;
  amount: number;
  kind: Wave["kind"];
  source: string | null;
  /** What this wave pays, debt by debt. Empty for a wave with nothing assigned. */
  payments: FuturePayment[];
  /** A loan wave's new debt and the size it starts at, or null. */
  loan: { id: string; name: string; amount: number } | null;
};

export type PlanFuture = {
  asOf: string;
  /** The last wave's date — when "after the waves" is read. Null: no waves to come. */
  date: string | null;
  waves: FutureWave[];
  /** Every open debt with a balance today, whether or not a wave touches it. */
  debts: FutureDebt[];
  newLoans: FutureLoan[];
};

const cents = (n: number) => Math.round(n * 100) / 100;

export function planFuture(
  accounts: DebtAccount[],
  plan: RefinancePlan,
  today: Date = new Date(),
): PlanFuture {
  const asOf = ymd(today);
  const debts = accounts
    .filter((a) => a.balance > 0 && !a.closed_at)
    .map((a) => toPlanDebt(a, today));
  const now = debts.map((d) => ({ id: d.id, balance: cents(d.balance) }));

  const waves = plan.waves
    .filter((w) => w.date >= asOf)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  if (waves.length === 0) return { asOf, date: null, waves: [], debts: now, newLoans: [] };

  // The debts the plan is allowed to put money on — the planner's type
  // switches and skip list. Everything else still runs, on minimums only.
  const skipped = new Set(plan.skippedDebtIds);
  const payable = (d: PlanDebt) => {
    if (skipped.has(d.id)) return false;
    const heloc = isHelocAccount(d.name);
    if (plan.skipHeloc && heloc) return false;
    if (plan.skipMortgages && d.type === "mortgage" && !heloc) return false;
    if (plan.skipAutoLoans && d.type === "auto_loan") return false;
    return true;
  };
  const payableIds = new Set(debts.filter(payable).map((d) => d.id));

  // A refinance of a debt the plan can't touch is dropped along with it.
  const newLoans = loanDebtsFromWaves(waves, payableIds);
  for (const l of newLoans) payableIds.add(l.id);
  const waveIds = new Set(waves.map((w) => w.id));
  const lumps = plan.lumps.filter(
    (l) =>
      payableIds.has(l.debtId) &&
      waveIds.has(l.waveId) &&
      (!l.toDebtId || payableIds.has(l.toDebtId)),
  );

  const universe = [...debts, ...newLoans];
  const { resolvedLumps } = resolveWaves(universe, waves, lumps, today);
  const date = waves[waves.length - 1].date;
  const sim = simulate(universe, resolvedLumps, today, [date]);
  const after = sim.snapshotsPost[0]?.perDebt ?? {};
  // A blank refinance only learns its size inside the run.
  const simulated = new Map(sim.debts.map((d) => [d.id, d]));

  // What each wave pays, from the same resolved lumps the run used — so a
  // "Full" payoff carries the balance the planner priced it at.
  const paymentsOf = (waveId: string): FuturePayment[] =>
    resolvedLumps
      .filter((l) => l.waveId === waveId && l.amount > 0.005)
      .map((l) => ({
        debtId: l.debtId,
        amount: cents(l.amount),
        full: Boolean(l.full || l.refinancePayoff),
        toDebtId: l.toDebtId ?? null,
      }));
  const loanOf = (w: Wave): FutureWave["loan"] => {
    const id = waveLoanId(w.id);
    const loan = newLoans.find((l) => l.id === id);
    if (!loan) return null;
    // A blank refinance starts at whatever it paid off.
    const payoff = resolvedLumps.find((l) => l.waveId === w.id && l.refinancePayoff);
    const amount = w.amount > 0 ? w.amount : (payoff?.amount ?? 0);
    return { id, name: simulated.get(id)?.name ?? loan.name, amount: cents(amount) };
  };

  return {
    asOf,
    date,
    waves: waves.map((w) => ({
      id: w.id,
      label: w.label,
      date: w.date,
      amount: w.amount,
      kind: w.kind,
      source: w.source ?? null,
      payments: paymentsOf(w.id),
      loan: loanOf(w),
    })),
    debts: debts.map((d) => ({ id: d.id, balance: cents(Math.max(0, after[d.id] ?? 0)) })),
    newLoans: newLoans
      .map((l) => ({
        id: l.id,
        name: simulated.get(l.id)?.name ?? l.name,
        type: l.type,
        scope: l.scope,
        securedBy: l.securedBy ?? null,
        balance: cents(Math.max(0, after[l.id] ?? 0)),
        replacesDebtId: l.replacesDebtId ?? null,
      }))
      .filter((l) => l.balance > 0.005),
  };
}
