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

// Chris, 2026-12-05, on the Debt card: "i want to be able to drill down to
// see details." So each total below is built from a list of accounts, and the
// card's breakdown shows those same lists — the groups add up to the big
// number because they ARE the big number, not a second copy of the math.

/** One account (or one line of math) inside a total. */
export type DebtItem = { id: string; name: string; balance: number };

export const sumItems = (items: DebtItem[]) => items.reduce((s, i) => s + i.balance, 0);

const itemOf = (d: { id: string; name: string; balance: number }): DebtItem => ({ id: d.id, name: d.name, balance: d.balance });

/** The pieces of Jamie's gym share, so the card can show the math in plain words. */
export type GymShareMath = {
  gymLoans: number; // the gym loans in Jamie's name
  chrisPutIn: number; // what Chris put into the gym, less the deposit coming back
  splitPct: number;
  balance: number; // what Jamie owes Chris for the gym
};

export type JamieResponsibleParts = {
  own: DebtItem[]; // his own cards and loans
  gym: DebtItem[]; // gym loans in his name
  gymShare: GymShareMath;
  total: number;
};

export function jamieResponsibleParts(debts: Debt[], splitTerms: InvestmentSplitTerms): JamieResponsibleParts {
  const business = debts.filter((d) => d.scope === "business");
  const personal = debts.filter((d) => d.scope !== "business");
  const gymLoans = totalBalance(business);
  const chrisPutIn = CARRY_CATEGORIES.reduce((s, c) => s + c.balance, 0) - SECURITY_DEPOSIT;
  const splitPct = splitTerms.splitPct ?? DEFAULT_SPLIT_PCT;
  const balance = gymShareFigures({
    businessTotal: gymLoans,
    dueToChrisTotal: chrisPutIn,
    splitPct,
    chrisCarryMonthly: 0,
  }).balance;
  return {
    own: personal.map(itemOf),
    gym: business.map(itemOf),
    gymShare: { gymLoans, chrisPutIn, splitPct, balance },
    total: totalBalance(personal) + gymLoans + balance,
  };
}

export function jamieResponsibleTotal(debts: Debt[], splitTerms: InvestmentSplitTerms): number {
  return jamieResponsibleParts(debts, splitTerms).total;
}

/** What Jamie owes Chris for his share of the gym, above the gym loans already in his name. */
export function jamieGymShare(debts: Debt[], splitTerms: InvestmentSplitTerms): number {
  return jamieResponsibleParts(debts, splitTerms).gymShare.balance;
}

// ── The joint number: Money App's "spending debt" ────────────────────────────
// Chris, 2026-12-05: first "This should be only our total debt, but not
// counting TD Bank", then "match the spending debt number" — the third total
// on Money App's All Debt page, which it describes as "excludes TD Bank and
// car loans". So: every account Money App holds for the household, the gym's
// included, less the rental's TD Bank mortgage and its deferred balance, and
// less the car loans.
//
// Worked out from that description and checked against the live balances
// (2026-12-05: $876,167 − $313,375 TD Bank − $103,495 car loans = $459,297,
// Money App's own figure to the dollar), not copied from Money App's code. If
// the two ever drift apart, Money App's rule is the one to follow.
//
// TD Bank is matched on the start of the name ("TD Bank Mortgage", "TD Bank
// (Deferred)"), not anywhere in it: Chris's Nordstrom store card is issued by
// "TD BANK USA" and is ordinary card debt. Car loans are the accounts Money App
// types as auto loans (US Bank Auto Loan, Chase Auto Account).
//
// Chris, 2026-12-05, comparing it with Money App's card with "Include Neg
// Equity" switched on: "this should also match the negative equity amounts".
// So the old-car debt rolled into a car loan at trade-in ($17,531 of Tesla
// inside the Taycan loan) is counted as spending debt, the way that switch
// counts it — it pays for a car that's gone. The figure comes from Money App's
// car record (rolledInDebt on the loan), capped at what's still owed on the
// loan, and it moves out of the "car loans" figure so nothing is counted twice.
//
// Only this card uses this number. The Big Picture page still totals every
// account, since that's the whole story it tells.

