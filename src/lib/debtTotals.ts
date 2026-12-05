// ── The one number Jamie is responsible for ──────────────────────────────────
// The same total the full Debt page heads with ("What you owe"): his own cards
// and loans, the gym loans in his name, and his share of what Chris put into
// the gym. The divorce settlement is left out, as it is there — it's deferred,
// and it's shown on its own line instead.
//
// Worked out with the same pieces DebtClient uses (CARRY_CATEGORIES, the
// security deposit, gymShareFigures), so the simple page and "See all the
// details" show the same figure. If that math changes, change it here too.

import type { Debt } from "./data";
import { totalBalance } from "./payoff";
import { CARRY_CATEGORIES } from "./chrisCarry";
import { SECURITY_DEPOSIT } from "./offsets";
import { DEFAULT_SPLIT_PCT, gymShareFigures } from "./monthlyExtras";
import type { InvestmentSplitTerms } from "./store";
import type { HouseholdAccount } from "./householdPicture";

export function jamieResponsibleTotal(debts: Debt[], splitTerms: InvestmentSplitTerms): number {
  const business = debts.filter((d) => d.scope === "business");
  const personal = debts.filter((d) => d.scope !== "business");
  const businessTotal = totalBalance(business);
  const dueToChrisTotal = CARRY_CATEGORIES.reduce((s, c) => s + c.balance, 0) - SECURITY_DEPOSIT;
  const { balance: owesChris } = gymShareFigures({
    businessTotal,
    dueToChrisTotal,
    splitPct: splitTerms.splitPct ?? DEFAULT_SPLIT_PCT,
    chrisCarryMonthly: 0,
  });
  return totalBalance(personal) + businessTotal + owesChris;
}

// ── The joint number, without TD Bank ────────────────────────────────────────
// Chris, 2026-12-05, on the Financial Picture's "Total joint debt": "This
// should be only our total debt, but not counting TD Bank." Everything Money
// App holds for the household, the gym's included, less the rental's TD Bank
// mortgage and its deferred balance.
//
// Matched on the start of the name ("TD Bank Mortgage", "TD Bank (Deferred)"),
// not anywhere in it: Chris's Nordstrom store card is issued by "TD BANK USA"
// and is ordinary card debt, not the mortgage. Names rather than ids for the
// same reason as `realScope` in householdPicture: an id changes when an
// account is re-linked, the name doesn't.
//
// Only this card leaves TD Bank out. The Big Picture page still totals every
// account, since that's the whole story it tells.

const TD_BANK = /^\s*td bank\b/i;

export function jointDebtWithoutTdBank(accounts: HouseholdAccount[]): { total: number; tdBank: number } {
  let total = 0;
  let tdBank = 0;
  for (const a of accounts) {
    if (TD_BANK.test(a.name)) tdBank += a.balance;
    else total += a.balance;
  }
  return { total, tdBank };
}
