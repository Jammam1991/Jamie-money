// Payoff / refinance planning math.
//
// The planner answers: "money lands on these dates — what should I pay off,
// and what does that do to my interest and my monthly payment?"
//
// Everything is a month-by-month simulation so a lump sum landing in April
// is worth more than the same lump landing in July, which a simple
// balance × rate calculation can't show.

import {
  effectiveApr,
  type DebtAccount,
  type DebtScope,
  type DebtSecuredBy,
} from "@/lib/debt";

/** Horizon for the "interest over the next N years" comparison. */
export const HORIZON_MONTHS = 120; // 10 years

export type PlanDebt = {
  id: string;
  name: string;
  /** Whose debt it is — what the plan's owner checkboxes filter on. */
  scope: DebtScope;
  /** Who personally signed for it, which splits business debt into buckets. */
  securedBy?: DebtSecuredBy | null;
  type: string;
  balance: number;
  apr: number; // effective APR percent (promo rate honored while active)
  minPayment: number;
  /** Debt that doesn't exist yet — a refinance loan taken out on this date. */
  startsOn?: string | null;
  /** True for a loan the plan creates, so it's never a payoff target. */
  isNew?: boolean;
  /** The existing debt this new loan replaces (refinance). */
  replacesDebtId?: string | null;
  /**
   * Loan waves only: months to pay back over. Carried on the debt (not just
   * the wave) so `simulate` can recompute the payment once an auto-sized
   * refinance amount resolves — see `replacesDebtId` in `simulate`.
   */
  termMonths?: number;
};

/**
 * A one-time move against a debt on a date.
 *
 * Normally it's a payment funded by the wave's cash. Set `toDebtId` and it
 * becomes a transfer instead — the balance shifts onto that debt (a balance
 * transfer to a card you already have, say) and costs the wave nothing.
 */
export type Lump = {
  debtId: string;
  waveId: string;
  amount: number;
  date: string;
  /** Set = move the balance here rather than paying it off with cash. */
  toDebtId?: string | null;
  /**
   * Set by the "Full" button: track the debt's projected balance on the
   * wave's date rather than a number frozen at click time, so moving the
   * wave's date re-prices it instead of leaving it stale.
   */
  full?: boolean;
  /**
   * Set on the payoff a refinance funds out of its own proceeds. Derived from
   * the wave's `replacesDebtId` every render, never stored — see
   * `refinancePayoffLump`.
   */
  refinancePayoff?: boolean;
  /**
   * Pins this amount in place. Auto-plan leaves a locked lump exactly as it
   * is — spending its amount out of the wave's cash before allocating
   * whatever's left across everything else — instead of overwriting it with
   * its own recommendation.
   */
  locked?: boolean;
};

/** True when this move shifts a balance elsewhere instead of spending cash. */
export function isTransfer(l: Lump): boolean {
  return !!l.toDebtId;
}

/** Money arriving on a date — future income, an asset sale, or a new loan. */
export type Wave = {
  id: string;
  label: string;
  date: string; // YYYY-MM-DD
  amount: number;
  kind: "income" | "asset" | "loan";
  /** Where the money comes from. Labelling only — doesn't change the math. */
  source?: FundingSource;
  /** Loan waves only: rate on the borrowed money. */
  apr?: number;
  /** Loan waves only: how many months to pay it back over. */
  termMonths?: number;
  /**
   * Loan waves only: the existing debt this refinance replaces. On the wave's
   * date the old debt is zeroed out and the new loan takes its place.
   */
  replacesDebtId?: string;
  /**
   * Debts this particular wave is never allowed to pay — auto-plan skips
   * them for this wave (they're still fair game in every other wave) and the
   * manual picker won't offer them either. For "I don't want Jamie's cards
   * touched by this wave" without ruling those debts out of the plan as a
   * whole.
   */
  excludedDebtIds?: string[];
};

/** Where a wave's money comes from. Drives the label and icon, not the math. */
export type FundingSource =
  | "refinance"
  | "severance"
  | "taxes"
  | "medical"
  | "savings"
  | "asset_sale"
  | "other";