const TD_BANK = /^\s*td bank\b/i;
const isCarLoan = (a: HouseholdAccount) => a.type === "auto_loan";

export type SpendingDebtParts = {
  personal: DebtItem[]; // counted: the household's own accounts
  gym: DebtItem[]; // counted: the gym's accounts
  negEquity: DebtItem[]; // counted: old-car debt rolled into a car loan
  tdBank: DebtItem[]; // not counted
  carLoans: DebtItem[]; // not counted: each car loan less the old-car debt inside it
};

/** The id the old-car debt inside a car loan goes by, beside the loan's own. */
export const negEquityId = (loanId: string) => `${loanId}~old-car`;

export function spendingDebtParts(accounts: HouseholdAccount[]): SpendingDebtParts {
  const parts: SpendingDebtParts = { personal: [], gym: [], negEquity: [], tdBank: [], carLoans: [] };
  for (const a of accounts) {
    if (TD_BANK.test(a.name)) parts.tdBank.push(itemOf(a));
    else if (isCarLoan(a)) {
      const rolled = Math.max(0, Math.min(a.rolledInDebt ?? 0, a.balance));
      if (rolled > 0) parts.negEquity.push({ id: negEquityId(a.id), name: `Old-car debt inside ${a.name}`, balance: rolled });
      parts.carLoans.push({ id: a.id, name: a.name, balance: a.balance - rolled });
    } else if (a.scope === "business") parts.gym.push(itemOf(a));
    else parts.personal.push(itemOf(a));
  }
  return parts;
}

export function spendingDebt(accounts: HouseholdAccount[]): {
  total: number;
  tdBank: number;
  carLoans: number;
  negEquity: number;
} {
  const p = spendingDebtParts(accounts);
  const negEquity = sumItems(p.negEquity);
  return {
    total: sumItems(p.personal) + sumItems(p.gym) + negEquity,
    tdBank: sumItems(p.tdBank),
    carLoans: sumItems(p.carLoans),
    negEquity,
  };
}

// ── Jamie secured: every debt in his name ────────────────────────────────────
// Chris, 2026-12-05: "Jamie Secured. This would show all the debt secured in
// his name." The accounts the lender would come to Jamie for:
//   • his own cards and loans (Money App scope "jamie"), his car included —
//     it's in his name, so it counts here even though the joint total leaves
//     car loans out;
//   • joint accounts, which carry both names;
//   • the gym's debts he personally signed for (secured by "jamie", or by
//     both of them) — the SBA loan, PACE and the US Bank 9380 card today.
// Whatever Money App has as signed by Chris alone (the 0860 card, though it
// carries "(JM)" in its name) isn't his. Read from Money App's own fields, so
// changing who signed for an account there moves it here.

export type JamieSecuredParts = {
  own: DebtItem[]; // his own cards and loans, his car included
  joint: DebtItem[]; // accounts in both names
  gym: DebtItem[]; // gym debts he signed for
};

export function jamieSecuredParts(accounts: HouseholdAccount[]): JamieSecuredParts {
  const parts: JamieSecuredParts = { own: [], joint: [], gym: [] };
  for (const a of accounts) {
    if (a.scope === "jamie") parts.own.push(itemOf(a));
    else if (a.scope === "joint") parts.joint.push(itemOf(a));
    else if (a.securedBy === "jamie" || a.securedBy === "joint") parts.gym.push(itemOf(a));
  }
  return parts;
}

export function jamieSecuredDebt(accounts: HouseholdAccount[]): number {
  const p = jamieSecuredParts(accounts);
  return sumItems(p.own) + sumItems(p.joint) + sumItems(p.gym);
}
