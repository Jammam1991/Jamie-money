// Single source of truth for business projection math.
// Both the Business Overview and Business Budget pages import from here.
// Changing the formula in one place updates both pages.
//
// NOTE: Stripe MRR ("Recurring Memberships" auto-projection) is intentionally
// absent. It is fetched client-side on each page via /api/stripe/mrr and
// applied additively on top of the projections below. Callers pass Stripe MRR
// as the projectedMonthlyOverride for the "Recurring Memberships" leaf when
// no user override is present. See ProjectionContext.tsx (overview) and
// BusinessBudgetGrouped.tsx (budget page).

import { INCOME_CATS } from "./business-budget-templates";
import { GYM_FETCH_TIMEOUT_MS } from "./gym-dashboard-auth";

// ─── Input types ────────────────────────────────────────────────────────────

/**
 * A pre-date-filtered journal line in the 3-month history window.
 * Pass full account paths (e.g. "Expenses:Wages") OR plain leaf names —
 * both are handled. The overview page passes pre-aggregated totals with
 * account_path = leafName, debit = accumulatedTotal, credit = 0, which
 * also works because the leaf extraction short-circuits on no colon.
 */
export type HistLine = {
  account_path: string;
  debit: number;
  credit: number;
};

export type BizAccountRecord = {
  path: string;
  classification: string | null;
};

export type ObservedIncomeLine = {
  account_path: string;
};

// ─── buildHistLeafAvg ───────────────────────────────────────────────────────

/**
 * Computes the per-leaf 3-month average, rounded to the nearest $5.
 * This is the authoritative history formula — both pages use the same
 * rounding and divisor.
 *
 * @param lines       Pre-date-filtered lines (exactly the history window).
 * @param histMonths  Number of months covered (almost always 3).
 */
export function buildHistLeafAvg(
  lines: HistLine[],
  histMonths: number,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const l of lines) {
    const raw = l.account_path;
    const leaf = raw.includes(":") ? raw.split(":").pop()!.trim() : raw.trim();
    // Signed net (debit − credit): refunds/reversals SUBTRACT from the
    // history total. Math.abs() here made a $30 refund raise the spending
    // average instead of lowering it. Income-direction leaves net negative
    // and get dropped by the avg > 0 filter below, which is correct — income
    // is never projected from expense history.
    const net = Number(l.debit) - Number(l.credit);
    if (net === 0 || !leaf) continue;
    totals.set(leaf, (totals.get(leaf) ?? 0) + net);
  }
  const result = new Map<string, number>();
  for (const [leaf, total] of totals) {
    const avg = Math.round(total / histMonths / 5) * 5;
    if (avg > 0) result.set(leaf, avg);
  }
  return result;
}

// ─── Variable-income forecast (opt-in, P&L Budget "Forecast" option) ────────
//
// By default income projects only from what is SCHEDULED (Stripe renewals) or
// typed in as an override — "income is too irregular to predict" (see
// projectLeafFuture). Chris, 2026-11-02, asked for a switch that also expects
// the usual variable income: ~$2.5k of PT and ~$5k of new sales a month that the
// default forecast showed as $0. With `?forecast=sales` each variable income row
// projects to its last-3-months average (a manual override still wins), and last
// month's new challengers are expected to convert into memberships.

/** Synthetic income row for challengers expected to convert this month. */
export const CHALLENGE_CONVERSIONS_CAT = "Challenge conversions";

/**
 * Per-leaf 3-month average of INCOME (credit − debit), rounded to $5, positive
 * only. buildHistLeafAvg nets debit − credit and so drops every income leaf;
 * this is its income-side twin, used only by the variable-income forecast.
 */
export function buildHistIncomeAvg(
  lines: Array<HistLine & { classification?: string | null }>,
  histMonths: number,
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const l of lines) {
    if (l.classification !== "income") continue;
    const raw = l.account_path;
    const leaf = raw.includes(":") ? raw.split(":").pop()!.trim() : raw.trim();
    const net = Number(l.credit) - Number(l.debit);
    if (net === 0 || !leaf) continue;
    totals.set(leaf, (totals.get(leaf) ?? 0) + net);
  }
  const result = new Map<string, number>();
  for (const [leaf, total] of totals) {
    const avg = Math.round(total / histMonths / 5) * 5;
    if (avg > 0) result.set(leaf, avg);
  }
  return result;
}

/**
 * Income rows the forecast may project from their average. Not Recurring
 * Memberships (Stripe's renewal schedule already drives it; brand-new members
 * get their own allowance there), not one-offs (sale of an asset), and not the
 * contra-income rows, which only ever reduce income.
 */
export function isAveragedIncomeLeaf(leaf: string): boolean {
  if (leaf === CHALLENGE_CONVERSIONS_CAT) return false;
  if (/recurring/i.test(leaf)) return false;
  return !/^(sale of an asset|chargebacks?|refunds?)$/i.test(leaf.trim());
}

// ─── buildIncomeLeaves ──────────────────────────────────────────────────────