export const FUNDING_SOURCES: { value: FundingSource; label: string; emoji: string }[] = [
  { value: "refinance", label: "Refinance", emoji: "🏠" },
  { value: "severance", label: "Severance", emoji: "💼" },
  { value: "taxes", label: "Taxes", emoji: "🧾" },
  { value: "medical", label: "Medical payment", emoji: "🏥" },
  { value: "savings", label: "Savings / cash", emoji: "🏦" },
  { value: "asset_sale", label: "Selling something", emoji: "🚗" },
  { value: "other", label: "Other", emoji: "✨" },
];

export function fundingSourceLabel(v: string | null | undefined): string {
  return FUNDING_SOURCES.find((s) => s.value === v)?.label ?? "Other";
}

export function fundingSourceEmoji(v: string | null | undefined): string {
  return FUNDING_SOURCES.find((s) => s.value === v)?.emoji ?? "✨";
}

/** Level monthly payment that clears `principal` over `months` at `apr`. */
export function loanPayment(principal: number, apr: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0;
  const r = apr / 100 / 12;
  if (r <= 0) return principal / months;
  return (principal * r) / (1 - Math.pow(1 + r, -months));
}

export const DEFAULT_LOAN_APR = 9.99;
export const DEFAULT_LOAN_TERM = 60;

/** The synthetic debt a loan wave becomes. */
export function waveLoanId(waveId: string): string {
  return `wave:${waveId}`;
}

/**
 * What a wave actually brings in.
 *
 * A refinance with no amount typed in auto-sizes to the debt it replaces, so
 * the cash it brings is that debt's projected balance on the day it lands —
 * not the zero sitting in the amount box.
 */
export function waveCash(wave: Wave, balances: Record<string, number> = {}): number {
  if (wave.amount > 0.5) return wave.amount;
  if (wave.kind === "loan" && wave.replacesDebtId) return balances[wave.replacesDebtId] ?? 0;
  return wave.amount;
}

/**
 * The payoff a refinance funds out of its own proceeds.
 *
 * "Replaces" means the new loan's first job is clearing the old debt, and
 * that costs money like every other payoff — only what's left over is
 * cash-out to spend elsewhere. Borrow $18,000 against a $9,923 loan and you
 * have $8,077 to work with, not $18,000.
 *
 * Derived from the wave on every pass rather than stored as a lump, so it can
 * never go stale against the "Replaces" dropdown or get edited into a number
 * that doesn't clear the debt it's named after.
 */
export function refinancePayoffLump(
  wave: Wave,
  balances: Record<string, number>,
): Lump | null {
  if (wave.kind !== "loan" || !wave.replacesDebtId) return null;
  const owed = Math.round((balances[wave.replacesDebtId] ?? 0) * 100) / 100;
  if (owed <= 0.005) return null;
  return {
    debtId: wave.replacesDebtId,
    waveId: wave.id,
    amount: owed,
    date: wave.date,
    full: true,
    refinancePayoff: true,
  };
}

/**
 * The debts a plan's loan waves create. Empty if no wave is a loan.
 *
 * A loan wave with no amount typed in is only kept if it replaces an
 * existing debt — that's "auto-size to what it replaces," not "borrow
 * nothing." `simulate` resolves the real balance (and payment) once it
 * reaches that wave's month; here it's a zeroed placeholder.
 *
 * `eligibleDebtIds`, when given, is the plan's current active debt universe
 * (after the type toggles, owner scope, and skip list are applied). A
 * refinance wave whose `replacesDebtId` has fallen out of that universe gets
 * dropped along with it — otherwise the excluded debt's balance vanishes
 * from the total while the synthetic loan that was supposed to replace it
 * keeps contributing, inflating the plan.
 */
