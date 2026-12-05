// ── What's inside the Debt card's big number ─────────────────────────────────
// Chris, 2026-12-05: "i want to be able to drill down to see details." The
// card's "See what's in this" lists the groups behind whichever total is
// showing, and the accounts inside each group. The lists come straight from
// debtTotals (the same lists the totals are summed from), so nothing here
// works a balance out — it only sorts the lists into groups, rounds them so
// the whole dollars shown add up, and lines today up against the future.

import { negEquityId, sumItems, type DebtItem, type GymShareMath, type JamieResponsibleParts, type JamieSecuredParts, type SpendingDebtParts } from "./debtTotals";

export type DebtParts = {
  joint: SpendingDebtParts | null;
  jamie: JamieResponsibleParts;
  secured: JamieSecuredParts | null;
};

export type BreakdownView = "joint" | "jamie" | "secured";

type Group = {
  key: string;
  label: string;
  items: DebtItem[];
  /** A figure this group must show as, already rounded (the gym share math)… */
  pinned?: number;
  /** …and the exact figure it stands for, which is what the big number holds. */
  exact?: number;
};

/** One group, on one side or both: whole dollars, each list adding up to its group. */
export type BreakdownRow = {
  key: string;
  label: string;
  today: number;
  future: number | null;
  items: { id: string; name: string; today: number; future: number | null }[];
};

/**
 * The gym share's math, in whole dollars worked out from each other, so the
 * steps shown always add up: what went into the gym, Jamie's split of it, less
 * the gym loans already in his name.
 */
export function gymShareSteps(m: GymShareMath) {
  const gymLoans = Math.round(m.gymLoans);
  const chrisPutIn = Math.round(m.chrisPutIn);
  const wentIn = gymLoans + chrisPutIn;
  const share = Math.round((wentIn * m.splitPct) / 100);
  return { gymLoans, chrisPutIn, wentIn, splitPct: m.splitPct, share, owes: Math.max(0, share - gymLoans) };
}

/**
 * Whole dollars that add up to `target`: each value rounded on its own, and
 * the dollar or two that rounding leaves over put on the biggest one. Rounding
 * each on its own keeps an account that hasn't moved at the same figure on
 * both sides of today → future; only the biggest account ever absorbs the
 * difference, where a dollar is least noticed.
 */
export function roundToTotal(values: number[], target: number): number[] {
  const out = values.map(Math.round);
  const left = target - out.reduce((s, v) => s + v, 0);
  if (left !== 0 && values.length > 0) {
    const biggest = values.reduce((best, v, i) => (Math.abs(v) > Math.abs(values[best]) ? i : best), 0);
    out[biggest] += left;
  }
  return out;
}

const total = (g: Group) => g.exact ?? g.pinned ?? sumItems(g.items);

/** The groups behind one total: what it counts, and what it leaves out. */
export function breakdownGroups(
  view: BreakdownView,
  parts: DebtParts,
  negEquityOn: boolean,
): { counted: Group[]; notCounted: Group[] } {
  if (view === "jamie") {
    const p = parts.jamie;
    const steps = gymShareSteps(p.gymShare);
    return {
      counted: [
        { key: "own", label: "His own cards and loans", items: p.own },
        // Pinned to the figures the gym-share math shows, so the two agree.
        { key: "gym", label: "Gym loans in his name", items: p.gym, pinned: steps.gymLoans, exact: p.gymShare.gymLoans },
        { key: "gymShare", label: "What he owes Chris for the gym", items: [], pinned: steps.owes, exact: p.gymShare.balance },
      ],
      notCounted: [],
    };
  }
  if (view === "secured") {
    const p = parts.secured;
    if (!p) return { counted: [], notCounted: [] };
    return {
      counted: [
        { key: "own", label: "His own cards and loans, his car too", items: p.own },
        { key: "joint", label: "Accounts in both names", items: p.joint },
        { key: "gym", label: "Gym debts he signed for", items: p.gym },
      ],
      notCounted: [],
    };
  }
  const p = parts.joint;
  if (!p) return { counted: [], notCounted: [] };
  // Switched off, the old-car debt goes back inside its car loan.
  const carLoans = negEquityOn
    ? p.carLoans
    : p.carLoans.map((c) => {
        const rolled = p.negEquity.find((n) => n.id === negEquityId(c.id));
        return rolled ? { ...c, balance: c.balance + rolled.balance } : c;
      });
  return {
    counted: [
      { key: "personal", label: "Chris and Jamie's own cards and loans", items: p.personal },
      { key: "gym", label: "The gym's loans and cards", items: p.gym },
      ...(negEquityOn ? [{ key: "negEquity", label: "Old-car debt rolled into the car loan", items: p.negEquity }] : []),
    ],
    notCounted: [
      { key: "tdBank", label: "TD Bank", items: p.tdBank },
      { key: "carLoans", label: "Car loans", items: carLoans },
    ],
  };
}

// Whole dollars for one side. Counted groups add up to the big number; each
// not-counted group stands alone; the accounts in a group add up to it. The
// accounts are rounded together across the groups being added up, so any
// leftover dollar lands on one account, not one per group.
function roundSide(groups: Group[], addUp: boolean) {
  const units = addUp ? [groups] : groups.map((g) => [g]);
  const shownItems = new Map<Group, number[]>();
  for (const unit of units) {
    const target = Math.round(unit.reduce((s, g) => s + total(g), 0)) - unit.reduce((s, g) => s + (g.pinned ?? 0), 0);
    const free = unit.filter((g) => g.pinned === undefined);
    const rounded = roundToTotal(free.flatMap((g) => g.items.map((i) => i.balance)), target);
    let k = 0;
    for (const g of free) shownItems.set(g, g.items.map(() => rounded[k++]));
  }
  return groups.map((g) => {
    const items =
      shownItems.get(g) ??
      (g.pinned === undefined
        ? g.items.map((i) => Math.round(i.balance))
        : roundToTotal(g.items.map((i) => i.balance), g.pinned));
    const shown = g.pinned ?? items.reduce((s, v) => s + v, 0);
    return { ...g, shown, items: g.items.map((it, k) => ({ ...it, shown: items[k] })) };
  });
}

/** Today's groups, lined up with the future's when there is one. Empty groups drop out. */
export function breakdownRows(today: Group[], future: Group[] | null, addUp: boolean): BreakdownRow[] {
  const now = roundSide(today, addUp);
  const later = future ? roundSide(future, addUp) : null;
  return now
    .map((g) => {
      const f = later?.find((x) => x.key === g.key);
      const ids = [...g.items.map((i) => i.id), ...(f?.items ?? []).map((i) => i.id).filter((id) => !g.items.some((i) => i.id === id))];
      return {
        key: g.key,
        label: g.label,
        today: g.shown,
        future: later ? (f?.shown ?? 0) : null,
        items: ids.map((id) => {
          const a = g.items.find((i) => i.id === id);
          const b = f?.items.find((i) => i.id === id);
          return { id, name: (a ?? b)!.name, today: a?.shown ?? 0, future: later ? (b?.shown ?? 0) : null };
        }),
      };
    })
    .filter((r) => r.items.length > 0 || r.today !== 0 || (r.future ?? 0) !== 0)
    .map((r) => ({ ...r, items: r.items.filter((i) => i.today !== 0 || (i.future ?? 0) !== 0) }));
}