/**
 * Builds the set of account-leaf names classified as income.
 * Merges three sources (most to least reliable):
 *   1. Hardcoded template (INCOME_CATS) — always present
 *   2. QBO chart-of-accounts rows classified as "income"
 *   3. Leaves observed in actual income journal lines this period
 *
 * This is strictly a safe widening vs. the old per-page checks — it only
 * prevents a leaf from accidentally falling through to the expense
 * history-based projection when it actually represents revenue.
 */
export function buildIncomeLeaves(
  bizAccountsData: BizAccountRecord[],
  incomeLines: ObservedIncomeLine[],
): Set<string> {
  const leaves = new Set<string>([...INCOME_CATS]);
  for (const a of bizAccountsData) {
    if ((a.classification ?? "").toLowerCase() === "income") {
      const leaf = a.path.includes(":")
        ? a.path.split(":").pop()!.trim()
        : a.path.trim();
      if (leaf) leaves.add(leaf);
    }
  }
  for (const l of incomeLines) {
    const leaf = l.account_path.split(":").pop();
    if (leaf) leaves.add(leaf);
  }
  return leaves;
}

// ─── storedOverrideForMonths ────────────────────────────────────────────────

/**
 * A typed Projected amount belongs to the month it was typed for.
 *
 * `budgets.projected_monthly` has one value per category and no month, so a
 * number typed for one month used to keep applying forever — Sep 2026: Jamie
 * PT set to $1,000 for September projected $1,000 for October too.
 * `projected_month` ("YYYY-MM", see supabase/budgets_projected_month.sql)
 * records which month it was for; it counts only when that month is inside
 * the viewed range. A row without one (saved before the column existed) keeps
 * the old standing behaviour, so this is safe before and after the migration.
 * Every reader of projected_monthly must go through this.
 */
export function storedOverrideForMonths(
  projectedMonthly: number | null,
  projectedMonth: string | null | undefined,
  fromMonth: string,
  toMonth: string = fromMonth,
): number | null {
  if (projectedMonthly === null) return null;
  if (!projectedMonth) return projectedMonthly;
  return projectedMonth >= fromMonth && projectedMonth <= toMonth ? projectedMonthly : null;
}

// ─── projectLeafFuture ──────────────────────────────────────────────────────

/**
 * Returns the FUTURE remaining amount for a single account leaf this month.
 * projected total = actual + projectLeafFuture(...)
 *
 * Formula:
 *   income leaf  → max(0, override - actual)   [override is the month TOTAL, a
 *                  CEILING — never additive; no override → 0 (posted only); no
 *                  history fallback — income is too irregular to predict]
 *   expense/dist → max(0, override - actual) ?? max(0, histAvg - actual) ?? 0
 *                  (override is the month TOTAL; remaining shrinks as it posts)
 *
 * @param actual                   Amount already posted this month (≥ 0).
 * @param projectedMonthlyOverride budgets.projected_monthly; pass null when
 *                                 unset. Callers should normalize 0 → null
 *                                 before calling (both pages already do this).
 * @param histAvgMonthly           3-month rounded avg from buildHistLeafAvg;
 *                                 null when the leaf has no history.
 * @param isIncome                 True if this leaf is in the income set.
 */
export function projectLeafFuture(
  actual: number,
  projectedMonthlyOverride: number | null,
  histAvgMonthly: number | null,
  isIncome: boolean,
): number {
  if (isIncome) {
    // Income projects ONLY from an explicit monthly override, treated as a
    // CEILING (the expected month total), never additive. A recurring income
    // line (e.g. "Private Training" = Jamie's $3,100/mo) fills up to its target
    // before anything posts, then tracks actual once posting passes the target —
    // instead of double-counting (posted $3,110 + $3,100 override = $6,210). No
    // override → 0, so lumpy income (One-Time / Guest Passes / Class Pass Sales)
    // shows posted only with no forecast.
    return projectedMonthlyOverride !== null
      ? Math.max(0, projectedMonthlyOverride - actual)
      : 0;
  }
  if (projectedMonthlyOverride !== null) {
    // The override is the month TOTAL for this expense, not extra on top of
    // what's posted. So the still-to-come amount shrinks as charges post.
    return Math.max(0, projectedMonthlyOverride - actual);
  }
  if (histAvgMonthly !== null) {
    return Math.max(0, histAvgMonthly - actual);
  }
  return 0;
}

// ─── projectLeafFutureTiered ─────────────────────────────────────────────────