export function loanDebtsFromWaves(waves: Wave[], eligibleDebtIds?: Set<string>): PlanDebt[] {
  return waves
    .filter((w) => {
      if (w.kind !== "loan") return false;
      if (w.replacesDebtId) return !eligibleDebtIds || eligibleDebtIds.has(w.replacesDebtId);
      return w.amount > 0;
    })
    .map((w) => {
      const apr = w.apr ?? DEFAULT_LOAN_APR;
      const term = w.termMonths ?? DEFAULT_LOAN_TERM;
      const amount = w.amount > 0 ? w.amount : 0;
      return {
        id: waveLoanId(w.id),
        name: `${w.label} (new loan)`,
        scope: "chris",
        type: "personal_loan",
        balance: amount,
        apr,
        minPayment: loanPayment(amount, apr, term),
        termMonths: term,
        startsOn: w.date,
        isNew: true,
        replacesDebtId: w.replacesDebtId ?? null,
      } satisfies PlanDebt;
    });
}

export type Snapshot = {
  date: string;
  totalBalance: number;
  totalMinPayment: number;
  monthlyInterest: number;
  perDebt: Record<string, number>;
};

export type SimResult = {
  /** Interest accrued across the whole horizon. */
  totalInterest: number;
  /** Months until every debt hits zero, or null if not within the horizon. */
  monthsToPayoff: number | null;
  perDebt: Record<string, { interest: number; payoffMonth: number | null }>;
  /** Balances captured at the requested dates, before that date's lumps land. */
  snapshotsPre: Snapshot[];
  /** Balances captured at the requested dates, after that date's lumps land. */
  snapshotsPost: Snapshot[];
  /** Lump money that had no balance left to absorb it. */
  unusedCash: number;
  /**
   * Debts still outstanding at the end of the horizon whose payment doesn't
   * meaningfully dent the principal — either no minimum is on file at all, or
   * the minimum only covers the interest (a genuinely interest-only loan).
   * One of these is enough to make `monthsToPayoff` null no matter how much
   * money lands, so it's worth naming rather than reporting a bare "10 yr+".
   */
  stalledDebtIds: string[];
  /**
   * The debts as simulated. A refinance left blank carries the balance and
   * payment it auto-sized to here, not the $0 placeholder it went in with.
   */
  debts: PlanDebt[];
};

export function toPlanDebt(a: DebtAccount, now: Date = new Date()): PlanDebt {
  return {
    id: a.id,
    name: a.name,
    scope: a.scope,
    securedBy: a.secured_by ?? null,
    type: a.type,
    balance: Math.max(0, a.balance),
    apr: effectiveApr(a, now),
    minPayment: Math.max(0, a.min_monthly_payment),
  };
}

/** Whole months from `start` to a YYYY-MM-DD date (never negative). */
export function monthIndex(start: Date, date: string): number {
  const [y, m] = date.split("-").map(Number);
  if (!y || !m) return 0;
  return Math.max(0, (y - start.getFullYear()) * 12 + (m - 1 - start.getMonth()));
}

/** What a debt actually asks for this month: its minimum, but never more than
 *  what's left — a $64 balance doesn't cost a $1,709 payment. */
export function minDueOn(minPayment: number, balance: number): number {
  return Math.max(0, Math.min(minPayment, balance));
}

function buildSnapshot(date: string, bal: Record<string, number>, debts: PlanDebt[]): Snapshot {
  let totalBalance = 0;
  let totalMinPayment = 0;
  let monthlyInterest = 0;
  const perDebt: Record<string, number> = {};
  for (const d of debts) {
    const b = Math.max(0, bal[d.id] ?? 0);
    perDebt[d.id] = b;
    if (b <= 0.005) continue;
    totalBalance += b;
    totalMinPayment += minDueOn(d.minPayment, b);
    monthlyInterest += (b * d.apr) / 100 / 12;
  }
  return { date, totalBalance, totalMinPayment, monthlyInterest, perDebt };
}

/**
 * Run the books forward month by month.
 *
 * Each month: lump sums land first, then interest accrues, then the minimum
 * payment goes out. A debt with no minimum on file is treated as interest-only
 * (balance stays flat) rather than left to compound into a fake number.
 */
