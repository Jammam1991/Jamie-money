/**
 * Everything the simple Refinance & Payoff screen shows, worked out in one
 * pure function so it can be checked without a browser.
 *
 * It is the same pipeline the detailed planner (components/RefinancePlanner)
 * runs — same filters, same "whose debt" scoping, same engine in
 * lib/refinance — so the two screens always agree on every number. If you
 * change how the planner scopes or resolves a plan, change it here too.
 */

import type { DebtAccount } from "@/lib/debt";
import { isHelocAccount } from "@/lib/heloc";
import {
  autoAllocate,
  comparePlan,
  DEFAULT_LOAN_APR,
  DEFAULT_LOAN_TERM,
  isTransfer,
  loanDebtsFromWaves,
  loanPayment,
  minDueOn,
  refinancePayoffLump,
  resolveWaves,
  simulate,
  toPlanDebt,
  waveCash,
  waveLoanId,
  type Lump,
  type PlanComparison,
  type PlanDebt,
  type Snapshot,
  type Wave,
} from "@/lib/refinance";
import { planOwnerOf, PLAN_OWNERS, type PlanOwner, type RefinancePlan } from "@/lib/refinance-plan";

export type Totals = { owed: number; pay: number; interest: number };

export type WavePayment = {
  debtId: string;
  name: string;
  apr: number;
  /** What the plan says to pay. */
  amount: number;
  /** What actually lands — never more than the debt owes that day. */
  applied: number;
  /** What the debt owes the day this money lands, before it's paid. */
  owedThatDay: number;
  /** Goes all the way to $0 that day. */
  clears: boolean;
  /** "Pay it all" — follows the balance if the date moves. */
  full: boolean;
  /** Pinned in the detailed planner; "Pick for me" leaves it alone. */
  locked: boolean;
  /** Paid out of a refinance's own loan. Follows the "refinancing" pick. */
  refinancePayoff: boolean;
  /** Outside "whose debt" — the money is spent, but not counted in the totals. */
  outsideView: boolean;
};

export type WaveTransfer = { from: string; to: string; amount: number };

export type WaveStep = {
  wave: Wave;
  /** What the money brings in (a blank refinance sizes itself to the debt). */
  cash: number;
  payments: WavePayment[];
  transfers: WaveTransfer[];
  /** Cash actually used on debt. */
  spent: number;
  /** Cash not pointed at any debt yet. */
  leftover: number;
  /** More assigned than the money brings in. */
  overBy: number;
  /** The new loan this money is, as the engine sized it. Null for cash. */
  loan: PlanDebt | null;
  /** This view's totals the day the money lands, just before and just after. */
  before: Totals;
  after: Totals;
};

export type DebtRow = {
  debt: PlanDebt;
  owner: PlanOwner;
  /** Balance on the last money date if you only paid minimums. */
  withoutPlan: number;
  /** Balance on the last money date with the plan. */
  withPlan: number;
  /** Paid to $0 because of the plan. */
  clearedByPlan: boolean;
  /** Which money paid it off, when one did. */
  clearedBy: string | null;
};

export type PlanView = {
  /** Every debt with a balance in this sub-view, before any filter. */
  allDebts: PlanDebt[];
  /** Owners that actually have debt on file. */
  availableOwners: PlanOwner[];
  /** Every household debt a money event may pay. */
  pickableDebts: PlanDebt[];
  /** The plan's working set: picked owners + anything already paid from outside. */
  debts: PlanDebt[];
  /** Exactly the picked owners — what every total is measured on. */
  scopedDebts: PlanDebt[];
  newLoans: PlanDebt[];
  projectedByWave: Record<string, Record<string, number>>;
  resolvedLumps: Lump[];
  comparison: PlanComparison;
  today: Totals & { apr: number };
  steps: WaveStep[];
  debtRows: DebtRow[];
  /** Total money coming in across every event. */
  totalCash: number;
  /** True once any money is pointed at a debt. */
  hasPlan: boolean;
};