/**
 * The Business *overview* "Projected" card formula (app/business/page.tsx),
 * extracted so the public API (/api/business/budget → lib/business-budget-data)
 * computes the SAME projected expense / distribution numbers the screen shows.
 * This is the single source of truth for that formula — both callers import it
 * so they can never drift (the long-standing cause of the gym-dashboard vs.
 * MoneyApp-screen mismatch).
 *
 * For a single expense / distribution leaf, returns the FUTURE remaining amount
 * this month. projected total = actual + projectLeafFutureTiered(...).
 *
 * Tiers (first match wins) — every tier is a CEILING (the monthly TARGET minus
 * what's already posted), never additive. Additive double-counts a recurring
 * item the moment it posts: e.g. "Jamie Paycheck Distribution" with a $375
 * override that already paid $375 this month would project $375 + $375 = $750
 * instead of the correct $375. So the override is `max(0, target − actual)`,
 * same as the budget tier.
 *   1. projectedMonthlyOverride — the user's explicit monthly target for this
 *      category (Budget page). max(0, override − actual).
 *   2. monthlyBudget — the category's monthly budget. max(0, budget − actual).
 *   3. histAvgMonthly — the 3-month rounded average, BUT only when something has
 *      already posted this month (actual > 0). A category with no budget AND no
 *      posting (e.g. "Taxes paid" once removed from the budget) must NOT project
 *      from a stale history average — that's the "removed category keeps coming
 *      back" bug. Gating on actual > 0 drops it from both the screen and the API.
 *
 * All three inputs are pre-normalized to `> 0 ? value : null` by the caller.
 */
export function projectLeafFutureTiered(
  actual: number,
  projectedMonthlyOverride: number | null,
  monthlyBudget: number | null,
  histAvgMonthly: number | null,
): number {
  if (projectedMonthlyOverride !== null) return Math.max(0, projectedMonthlyOverride - actual);
  if (monthlyBudget !== null) return Math.max(0, monthlyBudget - actual);
  if (histAvgMonthly !== null && actual > 0) return Math.max(0, histAvgMonthly - actual);
  return 0;
}

// ─── projectDistributionFuture ───────────────────────────────────────────────

/**
 * A distribution's target is ONE recurring charge (the Taycan payment, an
 * insurance premium), not a spending rate. So the moment that charge lands, the
 * month is settled — topping it up to the target invents money that will never
 * post. August 2026: the car payment came in at $1,989 against a $2,093.45
 * target and the row still expected another $105.
 *
 * A charge counts as "landed" at SETTLED_RATIO of the target, so a payment that
 * comes in a little light (or a little heavy) closes the month, while a partial
 * month — say $200 posted of a $2,093 target — still expects the rest.
 *
 * @param actual       posted so far this month
 * @param monthlyTarget the set amount (override, else monthly budget); null when
 *                      neither is set, which means posted-only.
 */
export const DISTRIBUTION_SETTLED_RATIO = 0.85;

export function projectDistributionFuture(
  actual: number,
  monthlyTarget: number | null,
): number {
  if (monthlyTarget === null || monthlyTarget <= 0) return 0;
  if (actual > 0 && actual >= monthlyTarget * DISTRIBUTION_SETTLED_RATIO) return 0;
  return Math.max(0, monthlyTarget - actual);
}

// ─── fetchGymPayrollMonthTotal ───────────────────────────────────────────────

/**
 * The gym dashboard's own cash-basis projection for coach payroll — already
 * the sum of BOTH semi-monthly runs PAID in the given calendar month (see
 * gym-dashboard-v2's `periodsPaidInMonth`), including the not-yet-happened
 * remainder of whichever run is still open.
 *
 * This replaced an older approach (`gymPayrollPayMonth` + `upcoming.total`)
 * that only ever looked at the SINGLE next-to-be-paid run and tried to guess
 * whether its payday fell in the viewed month. On a normal month — made of
 * two runs — that dropped roughly half the true cost: Sep 2026 showed a
 * "$1,135/mo" Contract Labor projection (one run) against the gym dashboard's
 * own $2,090 total for the month (both runs), which is what Chris was
 * describing as "not even half of a normal month['s] payroll." Reading
 * `projectedPayroll` directly (it is already both runs, cash basis) instead
 * of reassembling a month total from a single period fixes that at the source
 * rather than patching the guess.
 *
 * Matches strictly on `month` (the dashboard's own YYYY-MM, resolved in
 * America/Los_Angeles) rather than re-deriving a pay-month from a period
 * start, so a month made of zero, one, or two runs is handled by asking the
 * dashboard directly instead of reimplementing its payroll calendar here.
 * The dashboard only ever reports the live current month, so a request for a
 * future month correctly returns null — the caller falls back to its normal
 * budget/history projection, which is more honest for a month with no runs
 * committed yet than reusing a single half-month figure would be.
 *
 * Returns null when the dashboard is unreachable, hasn't returned a usable
 * figure, or the figure is for a different month than requested.
 *
 * @param viewedMonth "YYYY-MM" of the month being projected
 */
export async function fetchGymPayrollMonthTotal(
  viewedMonth: string,
): Promise<number | null> {
  try {
    const gymUrl = process.env.GYM_DASHBOARD_URL || "https://gym-dashboard-v2.vercel.app";
    const gymApiKey = process.env.GYM_DASHBOARD_API_KEY;
    const headers: Record<string, string> = {};
    if (gymApiKey) headers["x-api-key"] = gymApiKey;
    const res = await fetch(`${gymUrl}/api/payroll/projection`, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(GYM_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { month?: string; projectedPayroll?: number };
    if (json.month !== viewedMonth) return null;
    const total = json.projectedPayroll;
    return total != null && total > 0 ? total : null;
  } catch {
    return null;
  }
}