export function simulate(
  debts: PlanDebt[],
  lumps: Lump[],
  start: Date,
  snapshotDates: string[] = [],
  horizon: number = HORIZON_MONTHS,
): SimResult {
  // A local copy: a loan wave with no amount typed in gets its balance and
  // payment resolved below, once the simulation reaches its month — this
  // never mutates what the caller passed in.
  const debtList = [...debts];
  const indexById = new Map(debtList.map((d, i) => [d.id, i]));

  const bal: Record<string, number> = {};
  const interest: Record<string, number> = {};
  const payoffMonth: Record<string, number | null> = {};
  // A refinance loan doesn't exist until the day it's drawn, so it starts at
  // zero and gets switched on in the month it lands. One left blank
  // auto-sizes to the debt it replaces, so it's drawn among that month's
  // lumps on its own date instead — even in month 0.
  const startsAt = new Map<number, PlanDebt[]>();
  const drawsAt = new Map<number, PlanDebt[]>();
  let lastStartMonth = 0;
  for (const d of debtList) {
    const start_ = d.startsOn ? monthIndex(start, d.startsOn) : 0;
    const autoSized = !!d.replacesDebtId && d.balance <= 0.005;
    bal[d.id] = start_ > 0 || autoSized ? 0 : d.balance;
    interest[d.id] = 0;
    payoffMonth[d.id] = start_ === 0 && !autoSized && d.balance <= 0.005 ? 0 : null;
    const target = autoSized ? drawsAt : start_ > 0 ? startsAt : null;
    if (target) {
      lastStartMonth = Math.max(lastStartMonth, start_);
      const list = target.get(start_);
      if (list) list.push(d);
      else target.set(start_, [d]);
    }
  }

  const lumpsByMonth = new Map<number, Lump[]>();
  for (const l of lumps) {
    if (l.amount <= 0) continue;
    const mi = monthIndex(start, l.date);
    const list = lumpsByMonth.get(mi);
    if (list) list.push(l);
    else lumpsByMonth.set(mi, [l]);
  }

  const snapsByMonth = new Map<number, string[]>();
  let lastSnapMonth = 0;
  for (const date of snapshotDates) {
    const mi = monthIndex(start, date);
    lastSnapMonth = Math.max(lastSnapMonth, mi);
    const list = snapsByMonth.get(mi);
    if (list) list.push(date);
    else snapsByMonth.set(mi, [date]);
  }

  const snapshotsPre: Snapshot[] = [];
  const snapshotsPost: Snapshot[] = [];
  let totalInterest = 0;
  let unusedCash = 0;
  let monthsToPayoff: number | null = null;

  for (let i = 0; i <= horizon; i++) {
    for (const d of startsAt.get(i) ?? []) bal[d.id] = d.balance;

    const snapDates = snapsByMonth.get(i);
    if (snapDates) {
      for (const date of snapDates) snapshotsPre.push(buildSnapshot(date, bal, debtList));
    }

    // A refinance with no amount typed in auto-sizes to what it replaces,
    // read on its own date — after that month's earlier payments have landed,
    // before any on or after it. The payment is recomputed against that
    // balance too, since the one baked in at build time assumed a $0 loan.
    //
    // The debt being replaced is deliberately NOT wiped here. A refinance
    // pays the old loan off out of its own proceeds, which is a lump like any
    // other — `refinancePayoffLump` builds it and the loop below spends the
    // cash. Clearing it for free here used to hand the plan the whole loan
    // amount to spend elsewhere *and* erase the old balance, inventing money
    // nobody borrowed.
    const draws = [...(drawsAt.get(i) ?? [])].sort((a, b) =>
      (a.startsOn ?? "").localeCompare(b.startsOn ?? ""),
    );
    let drawn = 0;
    const drawThrough = (date: string | null) => {
      while (drawn < draws.length && (date === null || (draws[drawn].startsOn ?? "") <= date)) {
        const d = draws[drawn++];
        const projectedBalance = bal[d.replacesDebtId ?? ""] ?? 0;
        const idx = indexById.get(d.id);
        if (idx !== undefined) {
          debtList[idx] = {
            ...d,
            balance: projectedBalance,
            minPayment: loanPayment(projectedBalance, d.apr, d.termMonths ?? DEFAULT_LOAN_TERM),
          };
        }
        bal[d.id] = projectedBalance;
        if (projectedBalance <= 0.005) payoffMonth[d.id] = i;
      }
    };

    const monthLumps = [...(lumpsByMonth.get(i) ?? [])].sort((a, b) => a.date.localeCompare(b.date));
    for (const l of monthLumps) {
      drawThrough(l.date);
      const cur = bal[l.debtId] ?? 0;
      const applied = Math.min(l.amount, cur);
      bal[l.debtId] = cur - applied;
      if (l.toDebtId) {
        // A transfer moves the balance rather than clearing it, so none of the
        // wave's cash is spent and nothing can be "unused".
        bal[l.toDebtId] = (bal[l.toDebtId] ?? 0) + applied;
        // The receiving debt is back in the red, so an earlier payoff no
        // longer stands.
        if (bal[l.toDebtId] > 0.005) payoffMonth[l.toDebtId] = null;
      } else {
        unusedCash += l.amount - applied;
      }
      if (bal[l.debtId] <= 0.005 && payoffMonth[l.debtId] === null) payoffMonth[l.debtId] = i;
    }
    drawThrough(null);

    if (snapDates) {
      for (const date of snapDates) snapshotsPost.push(buildSnapshot(date, bal, debtList));
    }

    const anyLeft = debtList.some((d) => (bal[d.id] ?? 0) > 0.005);
    if (!anyLeft) {
      // Not debt-free yet if a refinance loan is still due to be drawn.
      if (monthsToPayoff === null && i >= lastStartMonth) monthsToPayoff = i;
      if (i >= lastSnapMonth && i >= lastStartMonth) break;
      continue;
    }

    // The last pass only lands that month's lumps and snapshots. Accruing
    // here too would make "10 yr" of interest 121 months long.
    if (i === horizon) break;

    for (const d of debtList) {
      const b = bal[d.id] ?? 0;
      if (b <= 0.005) continue;
      const monthlyInterest = (b * d.apr) / 100 / 12;
      // No minimum on file → assume interest-only so the balance stays put
      // instead of compounding into a number that isn't real.
      const payment = d.minPayment > 0 ? d.minPayment : monthlyInterest;
      const next = Math.max(0, b + monthlyInterest - payment);
      totalInterest += monthlyInterest;
      interest[d.id] += monthlyInterest;
      bal[d.id] = next;
      if (next <= 0.005 && payoffMonth[d.id] === null) payoffMonth[d.id] = i + 1;
    }
  }

  const perDebt: Record<string, { interest: number; payoffMonth: number | null }> = {};
  for (const d of debtList) perDebt[d.id] = { interest: interest[d.id], payoffMonth: payoffMonth[d.id] };

  // Less than a dollar a month coming off the principal is "never" in any
  // sense the user cares about. The Fathers Loan is the live example: a
  // $322.52 payment against $322.519 of monthly interest technically
  // amortizes, at a tenth of a cent a month.
  const PRINCIPAL_FLOOR = 1;
  const stalledDebtIds = debtList
    .filter((d) => {
      const b = bal[d.id] ?? 0;
      if (b <= 0.005) return false;
      if (d.minPayment <= 0) return true;
      const monthlyInterest = (b * d.apr) / 100 / 12;
      return d.minPayment - monthlyInterest < PRINCIPAL_FLOOR;
    })
    .map((d) => d.id);

  return {
    totalInterest,
    monthsToPayoff,
    perDebt,
    snapshotsPre,
    snapshotsPost,
    unusedCash,
    stalledDebtIds,
    debts: debtList,
  };
}