const EPS = 0.005;

const totalsOf = (s: Snapshot): Totals => ({
  owed: s.totalBalance,
  pay: s.totalMinPayment,
  interest: s.monthlyInterest,
});

function byRate(a: PlanDebt, b: PlanDebt): number {
  return b.apr - a.apr || b.balance - a.balance;
}

export function buildPlanView({
  accounts,
  allAccounts,
  plan,
  today,
}: {
  /** This sub-view's debts (Chris Only / Jamie Only / everyone). */
  accounts: DebtAccount[];
  /** The whole household — money can be aimed at any of it. */
  allAccounts: DebtAccount[];
  plan: RefinancePlan;
  today: Date;
}): PlanView {
  const toDebts = (list: DebtAccount[]) =>
    list
      .filter((a) => a.balance > 0)
      .map((a) => toPlanDebt(a, today))
      .sort(byRate);
  const allDebts = toDebts(accounts);
  const householdDebts = toDebts(allAccounts);

  // Some HELOCs are stored as "mortgage" (they're secured by the house), so
  // they're spotted by name first and the two switches stay independent.
  const passesType = (d: PlanDebt) => {
    const heloc = isHelocAccount(d.name);
    if (plan.skipHeloc && heloc) return false;
    if (plan.skipMortgages && d.type === "mortgage" && !heloc) return false;
    if (plan.skipAutoLoans && d.type === "auto_loan") return false;
    return true;
  };
  const typeEligible = allDebts.filter(passesType);
  const allTypeEligible = householdDebts.filter(passesType);

  const skipped = new Set(plan.skippedDebtIds);
  const pickableDebts = allTypeEligible.filter((d) => !skipped.has(d.id));

  const present = new Set(allDebts.map((d) => planOwnerOf(d.scope, d.securedBy)));
  const availableOwners = PLAN_OWNERS.filter((o) => present.has(o));

  const picked = new Set(plan.owners);
  const scopedDebts = typeEligible.filter((d) => picked.has(planOwnerOf(d.scope, d.securedBy)));
  const scopedIds = new Set(scopedDebts.map((d) => d.id));

  // Money already aimed at a debt outside "whose debt" still has to count in
  // the math, or it would be assigned on screen and silently do nothing.
  const touchedOutside = allTypeEligible.filter(
    (d) =>
      !scopedIds.has(d.id) &&
      !skipped.has(d.id) &&
      plan.lumps.some((l) => l.debtId === d.id || l.toDebtId === d.id),
  );
  const debts = touchedOutside.length ? [...scopedDebts, ...touchedOutside] : scopedDebts;
  const debtIds = new Set(debts.map((d) => d.id));

  // Drop money pointed at debts or events that no longer exist. A transfer
  // whose destination dropped out would turn into a cash payment nobody has.
  const waveIds = new Set(plan.waves.map((w) => w.id));
  const activeLumps = plan.lumps.filter(
    (l) => debtIds.has(l.debtId) && waveIds.has(l.waveId) && (!l.toDebtId || debtIds.has(l.toDebtId)),
  );

  const newLoans = loanDebtsFromWaves(plan.waves, debtIds);
  const universe = [...pickableDebts, ...newLoans];
  const { projectedByWave, resolvedLumps } = resolveWaves(universe, plan.waves, activeLumps, today);

  // A loan counts in this view only for the part spent on this view's debts.
  const pickableIds = new Set(pickableDebts.map((d) => d.id));
  const loanIds = new Set(plan.waves.filter((w) => w.kind === "loan").map((w) => waveLoanId(w.id)));
  const away = new Map<string, number>();
  for (const l of resolvedLumps) {
    if (l.toDebtId || scopedIds.has(l.debtId) || loanIds.has(l.debtId)) continue;
    away.set(l.waveId, (away.get(l.waveId) ?? 0) + l.amount);
  }
  const scopedNewLoans = loanDebtsFromWaves(plan.waves, pickableIds).flatMap((loan) => {
    const waveId = plan.waves.find((w) => waveLoanId(w.id) === loan.id)?.id ?? "";
    if (loan.balance <= EPS) {
      return loan.replacesDebtId && scopedIds.has(loan.replacesDebtId) ? [loan] : [];
    }
    const here = loan.balance - (away.get(waveId) ?? 0);
    if (here <= EPS) return [];
    if (here >= loan.balance) return [loan];
    return [
      {
        ...loan,
        balance: here,
        minPayment: loanPayment(here, loan.apr, loan.termMonths ?? DEFAULT_LOAN_TERM),
      },
    ];
  });
  const inScope = new Set([...scopedIds, ...scopedNewLoans.map((l) => l.id)]);
  const scopedLumps = resolvedLumps.filter((l) => inScope.has(l.debtId));

  const comparison = comparePlan(scopedDebts, scopedNewLoans, scopedLumps, plan.waves, today);

  // Today, straight off the balances on file.
  let owed = 0;
  let pay = 0;
  let interest = 0;
  let weighted = 0;
  for (const d of scopedDebts) {
    owed += d.balance;
    pay += minDueOn(d.minPayment, d.balance);
    interest += (d.balance * d.apr) / 100 / 12;
    weighted += d.balance * d.apr;
  }

  // ── One step per money event, oldest first ──────────────────────────
  const sorted = [...plan.waves].sort((a, b) => a.date.localeCompare(b.date));
  const dates = sorted.map((w) => w.date);

  // Whole-household run, read the day each event lands (after its money),
  // to tell which payments take a debt all the way to zero.
  const fullRun = simulate(universe, resolvedLumps, today, dates);
  const simDebtById = new Map(fullRun.debts.map((d) => [d.id, d]));
  const nameOf = (id: string) => simDebtById.get(id)?.name ?? "a debt";

  // This view's totals just before and just after each event: run the plan
  // with only the first k events, k = 0..n, read on each event's date.
  const order = new Map(sorted.map((w, i) => [w.id, i]));
  const loanOrder = new Map(sorted.map((w, i) => [waveLoanId(w.id), i]));
  const runs = Array.from({ length: sorted.length + 1 }, (_, k) =>
    simulate(
      [...scopedDebts, ...scopedNewLoans.filter((d) => (loanOrder.get(d.id) ?? -1) < k)],
      scopedLumps.filter((l) => (order.get(l.waveId) ?? Infinity) < k),
      today,
      dates,
    ),
  );

  const steps: WaveStep[] = sorted.map((wave, k) => {
    const projected = projectedByWave[wave.id] ?? {};
    const after = fullRun.snapshotsPost[k]?.perDebt ?? {};
    const own = resolvedLumps.filter((l) => l.waveId === wave.id && l.amount > EPS);
    const payments: WavePayment[] = own
      .filter((l) => !isTransfer(l))
      .map((l) => {
        const owedThatDay = Math.max(0, projected[l.debtId] ?? 0);
        return {
          debtId: l.debtId,
          name: nameOf(l.debtId),
          apr: simDebtById.get(l.debtId)?.apr ?? 0,
          amount: l.amount,
          applied: Math.min(l.amount, owedThatDay),
          owedThatDay,
          clears: owedThatDay > EPS && (after[l.debtId] ?? 0) <= EPS,
          full: !!l.full,
          locked: !!l.locked,
          refinancePayoff: !!l.refinancePayoff,
          outsideView: !scopedIds.has(l.debtId),
        };
      });
    const cash = waveCash(wave, projected);
    const spent = payments.reduce((s, p) => s + p.applied, 0);
    const pre = runs[k].snapshotsPost[k];
    const post = runs[k + 1].snapshotsPost[k];
    const empty: Totals = { owed: 0, pay: 0, interest: 0 };
    return {
      wave,
      cash,
      payments,
      transfers: own
        .filter(isTransfer)
        .map((l) => ({ from: nameOf(l.debtId), to: nameOf(l.toDebtId ?? ""), amount: l.amount })),
      spent,
      leftover: Math.max(0, cash - spent),
      overBy: Math.max(0, spent - cash),
      loan: wave.kind === "loan" ? (simDebtById.get(waveLoanId(wave.id)) ?? null) : null,
      before: pre ? totalsOf(pre) : empty,
      after: post ? totalsOf(post) : empty,
    };
  });

  // ── Each debt in this view: where it ends up ────────────────────────
  const clearedById = new Map<string, string>();
  for (const s of steps) {
    for (const p of s.payments) {
      if (p.clears && !clearedById.has(p.debtId)) clearedById.set(p.debtId, s.wave.label);
    }
  }
  const clearedIds = new Set(comparison.clearedDebts.map((d) => d.id));
  const debtRows: DebtRow[] = scopedDebts.map((d) => ({
    debt: d,
    owner: planOwnerOf(d.scope, d.securedBy),
    withoutPlan: comparison.before.perDebt[d.id] ?? 0,
    withPlan: comparison.after.perDebt[d.id] ?? 0,
    clearedByPlan: clearedIds.has(d.id),
    clearedBy: clearedIds.has(d.id) ? (clearedById.get(d.id) ?? null) : null,
  }));

  return {
    allDebts,
    availableOwners,
    pickableDebts,
    debts,
    scopedDebts,
    newLoans,
    projectedByWave,
    resolvedLumps,
    comparison,
    today: { owed, pay, interest, apr: owed > 0 ? weighted / owed : 0 },
    steps,
    debtRows,
    totalCash: steps.reduce((s, st) => s + st.cash, 0),
    hasPlan: resolvedLumps.some((l) => l.amount > EPS),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "Pick for me" on one money event: highest interest first, the same rules as
 * the detailed planner's Auto-plan, but only for this one event and measured
 * against what every other event already does.
 *
 * Only debts being counted ("whose debt") are picked. Paying anything else
 * would spend the money without moving a single number on the screen.
 *
 * Keeps this event's transfers and anything pinned in the detailed planner;
 * replaces its other payments. Debts switched off for auto-picking (or
 * skipped from the plan) are never chosen, and a protected amount is left
 * on its debt. Borrowed money only goes at debt that costs more than the loan,
 * and is never swept onto cheap balances.
 */
export function pickForWave(view: PlanView, plan: RefinancePlan, waveId: string): Lump[] {
  const wave = plan.waves.find((w) => w.id === waveId);
  if (!wave) return plan.lumps;

  const projected = view.projectedByWave[waveId] ?? {};
  const balances: Record<string, number> = { ...projected };
  const taken = new Set<string>();
  let cash = waveCash(wave, projected);

  const loanInPlan = view.newLoans.some((d) => d.id === waveLoanId(wave.id));
  const payoff = loanInPlan ? refinancePayoffLump(wave, projected) : null;
  if (payoff) {
    cash -= payoff.amount;
    taken.add(payoff.debtId);
    balances[payoff.debtId] = 0;
  }

  // What stays: transfers (they spend no cash) and pinned amounts.
  for (const l of view.resolvedLumps) {
    if (l.waveId !== waveId || l.refinancePayoff) continue;
    if (isTransfer(l)) {
      const moved = Math.min(l.amount, balances[l.debtId] ?? 0);
      balances[l.debtId] = (balances[l.debtId] ?? 0) - moved;
      const to = l.toDebtId ?? "";
      balances[to] = (balances[to] ?? 0) + moved;
    } else if (l.locked) {
      cash -= l.amount;
      balances[l.debtId] = Math.max(0, (balances[l.debtId] ?? 0) - l.amount);
      taken.add(l.debtId);
    }
  }
  cash = Math.max(0, cash);

  const excluded = new Set([
    ...plan.autoPlanExcludedIds,
    ...plan.skippedDebtIds,
    ...(wave.excludedDebtIds ?? []),
  ]);
  const candidates = view.scopedDebts.filter((d) => !d.isNew && !excluded.has(d.id)).sort(byRate);
  const floor = wave.kind === "loan" ? (wave.apr ?? DEFAULT_LOAN_APR) : 0;
  const protectedOf = (id: string) => Math.max(0, plan.autoPlanProtected[id] ?? 0);

  const picks: Lump[] = [];
  const give = (d: PlanDebt, amount: number) => {
    const owed = balances[d.id] ?? 0;
    const amt = round2(amount);
    // Clearing a debt is a standing "pay it off", so it follows the balance
    // if the date moves instead of freezing today's guess.
    const full = protectedOf(d.id) === 0 && amt >= owed - EPS;
    picks.push({ debtId: d.id, waveId, amount: full ? round2(owed) : amt, date: wave.date, full });
    balances[d.id] = owed - amount;
    taken.add(d.id);
    cash -= amount;
  };

  for (const d of candidates) {
    if (cash <= 0.5) break;
    if (taken.has(d.id) || d.apr <= floor + 0.01) continue;
    const available = Math.max(0, (balances[d.id] ?? 0) - protectedOf(d.id));
    if (available <= 1) continue;
    give(d, Math.min(cash, available));
  }
  // Cash left after every rate worth beating: sweep it onto what's left,
  // 0% balances included. Never borrowed money.
  if (cash > 0.5 && wave.kind !== "loan") {
    for (const d of candidates) {
      if (cash <= 0.5) break;
      if (taken.has(d.id)) continue;
      const available = Math.max(0, (balances[d.id] ?? 0) - protectedOf(d.id));
      if (available <= 1) continue;
      give(d, Math.min(cash, available));
    }
  }

  const kept = plan.lumps.filter((l) => l.waveId !== waveId || isTransfer(l) || l.locked);
  return [...kept, ...picks];
}

/**
 * "Pick for me" on every money event at once — the detailed planner's
 * Auto-plan, limited to the debts being counted (see `pickForWave`).
 */
export function pickForAll(view: PlanView, plan: RefinancePlan, today: Date): Lump[] {
  const excluded = new Set([...plan.autoPlanExcludedIds, ...plan.skippedDebtIds]);
  const locked = plan.lumps.filter((l) => l.locked && !isTransfer(l));
  const picks = autoAllocate(
    view.scopedDebts,
    view.newLoans,
    plan.waves,
    today,
    excluded,
    plan.autoPlanProtected,
    locked,
  );
  return [...plan.lumps.filter(isTransfer), ...picks];
}

/** Sets (or clears, at 0) one cash payment from one money event. */
export function setPayment(
  lumps: Lump[],
  wave: Wave,
  debtId: string,
  amount: number,
  full = false,
): Lump[] {
  const existing = lumps.find((l) => l.waveId === wave.id && l.debtId === debtId && !isTransfer(l));
  const rest = lumps.filter((l) => l !== existing);
  if (!(amount > 0)) return rest;
  return [
    ...rest,
    { waveId: wave.id, debtId, amount: round2(amount), date: wave.date, toDebtId: null, full, locked: existing?.locked },
  ];
}

// ── Dates ────────────────────────────────────────────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-30" → "Nov 30, 2026". Read from the text, never through Date (no day-early slip). */
export function fmtDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** The month `months` from `start`, as "Mar 2031". */
export function fmtMonthsFrom(start: Date, months: number): string {
  const total = start.getFullYear() * 12 + start.getMonth() + months;
  return `${MONTHS[total % 12]} ${Math.floor(total / 12)}`;
}

/** "2026-12-05" from a Date's own calendar fields. */
export function ymdOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The same calendar day `months` later (clamped to the month's last day). */
export function addMonthsYmd(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(ny, nm + 1, 0).getDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** A Date at local noon on a "YYYY-MM-DD" day — the same on the server and the phone. */
export function dateFromYmd(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12);
}
