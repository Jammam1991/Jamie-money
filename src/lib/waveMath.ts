// What the debt looks like with some of Money App's payoff waves switched on —
// the math behind Future Plan's wave switches (see refinanceFuture).
//
// Today's balances, less what each wave that's on pays, in date order: a
// payment takes its amount off its debt, a "pay it off" payment clears it, a
// balance transfer moves the money onto another debt, and a refinance adds
// its new loan first (it's what pays the old debt off). Nothing goes below
// zero.
//
// The monthly payments made between now and each wave aren't counted, so the
// real balances by then will be a little lower than these. That keeps every
// switch honest — turning a wave on only ever shows what that wave does.
//
// The three totals are the Debt card's own (debtTotals), worked out again on
// the moved balances, so "today" here is the number Financial Picture shows.

import type { Debt } from "./data";
import type { HouseholdAccount, Scope } from "./householdPicture";
import type { InvestmentSplitTerms } from "./store";
import type { PlanWave } from "./refinanceFuture";
import { jamieResponsibleTotal, jamieSecuredDebt, spendingDebt } from "./debtTotals";

export type WaveTotals = {
  /** Null when Money App couldn't be reached. */
  joint: number | null;
  jamie: number;
  /** Null when Money App couldn't be reached. */
  secured: number | null;
};

const SCOPES: Scope[] = ["chris", "jamie", "joint", "lennon", "business"];

/** Money App debt id → balance once `waves` (oldest first) land on `start`. */
export function balancesAfter(start: Map<string, number>, waves: PlanWave[]): Map<string, number> {
  const bal = new Map(start);
  for (const w of waves) {
    if (w.loan) bal.set(w.loan.id, (bal.get(w.loan.id) ?? 0) + w.loan.amount);
    for (const p of w.payments) {
      const have = bal.get(p.debtId);
      if (have === undefined) continue; // not a debt this list holds
      const moved = p.full ? have : Math.min(have, p.amount);
      bal.set(p.debtId, have - moved);
      if (p.toDebtId) bal.set(p.toDebtId, (bal.get(p.toDebtId) ?? 0) + moved);
    }
  }
  return bal;
}

/** The Debt card's three totals with `waves` landed (none: today's). */
export function totalsWith(
  accounts: HouseholdAccount[] | null,
  debts: Debt[],
  splitTerms: InvestmentSplitTerms,
  waves: PlanWave[],
): WaveTotals {
  let joint: number | null = null;
  let secured: number | null = null;
  if (accounts) {
    const loans: HouseholdAccount[] = waves.flatMap((w) =>
      w.loan
        ? [
            {
              id: w.loan.id,
              name: w.loan.name,
              type: w.loan.type,
              scope: SCOPES.includes(w.loan.scope as Scope) ? (w.loan.scope as Scope) : "chris",
              securedBy: w.loan.securedBy,
              balance: 0,
              apr: 0,
              minPayment: 0,
              creditLimit: null,
              availableCredit: null,
            },
          ]
        : [],
    );
    const all = [...accounts, ...loans];
    const after = balancesAfter(new Map(all.map((a) => [a.id, a.balance])), waves);
    const moved = all.map((a) => ({ ...a, balance: after.get(a.id) ?? a.balance }));
    joint = spendingDebt(moved).total;
    secured = jamieSecuredDebt(moved);
  }

  // Jamie's own list carries Money App's id on every synced row.
  const synced = new Map(debts.flatMap((d) => (d.moneyappId ? [[d.moneyappId, d.balance] as const] : [])));
  const after = balancesAfter(synced, waves);
  const jamieDebts = debts.map((d) => {
    const b = d.moneyappId ? after.get(d.moneyappId) : undefined;
    return b === undefined ? d : { ...d, balance: b };
  });

  return { joint, jamie: jamieResponsibleTotal(jamieDebts, splitTerms), secured };
}