/**
 * Avalanche allocation: each wave's cash goes at the highest rate first.
 *
 * Waves are handled in date order and re-simulated as we go, so wave 2 only
 * sees what wave 1 actually left behind. Borrowed money only ever goes at
 * debt that costs more than the loan does — refinancing into a worse rate is
 * never the recommendation.
 *
 * `excludedDebtIds` and `protectedAmounts` are hands-off instructions from the
 * person running the plan, not something the math would ever infer — the
 * highest-rate card is exactly the one avalanche wants to hit, which is
 * precisely the one someone might not want auto-paid (a card in a kid's name,
 * one they're actively rebuilding, one they'd rather pay by hand). Excluded
 * debts never get a lump; protected debts keep the given amount of balance
 * off-limits, so auto-plan can still use what's above it. A wave's own
 * `excludedDebtIds` works the same way but scoped to just that wave.
 *
 * `lockedLumps` are amounts someone typed in by hand and pinned in place —
 * they come back in the result exactly as given, their cash is spent before
 * anything else in their wave, and the debt they pay is otherwise left alone
 * for that wave (avalanche can still hit it again in a later, unlocked wave).
 * A seed lump passed in *without* `locked` set (the per-wave suggestions seed
 * every amount already typed in) is spent first the same way, but its debt
 * stays open: if it still has balance left, more cash can go on top of it.
 * Otherwise leftover cash would skip a 10% loan that's only part-paid and
 * land on a 0% card instead.
 */
export function autoAllocate(
  debts: PlanDebt[],
  newLoans: PlanDebt[],
  waves: Wave[],
  start: Date,
  excludedDebtIds: Set<string> = new Set(),
  protectedAmounts: Record<string, number> = {},
  lockedLumps: Lump[] = [],
): Lump[] {
  const universe = [...debts, ...newLoans];
  const byRate = [...debts]
    .filter((d) => !d.isNew && !excludedDebtIds.has(d.id))
    .sort((a, b) => b.apr - a.apr || b.balance - a.balance);
  const ordered = [...waves]
    // A blank refinance still lands — it auto-sizes to the debt it replaces,
    // so dropping it here would leave that debt standing in the balances
    // every later wave gets measured against.
    .filter((w) => w.amount > 0 || (w.kind === "loan" && !!w.replacesDebtId))
    .sort((a, b) => a.date.localeCompare(b.date));
  const protectedOf = (id: string) => Math.max(0, protectedAmounts[id] ?? 0);

  const lockedByWave = new Map<string, Lump[]>();
  for (const l of lockedLumps) {
    if (l.amount <= 0) continue;
    const list = lockedByWave.get(l.waveId);
    if (list) list.push(l);
    else lockedByWave.set(l.waveId, [l]);
  }

  const lumps: Lump[] = [];
  // What the running simulation sees: the allocations below, plus each
  // refinance's own payoff. Those payoffs are derived from the wave rather
  // than returned, so "Use this plan" never stores an allocation that could
  // later drift away from the Replaces dropdown it came from.
  const simLumps: Lump[] = [];
  const allocate = (l: Lump) => {
    lumps.push(l);
    simLumps.push(l);
  };
  for (const wave of ordered) {
    const waveExcluded = new Set(wave.excludedDebtIds ?? []);
    // Locked lumps go in first — the simulation (and everything else this
    // wave allocates) has to see them already spent, not layered on top.
    // Dated by the wave, not the stored lump — a lump saved before its wave
    // was moved still carries the old date.
    const locked = (lockedByWave.get(wave.id) ?? []).map((l) => ({ ...l, date: wave.date }));
    for (const l of locked) allocate({ ...l, locked: true });

    const sim = simulate(universe, simLumps, start, [wave.date]);
    const balances = sim.snapshotsPost[0]?.perDebt ?? {};
    const floor = wave.kind === "loan" ? (wave.apr ?? DEFAULT_LOAN_APR) : 0;
    // Only a real lock keeps a debt hands-off. An amount that's merely been
    // typed in already is spent, but the debt can still take a top-up.
    const taken = new Set<string>(
      (lockedByWave.get(wave.id) ?? []).filter((l) => l.locked).map((l) => l.debtId),
    );

    // A refinance's proceeds clear the debt it replaces first. Only what's
    // left over is cash-out the avalanche gets to spend.
    let cash = waveCash(wave, balances);
    const payoff = refinancePayoffLump(wave, balances);
    if (payoff) {
      simLumps.push(payoff);
      cash = Math.max(0, cash - payoff.amount);
      taken.add(payoff.debtId);
    }
    cash = Math.max(0, cash - locked.reduce((s, l) => s + l.amount, 0));

    for (const d of byRate) {
      if (cash <= 0.5) break;
      if (taken.has(d.id) || waveExcluded.has(d.id)) continue;
      if (d.apr <= floor + 0.01) continue;
      const available = Math.max(0, (balances[d.id] ?? 0) - protectedOf(d.id));
      if (available <= 1) continue;
      const amount = Math.min(cash, available);
      allocate({ debtId: d.id, waveId: wave.id, amount, date: wave.date });
      taken.add(d.id);
      cash -= amount;
    }

    // Anything left over has beaten every rate worth beating. Sweep it into
    // whatever balance remains — including the 0% ones the avalanche pass
    // skips on purpose. Without this, cash strands next to debts it could
    // have cleared, and a 0%-with-no-minimum debt (a written-off residual, a
    // deferred balloon) can never reach zero at all: the simulation gives it
    // no payment and no interest, so its balance freezes and the plan reports
    // "10 yr+" no matter how much money lands.
    //
    // Cash only. Borrowed money is never swept: paying a 0% balance with a
    // 9.99% loan makes the picture strictly worse, and the honest answer to
    // leftover loan proceeds is to borrow less. Excluded and protected debts
    // stay off-limits here too — the sweep is a last resort, not a loophole
    // around what was deliberately turned off.
    if (cash > 0.5 && wave.kind !== "loan") {
      for (const d of byRate) {
        if (cash <= 0.5) break;
        if (taken.has(d.id) || waveExcluded.has(d.id)) continue;
        const available = Math.max(0, (balances[d.id] ?? 0) - protectedOf(d.id));
        if (available <= 1) continue;
        const amount = Math.min(cash, available);
        allocate({ debtId: d.id, waveId: wave.id, amount, date: wave.date });
        cash -= amount;
      }
    }
  }
  return lumps;
}

export type PlanComparison = {
  baseline: SimResult;
  plan: SimResult;
  /** Right before the first wave lands (i.e. today's picture). */
  before: Snapshot;
  /** Right after the last wave lands. */
  after: Snapshot;
  interestSaved: number;
  monthlyInterestSaved: number;
  monthlyPaymentFreed: number;
  balanceCleared: number;
  /** Debts that go to zero because of the plan. */
  clearedDebts: PlanDebt[];
  /** Refinance loans the plan takes on, with their cost (auto-sized ones resolved). */
  newLoans: PlanDebt[];
  newLoanBalance: number;
  newLoanPayment: number;
  unusedCash: number;
};

/**
 * Baseline (do nothing but pay minimums) vs. the plan.
 *
 * `newLoans` only exist on the plan side — the whole point is to see whether
 * the loan's own interest and payment are worth what it buys you.
 */
export function comparePlan(
  debts: PlanDebt[],
  newLoans: PlanDebt[],
  lumps: Lump[],
  waves: Wave[],
  start: Date,
): PlanComparison {
  const dates = [...waves].map((w) => w.date).sort((a, b) => a.localeCompare(b));
  const lastDate = dates[dates.length - 1] ?? ymd(start);

  const baseline = simulate(debts, [], start, [lastDate]);
  const plan = simulate([...debts, ...newLoans], lumps, start, [lastDate]);

  // "Before" is measured at the same date as "after" on the baseline path, so
  // the comparison isolates the lump sums instead of also counting the normal
  // minimum payments made in between.
  const before = baseline.snapshotsPost[0] ?? buildSnapshot(lastDate, {}, debts);
  const after = plan.snapshotsPost[0] ?? before;

  const clearedDebts = debts.filter(
    (d) => (before.perDebt[d.id] ?? 0) > 0.005 && (after.perDebt[d.id] ?? 0) <= 0.005,
  );

  const simulatedById = new Map(plan.debts.map((d) => [d.id, d]));
  const resolvedNewLoans = newLoans.map((l) => simulatedById.get(l.id) ?? l);

  return {
    baseline,
    plan,
    before,
    after,
    interestSaved: baseline.totalInterest - plan.totalInterest,
    monthlyInterestSaved: before.monthlyInterest - after.monthlyInterest,
    monthlyPaymentFreed: before.totalMinPayment - after.totalMinPayment,
    balanceCleared: before.totalBalance - after.totalBalance,
    clearedDebts,
    newLoans: resolvedNewLoans,
    newLoanBalance: resolvedNewLoans.reduce((s, l) => s + l.balance, 0),
    newLoanPayment: resolvedNewLoans.reduce((s, l) => s + l.minPayment, 0),
    unusedCash: plan.unusedCash,
  };
}

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function fmtDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return `${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")}/${y}`;
}

/**
 * Balances each debt will carry on `date`, given the lumps already planned.
 * Every lump passed in is dated before `date`, so the balance is read after
 * that month's lumps land — an earlier wave in the same month has already
 * paid by the time this one arrives.
 */
export function balanceAt(
  debts: PlanDebt[],
  lumps: Lump[],
  date: string,
  today: Date,
): Record<string, number> {
  return simulate(debts, lumps, today, [date]).snapshotsPost[0]?.perDebt ?? {};
}

/**
 * Resolves a wave/lump schedule into per-wave projected balances and lumps
 * with "Full" amounts priced against them. Shared by the real plan and the
 * Instant Payoff what-if overlay, and read by /divorce/stabilize — the same engine, just fed a different
 * schedule, so the two never drift out of sync with each other.
 */
export function resolveWaves(
  universe: PlanDebt[],
  waves: Wave[],
  lumps: Lump[],
  today: Date,
): { projectedByWave: Record<string, Record<string, number>>; resolvedLumps: Lump[] } {
  const wavesByDate = new Map<string, Wave[]>();
  for (const w of waves) {
    const list = wavesByDate.get(w.date);
    if (list) list.push(w);
    else wavesByDate.set(w.date, [w]);
  }
  const dates = Array.from(wavesByDate.keys()).sort((a, b) => a.localeCompare(b));

  const projected: Record<string, Record<string, number>> = {};
  const resolved: Lump[] = [];
  for (const dt of dates) {
    // Every wave landing on the same date shares one "before" balance, so
    // same-day waves never see each other's payoffs — only what's already
    // resolved from a strictly earlier date does.
    const balances = balanceAt(universe, resolved, dt, today);
    const group = wavesByDate.get(dt) ?? [];
    const groupLumps: Lump[] = [];
    for (const w of group) {
      projected[w.id] = balances;
      // A refinance pays off the debt it replaces out of its own proceeds,
      // so that payoff is a real allocation that spends real cash — only the
      // remainder is cash-out. It's rebuilt here rather than stored, and it
      // only counts while the loan it belongs to is actually in the plan
      // (`loanDebtsFromWaves` drops a refinance whose debt got filtered out).
      const loanInPlan = universe.some((d) => d.id === waveLoanId(w.id));
      const payoff = loanInPlan ? refinancePayoffLump(w, balances) : null;
      if (payoff) groupLumps.push(payoff);
      for (const l of lumps.filter((x) => x.waveId === w.id)) {
        // A hand-entered payment on the debt being refinanced is the same
        // move as the payoff above — keep one of them, not both.
        if (payoff && l.debtId === payoff.debtId && !isTransfer(l)) continue;
        const amount = l.full
          ? Math.round((balances[l.debtId] ?? 0) * 100) / 100
          : l.amount;
        // A lump lands when its wave does. The date stored on it is only a
        // copy from when it was assigned, and goes stale once the wave moves.
        groupLumps.push({ ...l, amount, date: w.date });
      }
    }
    resolved.push(...groupLumps);
  }
  return { projectedByWave: projected, resolvedLumps: resolved };
}
