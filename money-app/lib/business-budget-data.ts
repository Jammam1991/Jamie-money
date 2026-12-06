// Server-side budget assembly for the public API (/api/business/budget) only —
// the gym dashboard reads this. (The in-app /business/budget page has its own
// computation; this helper does NOT feed it.)
//
// PARITY TARGET: the Business *overview* "Projected" card (app/business/page.tsx)
// — that's the screen Chris compares the gym dashboard against. The projected
// expense / distribution numbers here are produced with the exact same tiered
// formula the overview uses (projectLeafFutureTiered, shared from
// lib/computeBusinessProjections), including the history gate that keeps
// budget-removed categories (e.g. "Taxes paid") out of the projection. Keeping
// both callers on that one shared helper is what stops the two from drifting.
//
// Notes on parity with the page:
//  - `projected` here is BEFORE the client-side Stripe MRR boost. The page
//    fetches Stripe MRR client-side and adds it to "Recurring Memberships"
//    projection. Callers that want parity should call /api/stripe/mrr and
//    apply the same override (see budget endpoint).
//  - Planned-budget figures come from the `business_planned` scope, falling
//    back to `business` scope for unset categories.

import { unstable_noStore as noStore } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { nowPacific } from "@/lib/date-utils";
import { gymFetch, GYM_FETCH_TIMEOUT_MS } from "@/lib/gym-dashboard-auth";
import {
  buildHistLeafAvg,
  fetchGymPayrollMonthTotal,
  buildIncomeLeaves,
  projectDistributionFuture,
  projectLeafFuture,
  projectLeafFutureTiered,
  storedOverrideForMonths,
  CHALLENGE_CONVERSIONS_CAT,
} from "@/lib/computeBusinessProjections";
import {
  coachSubAccountPostedOutsideParent,
  isCoachSubAccountPath,
} from "@/lib/contractor-totals";
import {
  jamieExcludeRegex,
  jamieQboRegex,
  bizCarInsuranceRegex,
  isDistributionBudgetLeaf,
  normalizeDistLeaf,
  isEquityAccountPath,
  isForcedJamieLine,
} from "@/lib/business-distributions";
import {
  INCOME_CATS,
  FIXED_CATS,
  VARIABLE_CATS,
  JAMIE_CATS,
  ALL_TEMPLATE_CATS,
} from "@/lib/business-budget-templates";
import { computeStripeMrr } from "@/lib/stripe-mrr";
import { capStripeInTransit } from "@/lib/stripe-in-transit";
import { loadChargeOverrides, loadDepositMonthOverrides } from "@/lib/stripe-overrides";
import {
  computeCashFlowAggregates,
  isFinanceChargeCategory,
  type CashFlowAgg,
} from "@/lib/business-cashflow-aggregates";
import { fetchMistakeScales, lensIsActive, scaleFor } from "@/lib/pnl-lens-scales";

export type BudgetGroupKey = "income" | "fixed" | "variable" | "finance" | "jamie";

export type BudgetDataRow = {
  category: string;
  budgeted: number;        // planned monthly amount (or actual budget for the period)
  posted: number;          // month-to-date actual
  projected: number;       // end-of-month projection (posted + future estimate)
  plannedTotal: number;    // sum from the `business_planned` budget scope
  // The MoneyApp account_path this category came from (e.g.
  // "Sales:Recurring Memberships"). Used by external consumers to drill into
  // per-line transactions via /api/business/transactions?path=<accountPath>.
  // Absent when the leaf wasn't observed in this month's transactions or
  // accounts table (rare — only template-only leaves with no activity).
  accountPath?: string;
  // Where the future half of `projected` came from, and the monthly figure that
  // tier used. Absent when nothing is projected beyond what's posted. Lets a
  // consumer explain a row that expects money with no transactions behind it
  // ("from your $250/mo budget") instead of showing an empty list.
  projSource?: BudgetProjSource;
  // Current month only: the slice of `projected` that is Stripe money already
  // charged and paid out but not yet booked to the ledger — the deposit-clock
  // ceiling (recurringGross / One-Time / Guest / Products gross) above posted.
  // A consumer that re-dates income onto the CHARGE clock (the gym dashboard's
  // Earned basis) already has these charges in its re-dated posted figure and
  // must subtract this before carrying `projected − posted` forward, or it
  // counts them twice. Absent when there is no such slice.
  stripeInTransit?: number;
  // Optional metadata callers can use for display.
  isChild?: boolean;
  parentCategory?: string;
  hasEntry: boolean;       // an explicit budget row exists for this category
};

export type BudgetProjSource = {
  type: "override" | "budget" | "history";
  monthlyBase: number;
};

export type BudgetDataGroup = {
  key: BudgetGroupKey;
  label: string;
  rows: BudgetDataRow[];
  totals: {
    budgeted: number;
    posted: number;
    projected: number;
    plannedTotal: number;
  };
};

export type BudgetKpiSet = {
  income: number;
  fixed: number;          // operating fixed expenses — interest carved out
  variable: number;       // operating variable expenses — interest carved out
  finance: number;        // interest / finance-charge rows (the "finance" group)
  jamie: number;
  // Operating expenses = fixed + variable. Interest is NOT in here: the screen
  // shows all financing cost separately in the cash-flow waterfall below, so
  // Operating Profit reflects the gym's operating performance before financing.
  totalExpenses: number;
  operatingProfit: number;   // income − totalExpenses ("Gross Profit" on screen)
  businessFees: number;          // the business's own debt cost
  personalBusinessFees: number;  // §1.163-8T business-use share of Chris's loans
  profit: number;                // operatingProfit − businessFees − personalBusinessFees
  netProfit: number;             // profit − jamie
  loanPrincipal: number;         // term-loan paydowns (balance sheet, not P&L)
  loanMoneyIn: number;           // the other side: new borrowings + owner funding in
  netCashFlow: number;           // netProfit − loanPrincipal + loanMoneyIn
};

export type BudgetData = {
  month: string;          // "YYYY-MM"
  monthLabel: string;     // "May 2026"
  groups: BudgetDataGroup[];
  // The cash-flow waterfall cards, with their per-item drill-downs.
  cashFlow: {
    businessFees: CashFlowAgg;
    personalBusinessFees: CashFlowAgg;
    loanPrincipal: CashFlowAgg;
    loanMoneyIn: CashFlowAgg;
  };
  kpis: {
    budgeted: BudgetKpiSet;
    posted: BudgetKpiSet;
    projected: BudgetKpiSet;
    planned: BudgetKpiSet;
  };
};

const GROUP_LABEL: Record<BudgetGroupKey, string> = {
  income: "Income",
  fixed: "Fixed Expenses",
  variable: "Variable Expenses",
  finance: "Finance Charges",
  jamie: "Jamie Distribution",
};

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// Exported variant for the cash flow page: returns the raw periodStart and
// periodLabel so callers can compute the exact pay date (3rd / 17th) instead
// of the budget-oriented payMonth bucket.
export type GymPayrollCoachLine = { description: string; qty: number; rate: number; subtotal: number };
export type GymPayrollCoachGroup = { label: string; total: number; lines: GymPayrollCoachLine[] };
export type GymPayrollCoach = { name: string; total: number; groups?: GymPayrollCoachGroup[] };

export async function fetchGymPayrollProjection(): Promise<{
  total: number;
  periodStart: string;
  periodLabel: string | null;
  coaches: GymPayrollCoach[];
} | null> {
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
    const json = (await res.json()) as {
      upcoming?: {
        total?: number;
        periodStart?: string;
        periodLabel?: string;
        coaches?: GymPayrollCoach[];
      } | null;
    };
    const total = json.upcoming?.total;
    const periodStart = json.upcoming?.periodStart;
    if (total == null || total <= 0 || !periodStart) return null;
    return {
      total,
      periodStart,
      periodLabel: json.upcoming?.periodLabel ?? null,
      coaches: json.upcoming?.coaches ?? [],
    };
  } catch {
    return null;
  }
}

// Gym dashboard's live Facebook ad-spend month-end projection (the FB Spend Log
// card: month-to-date actuals + days-left × the live Meta daily budget). Used as
// the projection override for the "Targeting" category — Chris's Facebook-ads
// bucket — so MoneyApp tracks the live $/day Meta budget instead of a stale,
// hand-typed budgets.projected_monthly. Same cross-app pattern as
// fetchGymPayrollUpcoming above; the endpoint is session-gated for humans, so
// this machine call carries the shared CRON_SECRET bearer (see
// lib/gym-dashboard-auth).
//
// `month` is the Pacific "YYYY-MM" being projected. A projection for any other
// month is ignored: until 2026-11-01 the endpoint used the UTC month, so from
// 5pm Pacific on the last day it described the NEXT month ($0 spent, 30 days
// left) and Targeting gained a whole phantom month of ads ($5,435 vs ~$2,850).
async function fetchFacebookProjectedMonthEnd(month: string): Promise<{ projectedMonthEnd: number; mtdSpend: number | null } | null> {
  try {
    const res = await gymFetch("/api/facebook/projection", "fb-projection");
    if (!res) return null;
    const json = (await res.json()) as {
      month?: string;
      dailyBudget?: number;
      projectedMonthEnd?: number;
      runRateMonthEnd?: number;
      mtdSpend?: number;
    };
    if (json.month && json.month !== month) return null;
    // Use the budget-based projection when there's a live daily budget; fall
    // back to run-rate when everything is on lifetime/zero budgets (mirrors the
    // FB Spend Log card's own headline logic).
    const proj =
      (json.dailyBudget ?? 0) > 0
        ? json.projectedMonthEnd
        : json.runRateMonthEnd;
    if (proj == null || proj <= 0) return null;
    return { projectedMonthEnd: Math.round(proj * 100) / 100, mtdSpend: json.mtdSpend ?? null };
  } catch {
    return null;
  }
}

function formatYearMonth(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(monthMM: string): string {
  const [yStr, mStr] = monthMM.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return monthMM;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}

// "YYYY-MM" → { start: "YYYY-MM-01", end: "YYYY-MM-DD (last day)" }
function monthRange(monthMM: string): { start: string; end: string } {
  const [y, m] = monthMM.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0));
  const lastDay = String(last.getUTCDate()).padStart(2, "0");
  return {
    start: `${monthMM}-01`,
    end: `${monthMM}-${lastDay}`,
  };
}

export async function getBusinessBudgetData(
  supabase: SupabaseClient,
  userId: string,
  monthMM: string,
  opts: { scope?: string; noMistakes?: boolean; slim?: boolean; noFed?: boolean } = {},
): Promise<BudgetData> {
  noStore(); // Always fetch fresh — never serve cached budget data
  const scope = opts.scope ?? "business";
  if (!/^\d{4}-\d{2}$/.test(monthMM)) {
    throw new Error(`monthMM must be YYYY-MM, got ${monthMM}`);
  }
  const range = monthRange(monthMM);
  const monthLabel = formatMonthLabel(monthMM);

  // 3-month history window (relative to today, matches the page).
  const histMonths = 3;
  const now = nowPacific(); // Pacific month, not the server's UTC month
  const bizHistEnd = new Date(now.getFullYear(), now.getMonth(), 1);
  const bizHistStart = new Date(now.getFullYear(), now.getMonth() - histMonths, 1);
  const isoMonthStart = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  const bizHistStartStr = isoMonthStart(bizHistStart);
  const bizHistEndStr = isoMonthStart(bizHistEnd);

  type BudgetRow = {
    category: string;
    monthly_amount: number;
    parent_category: string | null;
    projected_monthly?: number | null;
    projected_month?: string | null;
  };
  type PlannedRow = {
    category: string;
    monthly_amount: number;
    parent_category: string | null;
  };

  // Fetch budgets (with projected_monthly fallback) + planned + posted txs + history + accounts.
  let rawBudgets: BudgetRow[] = [];
  let rawPlanned: PlannedRow[] = [];
  {
    const [withProj, plannedRes] = await Promise.all([
      supabase
        .from("budgets")
        // "*" so projected_month arrives once supabase/budgets_projected_month.sql
        // is applied, without failing this read before it is.
        .select("*")
        .eq("user_id", userId)
        .eq("scope", "business"),
      supabase
        .from("budgets")
        .select("category, monthly_amount, parent_category")
        .eq("user_id", userId)
        .eq("scope", "business_planned"),
    ]);
    if (!withProj.error) {
      rawBudgets = (withProj.data ?? []) as BudgetRow[];
    } else {
      // Older schemas without projected_monthly column.
      const fallback = await supabase
        .from("budgets")
        .select("category, monthly_amount, parent_category")
        .eq("user_id", userId)
        .eq("scope", "business");
      rawBudgets = ((fallback.data ?? []) as Omit<BudgetRow, "projected_monthly">[]).map(
        (r) => ({ ...r, projected_monthly: null }),
      );
    }
    rawPlanned = (plannedRes.data ?? []) as PlannedRow[];
    // The P&L Budget's forecast-only row stores its typed amount as a budgets
    // row; it isn't a ledger category, so it never belongs in this API.
    rawBudgets = rawBudgets.filter((b) => b.category !== CHALLENGE_CONVERSIONS_CAT);
  }

  type BizLine = {
    account_path: string;
    classification: string;
    debit: number;
    credit: number;
  };
  type BizTxRow = {
    id: string;
    date: string;
    name: string | null;
    distribution_override: string | null;
    exclusion: boolean | null;
    business_transaction_lines: BizLine[];
  };
  type HistTxRow = {
    id: string;
    date: string;
    name: string | null;
    distribution_override: string | null;
    exclusion: boolean | null;
    business_transaction_lines: {
      account_path: string;
      classification: string;
      debit: number;
      credit: number;
    }[];
  };
  type AccountRow = { path: string; classification: string | null };
  // Personal-account transactions that count toward Jamie's distribution:
  // car-insurance lines (recently moved off the business books) and anything
  // the user force-tagged with distribution_override. Mirrors the Business
  // overview screen (app/business/page.tsx) so the API agrees with it.
  type JamiePersonalTx = {
    date: string;
    category: string | null;
    amount: number;
    distribution_override: string | null;
  };

  // Live Stripe MRR — used to apply the same "Recurring Memberships" projected
  // override the in-app budget page applies client-side. Without this, the
  // helper returns whatever's stored in budgets.projected_monthly which can
  // be stale (the page deliberately overrides stored values with live MRR).
  // Also fetched for future months: use full current-month MRR as the projection
  // baseline so e.g. July doesn't only show the second-half-of-June billings.
  const isCurrentMonth = monthMM === formatYearMonth(now);
  const isFutureMonth = monthMM > formatYearMonth(now);
  const [bizTxRes, histRes, accountsRes, overridesRes, recurringRes, jamiePersonalRes, mrrResult, gymPayrollMonthTotal, fbProjectedMonthEnd] = await Promise.all([
    // Both paged: PostgREST caps a response at 1,000 rows with no error, and a
    // busy month of payouts + charges + payroll (or three of them) can pass it.
    fetchAllRows<unknown>((from, to) =>
      supabase
        .from("business_transactions")
        .select(
          "id, date, name, distribution_override, exclusion, business_transaction_lines(account_path, classification, debit, credit)",
        )
        .eq("user_id", userId)
        .gte("date", range.start)
        .lte("date", range.end)
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    // `date` and `name` are needed by computeCashFlowAggregates: the payee name
    // is what routes SoFi/Kinecta interest into Personal Business Fees, and the
    // date is what picks the most-recent month as the next-charge estimate.
    fetchAllRows<unknown>((from, to) =>
      supabase
        .from("business_transactions")
        .select("id, date, name, distribution_override, exclusion, business_transaction_lines(account_path, classification, debit, credit)")
        .eq("user_id", userId)
        .gte("date", bizHistStartStr)
        .lt("date", bizHistEndStr)
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    ),
    supabase
      .from("business_accounts")
      .select("path, classification")
      .eq("user_id", userId),
    // User-set category → group overrides (drag-drops on the budget page).
    // See supabase/business_group_overrides.sql.
    supabase
      .from("business_group_overrides")
      .select("category, group_key")
      .eq("user_id", userId)
      .eq("scope", scope),
    // Business recurring rules (`biz|` prefix). The in-app budget page adds
    // these categories to its category universe (allCatKeys) so recurring
    // bills that haven't posted yet this month still get a history-based
    // projection. Without this the API/dashboard dropped those rows entirely
    // (e.g. "Admin"), making the dashboard's Projected P&L run high versus the
    // MoneyApp screen. Mirror app/business/budget/page.tsx exactly.
    supabase
      .from("manual_recurring")
      .select("category")
      .eq("user_id", userId)
      .like("payee_key", "biz|%")
      .not("category", "is", null),
    // Personal-account Jamie distributions — only rows tagged Jamie's. The
    // overview screen folds these into the Jamie distribution (posted AND 3-mo
    // history); the API must too. See app/business/page.tsx (jamiePersonalTxs).
    supabase
      .from("transactions")
      .select("date, category, amount, distribution_override")
      .eq("user_id", userId)
      .eq("exclusion", false)
      .eq("is_split_parent", false)
      .eq("distribution_override", "jamie")
      // Bound by date instead of an all-time newest-first .limit(): PostgREST
      // caps responses at 1000 rows, so the old fetch silently dropped older
      // rows and historical months came back empty. Downstream only reads two
      // windows — the requested month (posted, filters on monthMM) and the
      // past3Set history months [bizHistStartStr, bizHistEndStr) relative to
      // today — so fetch the union of both.
      .gte("date", bizHistStartStr < range.start ? bizHistStartStr : range.start)
      .lte("date", bizHistEndStr > range.end ? bizHistEndStr : range.end)
      .order("date", { ascending: false }),
    (isCurrentMonth || isFutureMonth)
      ? Promise.all([loadChargeOverrides(supabase), loadDepositMonthOverrides(supabase)])
          .then(([cls, dep]) => computeStripeMrr(now, cls, dep))
          .catch(() => null)
      : Promise.resolve(null),
    // Gym payroll month total — only meaningful for current/future months. The
    // budget page applies this as Contract labor's projection ceiling; mirror it.
    (isCurrentMonth || isFutureMonth)
      ? fetchGymPayrollMonthTotal(monthMM)
      : Promise.resolve(null),
    // Facebook ad-spend projection — applied as the "Targeting" projection
    // override (live Meta $/day) instead of the stale stored projected_monthly.
    (isCurrentMonth || isFutureMonth)
      ? fetchFacebookProjectedMonthEnd(formatYearMonth(now))
      : Promise.resolve(null),
  ]);
  // Match the in-app budget page exactly. BusinessBudgetGrouped applies the
  // Stripe override to Recurring Memberships when the GROSS still-coming total
  // is positive, and the projected *value* it adds is also GROSS: the payout
  // auto-split books income at the gross charge amount with Stripe fees as a
  // separate "Merchant account fees" expense line, so projecting NET here
  // while that fee line also projects subtracted the fees twice from the
  // Projected P&L (both here and on the MoneyApp screen — fixed together).
  // Existing-member renewals still to bill this month.
  const recurringPending = mrrResult ? Math.round(mrrResult.recurringPending ?? 0) : 0;
  // Every recurring charge DEPOSITED this month (paid, synced to the bank or
  // not — so it subsumes the in-transit slice). New members' first-ever charges
  // are a SUBSET of this, which is exactly right now that the two ledger leaves
  // are folded into one row below: each member is counted once.
  const recurringGross = mrrResult ? Math.round(mrrResult.recurringGross ?? 0) : 0;
  // Stripe MTD-gross ceilings for the other "lumpy" Stripe-fed income
  // categories — money already charged by Stripe this month but not yet
  // synced/booked to the business ledger. Mirrors BusinessBudgetGrouped.tsx's
  // `applyLumpy`: projected = max(posted, Stripe gross), current month only, so
  // once the payout lands and gets booked the row just tracks actual (no
  // double count). Without this the API undercounts these categories relative
  // to the in-app page, which was the other half of the gym-dashboard mismatch.
  const grossOfDetails = (list?: { amount: number }[]) =>
    list ? Math.round(list.reduce((s, d) => s + d.amount, 0) * 100) / 100 : 0;
  const oneTimePaidGross = grossOfDetails(mrrResult?.oneTimePaidDetails);
  const guestPassPaidGross = grossOfDetails(mrrResult?.guestPassPaidDetails);
  const productsPaidGross = grossOfDetails(mrrResult?.productsPaidDetails);

  // Display lenses (API: ?mistakes=none, ?trim=slim, ?fed=hide). Scaling the
  // ledger lines here — before any of the math below reads them — keeps posted,
  // projected and the 3-month averages consistent, the same way the P&L screen
  // applies it to both the current month and the history it projects from.
  // FED-tagged transactions come back with scale 0, so they drop out entirely.
  const lens = { noMistakes: !!opts.noMistakes, slim: !!opts.slim, noFed: !!opts.noFed };
  // The marks lookup has to span BOTH the requested month and the history
  // window. History is anchored to today, so for any month before it the old
  // [history start, month end] window was empty and "No Mistakes" / Slim
  // silently returned the raw ledger (?month=2026-05&mistakes=none, asked on
  // Oct 2, dropped nothing). The extra marks are harmless — scales are only
  // ever looked up by transaction id.
  const marksStart = range.start < bizHistStartStr ? range.start : bizHistStartStr;
  const marksEnd = range.end > bizHistEndStr ? range.end : bizHistEndStr;
  const mistakeScales = lensIsActive(lens)
    ? await fetchMistakeScales(supabase, userId, marksStart, marksEnd, lens)
    : null;
  const applyMistakeLens = <T extends { id?: string; business_transaction_lines: BizLine[] }>(
    rows: T[],
  ): T[] => {
    if (!mistakeScales) return rows;
    return rows.flatMap((row) => {
      const scale = scaleFor(mistakeScales, row.id);
      if (scale <= 0) return [];
      if (scale === 1) return [row];
      return [
        {
          ...row,
          business_transaction_lines: (row.business_transaction_lines ?? []).map((l) => ({
            ...l,
            debit: Number(l.debit) * scale,
            credit: Number(l.credit) * scale,
          })),
        },
      ];
    });
  };

  const bizTxs = applyMistakeLens((bizTxRes.data ?? []) as BizTxRow[]);
  const histTxs = applyMistakeLens((histRes.data ?? []) as HistTxRow[]);
  const accounts = (accountsRes.data ?? []) as AccountRow[];
  const jamiePersonalTxs = (jamiePersonalRes.data ?? []) as JamiePersonalTx[];
  // 3-month history window as "YYYY-MM" keys (the 3 calendar months before the
  // current one) — matches bizHistStart..bizHistEnd above and the overview
  // screen's past3 set. Used to fold personal-tx history into the 3-mo avg.
  const past3Set = new Set(
    Array.from({ length: histMonths }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 1 - i, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    }),
  );
  // Categories from business recurring rules — folded into the category
  // universe below so flagged-but-unposted recurring bills still project.
  const recurringCats = new Set(
    ((recurringRes.data ?? []) as { category: string | null }[])
      .map((r) => r.category)
      .filter((c): c is string => !!c),
  );
  const groupOverridesMap = new Map<string, BudgetGroupKey>();
  for (const row of ((overridesRes.data ?? []) as { category: string; group_key: string }[])) {
    if (["income", "fixed", "variable", "jamie"].includes(row.group_key)) {
      groupOverridesMap.set(row.category, row.group_key as BudgetGroupKey);
    }
  }

  // ── Budget maps ──────────────────────────────────────────────────────────
  // periodMonths == 1 since this helper is always month-scoped.
  const periodMonths = 1;
  const budgetMap = new Map<string, number>();
  const projectedMonthlyMap = new Map<string, number | null>();
  const parentCatMap = new Map<string, string>(); // child → parent
  for (const b of rawBudgets) {
    budgetMap.set(b.category, Number(b.monthly_amount) * periodMonths);
    // Treat a stored projected_monthly of 0 as "no override" — fall back to
    // the 3-month history average — to match the in-app budget page exactly
    // (app/business/budget/page.tsx: `pm !== null && pm > 0 ? pm : null`).
    // Most $0 values are defaults, not deliberate "zero this out" intent, so
    // forcing zero here dropped real recurring bills (Admin, Taxes, Meals…)
    // from the projection and made the dashboard diverge from the screen.
    const pmRaw = (b.projected_monthly ?? null) !== null ? Number(b.projected_monthly) : null;
    const pm = pmRaw !== null && pmRaw > 0 ? pmRaw : null;
    // Only for the month it was typed for — see storedOverrideForMonths.
    projectedMonthlyMap.set(b.category, storedOverrideForMonths(pm, b.projected_month, monthMM));
    if (b.parent_category) parentCatMap.set(b.category, b.parent_category);
  }
  const childrenOf = new Map<string, string[]>();
  for (const [child, parent] of parentCatMap) {
    const arr = childrenOf.get(parent) ?? [];
    arr.push(child);
    childrenOf.set(parent, arr);
  }

  const plannedBudgetMap = new Map(budgetMap); // start from posted budget
  for (const b of rawPlanned) {
    plannedBudgetMap.set(b.category, Number(b.monthly_amount) * periodMonths);
  }

  // ── Distribution routing (shared by posted + history) ────────────────────
  // Mirror app/business/page.tsx exactly: a line counts toward Jamie's
  // distribution when its account path matches the Jamie/Taycan regex, OR it's
  // a business car-insurance expense line, OR the tx was force-tagged
  // distribution_override='jamie' — and it isn't an advance/excluded line. The
  // distribution leaf normalizes Taycan and force-tagged paychecks to stable
  // keys so history rolls up to the same leaf the budget grouping uses.
  const distInfo = (
    accountPath: string,
    classification: string,
    override: string | null,
    txName?: string | null,
  ): { rawLeaf: string; isDistLine: boolean; distLeaf: string } => {
    const rawLeaf = accountPath.includes(":")
      ? accountPath.split(":").pop()!.trim()
      : accountPath.trim();
    // An owner distribution is an EQUITY draw. Requiring equity (rather than
    // merely "not income") excludes both "Sales:Jamie PT" (income — Jamie's PT
    // REVENUE, which when swept in here was dropped as amt < 0, understating
    // income) AND the liability accounts whose names contain Jamie/Taycan:
    // "Jamie US Bank Business Credit Card- 0860", "Taycan Loan ••••3863",
    // "Jamie Personal Loan". Paying a card down is a balance-sheet transfer,
    // not an owner draw — the draw is recorded when the personal charge posts
    // to the card. Mirrors app/business/page.tsx and the budget page's
    // equity-only branch (app/business/budget/page.tsx).
    const isJamieEq =
      jamieQboRegex.test(accountPath) &&
      (classification === "equity" || isEquityAccountPath(accountPath));
    const isBizCar = classification === "expense" && bizCarInsuranceRegex.test(accountPath);
    const isForced = isForcedJamieLine(override, classification, accountPath);
    const isExcluded = override === "exclude" || jamieExcludeRegex.test(accountPath);
    const isDistLine = !isExcluded && (isJamieEq || isBizCar || isForced);
    const distLeaf = isForced && !isJamieEq ? "Jamie Paycheck Distribution" : normalizeDistLeaf(rawLeaf, txName);
    return { rawLeaf, isDistLine, distLeaf };
  };

  // ── Actuals (posted) ─────────────────────────────────────────────────────
  // Routes each line into income / expense / Jamie-distribution exactly the
  // way the Business overview screen does. Also tracks the source account_path
  // per leaf so external drill-down callers can hit
  // /api/business/transactions?path=<accountPath>.
  const actualMap = new Map<string, number>();
  const leafToPath = new Map<string, string>(); // leaf → first-seen account_path
  for (const tx of bizTxs) {
    if (tx.exclusion === true) continue; // "Moved to Personal" — not a business actual
    for (const line of tx.business_transaction_lines ?? []) {
      const { rawLeaf, isDistLine, distLeaf } = distInfo(
        line.account_path,
        line.classification,
        tx.distribution_override,
        tx.name,
      );
      if (!rawLeaf) continue;
      const debit = Number(line.debit);
      const credit = Number(line.credit);
      let leaf: string;
      let amt: number;
      if (isDistLine) {
        leaf = distLeaf;
        amt = debit - credit;
      } else if (line.classification === "income") {
        leaf = rawLeaf;
        amt = credit - debit;
      } else if (
        (line.classification === "expense" ||
          line.classification === "cogs" ||
          line.classification === "other_expense") &&
        // An owner-equity line mis-stamped "expense" is a draw, not an operating
        // cost — the screen skips it (app/business/budget/page.tsx), so this
        // feed must too or the gym dashboard's expenses read high.
        !isEquityAccountPath(line.account_path)
      ) {
        leaf = rawLeaf;
        amt = debit - credit;
      } else {
        continue; // equity/other lines that aren't distributions are ignored
      }
      // Signed — a refund nets against its category rather than being dropped.
      // Keeps this API in lockstep with the in-app P&L (Budget) screen, which
      // does the same (see app/business/budget/page.tsx).
      if (amt === 0) continue;
      actualMap.set(leaf, (actualMap.get(leaf) ?? 0) + amt);
      if (!leafToPath.has(leaf)) leafToPath.set(leaf, line.account_path);
    }
  }
  // Personal rows tagged Jamie's count toward posted this month exactly like
  // the overview screen. Signed: negative `amount` is money out, a refund nets.
  for (const t of jamiePersonalTxs) {
    const amt = -t.amount;
    if (amt === 0) continue;
    if (t.date.slice(0, 7) !== monthMM) continue;
    const leaf = "Jamie Paycheck Distribution";
    actualMap.set(leaf, (actualMap.get(leaf) ?? 0) + amt);
  }
  // Fall back to the accounts table for any leaf without a path yet (e.g.
  // categories that show only in the template set but have no tx this month).
  for (const a of accounts) {
    if (!a.path) continue;
    const leaf = a.path.includes(":")
      ? a.path.split(":").pop()!.trim()
      : a.path.trim();
    if (leaf && !leafToPath.has(leaf)) leafToPath.set(leaf, a.path);
  }

  // ── History 3-mo avg for projection ──────────────────────────────────────
  // Accumulate per-leaf 3-month totals the way the overview screen does: every
  // line bumps its raw leaf, and distribution lines ALSO bump their normalized
  // distribution leaf (so e.g. Taycan/Car-Insurance history rolls up to the
  // same key the Jamie projection reads). Personal-account car-insurance and
  // force-tagged txs in the window contribute too. buildHistLeafAvg then turns
  // these totals into the rounded 3-mo mean.
  const histLeafTotal = new Map<string, number>();
  const bumpHist = (leaf: string, amount: number) => {
    // Accept negatives so refund lines subtract from the history basis
    // (mirrors the overview screen and buildHistLeafAvg's signed math).
    if (amount !== 0 && leaf) {
      histLeafTotal.set(leaf, (histLeafTotal.get(leaf) ?? 0) + amount);
    }
  };
  for (const tx of histTxs) {
    if (tx.exclusion === true) continue; // excluded personal charges must not inflate history-based projections
    for (const line of tx.business_transaction_lines ?? []) {
      const { rawLeaf, isDistLine, distLeaf } = distInfo(
        line.account_path,
        line.classification,
        tx.distribution_override,
        tx.name,
      );
      if (!rawLeaf) continue;
      // Signed — refunds subtract (see bumpHist / buildHistLeafAvg).
      const net = Number(line.debit) - Number(line.credit);
      if (net === 0) continue;
      bumpHist(rawLeaf, net);
      if (isDistLine && distLeaf !== rawLeaf) bumpHist(distLeaf, net);
    }
  }
  for (const t of jamiePersonalTxs) {
    if (!past3Set.has(t.date.slice(0, 7))) continue;
    bumpHist("Jamie Paycheck Distribution", -t.amount);
  }
  const histBizAvg = buildHistLeafAvg(
    [...histLeafTotal.entries()].map(([leaf, total]) => ({
      account_path: leaf, // plain leaf name — no colon, passes through as-is
      debit: total,
      credit: 0,
    })),
    histMonths,
  );

  // ── Income-leaf set for projection gating ─────────────────────────────────
  const observedIncomeLines = bizTxs
    .flatMap((tx) => tx.business_transaction_lines ?? [])
    .filter((l) => l.classification === "income");
  const incomeLeafSet = buildIncomeLeaves(accounts, observedIncomeLines);

  // ── Merge "New Recurring Memberships" into "Recurring Memberships" ───────
  // One membership bucket on the P&L, exactly like the in-app screen (PR #2458):
  // brand-new members are flagged individually in the drill-down instead of
  // getting their own row. DISPLAY fold only — the two ledger income accounts
  // stay separate in the books. Keeping a separate row here (while the screen
  // folded) was half of the gym-dashboard income mismatch: the two sides
  // projected the same Stripe dollars through different rows and different
  // formulas. Keep in sync with app/business/budget/page.tsx.
  let recurringLeaf = "Recurring Memberships";
  {
    const pick = (re: RegExp, ex: RegExp | null, fallback: string): string => {
      for (const k of [...actualMap.keys(), ...budgetMap.keys()]) {
        if (re.test(k) && (!ex || !ex.test(k))) return k;
      }
      return fallback;
    };
    const recLeaf = pick(/recurring/i, /new.?recurring/i, "Recurring Memberships");
    recurringLeaf = recLeaf;
    const newLeaves = new Set(
      [...actualMap.keys(), ...budgetMap.keys(), ...recurringCats].filter(
        (k) => /new.?recurring/i.test(k) && k !== recLeaf,
      ),
    );
    for (const nr of newLeaves) {
      if (actualMap.has(nr)) {
        actualMap.set(recLeaf, (actualMap.get(recLeaf) ?? 0) + (actualMap.get(nr) ?? 0));
        actualMap.delete(nr);
      }
      if (budgetMap.has(nr)) {
        budgetMap.set(recLeaf, (budgetMap.get(recLeaf) ?? 0) + (budgetMap.get(nr) ?? 0));
        budgetMap.delete(nr);
      }
      if (plannedBudgetMap.has(nr)) {
        plannedBudgetMap.set(recLeaf, (plannedBudgetMap.get(recLeaf) ?? 0) + (plannedBudgetMap.get(nr) ?? 0));
        plannedBudgetMap.delete(nr);
      }
      recurringCats.delete(nr);
      projectedMonthlyMap.delete(nr);
    }
  }

  // ── Build the row set (parent rows only; children fold into parents) ─────
  const childCategories = new Set(parentCatMap.keys());
  const allCatKeys = new Set(
    [
      ...budgetMap.keys(),
      ...actualMap.keys(),
      ...recurringCats,
      ...ALL_TEMPLATE_CATS,
    ].filter((k) => !childCategories.has(k) && !/new.?recurring/i.test(k)),
  );

  // Same dynamic Jamie expansion the page does — surface any equity-derived
  // leaf with activity even if it's not in the static template.
  // Guard: never sweep an income-classified leaf into Distributions just because
  // its name matches /jamie/ (e.g. "Jamie PT" is a Sales sub-account — Jamie's
  // personal-training revenue — not an owner draw).
  const dynamicJamieCats = new Set<string>([
    ...JAMIE_CATS,
    ...[...allCatKeys].filter(
      (k) => isDistributionBudgetLeaf(k) && !JAMIE_CATS.has(k) && !incomeLeafSet.has(k),
    ),
  ]);

  // Coach pay posted to rows that sit ALONGSIDE the `Contract labor` parent
  // rather than folding into it (the per-coach budgets carry no
  // parent_category). The gym payroll total applied below covers the whole
  // coach subtree, so it has to be netted against these — see
  // coachSubAccountPostedOutsideParent.
  const coachPostedOutsideParent = coachSubAccountPostedOutsideParent(
    actualMap,
    (leaf) => leafToPath.get(leaf),
    new Set(childrenOf.get("Contract labor") ?? []),
  );

  // Current month: how much of each Stripe-fed row is still in transit, capped
  // across the rows together so a payment the bank split filed in a different
  // row than Stripe's class can't be counted twice — see lib/stripe-in-transit.
  // Same product row as the screen (BusinessBudgetGrouped's productDollarCat).
  const productDollarCat = allCatKeys.has("Product Income")
    ? "Product Income"
    : allCatKeys.has("Sales of Product Income")
      ? "Sales of Product Income"
      : "Products";
  const postedOf = (cat: string) =>
    (actualMap.get(cat) ?? 0) +
    (childrenOf.get(cat) ?? []).reduce((s, c) => s + (actualMap.get(c) ?? 0), 0);
  const inTransit =
    isCurrentMonth && mrrResult
      ? capStripeInTransit([
          { key: recurringLeaf, posted: postedOf(recurringLeaf), gross: recurringGross },
          { key: "One-Time", posted: postedOf("One-Time"), gross: oneTimePaidGross },
          { key: "Guest Passes", posted: postedOf("Guest Passes"), gross: guestPassPaidGross },
          { key: productDollarCat, posted: postedOf(productDollarCat), gross: productsPaidGross },
        ])
      : null;

  type AssembledRow = BudgetDataRow & { _groupKey: BudgetGroupKey };
  const rows: AssembledRow[] = [...allCatKeys].map((cat) => {
    const children = childrenOf.get(cat) ?? [];

    // Posted: own + sub
    const ownPosted = actualMap.get(cat) ?? 0;
    const subPosted = children.reduce((s, c) => s + (actualMap.get(c) ?? 0), 0);
    const totalPosted = ownPosted + subPosted;

    // Budgeted: sub sums when children exist, else own.
    const subBudgeted = children.reduce((s, c) => s + (budgetMap.get(c) ?? 0), 0);
    const ownBudgeted = budgetMap.get(cat) ?? 0;
    const budgeted = children.length > 0 ? subBudgeted : ownBudgeted;

    // Planned (business_planned scope, falls back to business per-cat).
    const subPlanned = children.reduce((s, c) => s + (plannedBudgetMap.get(c) ?? 0), 0);
    const ownPlanned = plannedBudgetMap.get(cat) ?? 0;
    const plannedTotal = children.length > 0 ? subPlanned : ownPlanned;

    // Projection — match the in-app page's formula AND its Stripe MRR override.
    // Income leaves require an explicit override; expense leaves fall back to
    // the 3-mo history average.
    //
    // The recurring row is driven entirely by live Stripe MRR. A stored
    // projected_monthly for it is always stale (an older double-counting render
    // got saved and then froze the projection high), so never use it as the
    // override — same rule the in-app page applies (`usableStored`).
    //
    // "Targeting" is the same story with the live Facebook feed: its stored
    // value is a hand-typed leftover from before the feed existed. It only ever
    // surfaces when the feed is unreachable — and then it lies loudly (on
    // 07/31/2026 the gym dashboard session-gated its projection endpoint and
    // Targeting silently reverted to a frozen $1,814 against a real ~$62 month).
    // Falling through to the monthly budget / 3-month history is honest; a
    // frozen override is not.
    const storedProjectedMonthly =
      cat === recurringLeaf || cat === "Targeting"
        ? null
        : (projectedMonthlyMap.get(cat) ?? null);
    const isIncomeRow = incomeLeafSet.has(cat);
    // Distributions never project from the 3-month history average. An owner draw
    // is not a recurring "expected" expense — a fuzzy average shows a phantom
    // "still coming" estimate (Chris: "only show posted for distributions").
    // A distribution projects ONLY from a specific set amount (a budget or a
    // stored override, e.g. the Taycan car loan's $2,093.45 budget); with
    // neither, it stays posted-only. Keep in sync with app/business/budget/page.tsx.
    const isDistRow = isDistributionBudgetLeaf(cat);
    const histAvgMonthly = (!isIncomeRow && !isDistRow) ? (histBizAvg.get(cat) ?? null) : null;
    let projected: number;
    let projSource: BudgetProjSource | undefined;
    let stripeInTransit: number | undefined;
    if (!isCurrentMonth && monthMM < formatYearMonth(now)) {
      // Past month: projected = posted (the month is closed, no future to fill in).
      // The in-app budget page zeroes out future amounts for past periods client-side
      // (isPastPeriod check); the API must match to avoid padding closed months up
      // to their budget ceiling.
      projected = totalPosted;
    } else if (cat === recurringLeaf && (isCurrentMonth || isFutureMonth) && mrrResult) {
      // Full expected-monthly recurring — the SAME formula the in-app screen's
      // client component uses (BusinessBudgetGrouped.tsx):
      //   projected = max(posted, recurringGross) + recurringPending
      // recurringGross covers everything Stripe has already deposited this month
      // (synced to the bank or not, so it picks up the in-transit slice);
      // recurringPending is the renewals still to bill. Stored projected_monthly
      // is deliberately ignored — it is a stale full-month total that froze this
      // row high in the past.
      // Current month: posted + this row's capped in-transit share (see
      // `inTransit` above) instead of max(posted, recurringGross), which kept
      // misfiled one-time dollars here while One-Time counted them again.
      const transit = inTransit?.get(recurringLeaf);
      projected =
        transit !== undefined
          ? Math.round((totalPosted + transit + recurringPending) * 100) / 100
          : Math.round((Math.max(totalPosted, recurringGross) + recurringPending) * 100) / 100;
      if (transit) stripeInTransit = transit;
    } else if (cat === "One-Time" && isCurrentMonth && oneTimePaidGross > 0) {
      stripeInTransit = inTransit?.get("One-Time") || undefined;
      projected = Math.round((totalPosted + (stripeInTransit ?? 0)) * 100) / 100;
    } else if (cat === "Guest Passes" && isCurrentMonth && guestPassPaidGross > 0) {
      stripeInTransit = inTransit?.get("Guest Passes") || undefined;
      projected = Math.round((totalPosted + (stripeInTransit ?? 0)) * 100) / 100;
    } else if (cat === productDollarCat && isCurrentMonth && productsPaidGross > 0) {
      stripeInTransit = inTransit?.get(productDollarCat) || undefined;
      projected = Math.round((totalPosted + (stripeInTransit ?? 0)) * 100) / 100;
    } else if (isIncomeRow) {
      // Income: future comes only from an explicit override (no history
      // fallback), matching the overview screen's per-leaf income handling.
      projected = totalPosted + projectLeafFuture(totalPosted, storedProjectedMonthly, null, true);
    } else {
      // Expense / distribution: use the SAME tiered formula the overview
      // "Projected" card uses (app/business/page.tsx) so the API and the screen
      // always agree — override (additive) → monthly budget (ceiling) →
      // 3-month history (only when something has posted). `budgeted` is the
      // children-aware monthly budget computed above; the history gate is what
      // keeps "removed" categories (budget 0/null AND nothing posted, e.g.
      // "Taxes paid") out of the projection instead of resurrecting them from a
      // stale 3-month average.
      const monthlyBudget = budgeted > 0 ? budgeted : null;
      // Contract labor: the budget page (app/business/budget/page.tsx) overrides
      // the projection with the gym dashboard's own live month total — a CEILING
      // of max(posted, gym total), taking precedence over the stored
      // projected_monthly (which goes stale). Mirror it here so the gym
      // dashboard's Contract labor projection matches the budget P&L screen
      // instead of running off the stale stored value (the ~$12 gap). Max, not
      // add: gymPayrollMonthTotal is already the dashboard's full cash-basis
      // total for the month (both semi-monthly runs, done + still-to-happen),
      // so adding it on top of totalPosted would double-count once the actual
      // bank posting catches up. `gymPayrollMonthTotal` is already scoped to
      // the current month by fetchGymPayrollMonthTotal (it returns null for any
      // other month), so no separate month check is needed here.
      const gymCounts = gymPayrollMonthTotal != null;
      const gymCeiling =
        cat === "Contract labor" && gymCounts
          ? Math.max(totalPosted, gymPayrollMonthTotal! - coachPostedOutsideParent)
          : null;
      // The gym total above covers EVERY coach, and only its REMAINDER lands on
      // the parent row (the already-paid part stays on the coach rows it posted
      // to). So while it applies, each coach sub-account projects posted-only —
      // otherwise their 3-month averages stack on top of a total that already
      // includes them (see isCoachSubAccountPath).
      const coachSubCeiling =
        gymCounts && isCoachSubAccountPath(leafToPath.get(cat)) ? totalPosted : null;
      // "Targeting" = Chris's Facebook-ads bucket. Meta bills the card in
      // lump-sum batches, not daily, so `totalPosted` (what's actually hit
      // the bank) routinely lags what Meta's own API says has already been
      // spent this month (`mtdSpend`) — badly right after a paused campaign
      // resumes (seen: $43.78 posted vs. $201.66 already spent per Meta).
      // Ground the base on whichever is higher before adding the
      // forward-looking remainder (days-left × Meta $/day), so real,
      // already-incurred spend that just hasn't posted yet doesn't get
      // dropped from the projection entirely.
      const fbMtdSpend =
        cat === "Targeting" ? fbProjectedMonthEnd?.mtdSpend ?? null : null;
      const fbRemainingSpend =
        cat === "Targeting" && fbProjectedMonthEnd != null && fbMtdSpend != null
          ? Math.max(0, Math.round((fbProjectedMonthEnd.projectedMonthEnd - fbMtdSpend) * 100) / 100)
          : null;
      const fbCeiling =
        fbRemainingSpend != null
          ? Math.round((Math.max(totalPosted, fbMtdSpend!) + fbRemainingSpend) * 100) / 100
          : null;
      const fbFallback =
        cat === "Targeting" && fbProjectedMonthEnd != null ? fbProjectedMonthEnd.projectedMonthEnd : null;
      const effectiveOverride =
        gymCeiling ?? coachSubCeiling ?? fbCeiling ?? fbFallback ?? storedProjectedMonthly;
      // Distributions settle once their charge lands — see
      // projectDistributionFuture. Expenses keep the tiered ceiling.
      const future = isDistRow
        ? projectDistributionFuture(totalPosted, effectiveOverride ?? monthlyBudget)
        : projectLeafFutureTiered(totalPosted, effectiveOverride, monthlyBudget, histAvgMonthly);
      projected = totalPosted + future;
      // Which tier actually produced `future`, and the monthly figure it used.
      // Consumers show this when a row projects money with nothing posted
      // behind it — "$250 expected" with an empty transaction list is
      // unreadable; "from your $250/mo budget" is the answer. Mirrors the
      // overview screen's projSource and projectLeafFutureTiered's tier order.
      projSource =
        effectiveOverride !== null
          ? { type: "override", monthlyBase: effectiveOverride }
          : monthlyBudget !== null
            ? { type: "budget", monthlyBase: monthlyBudget }
            : histAvgMonthly !== null && totalPosted > 0
              ? { type: "history", monthlyBase: histAvgMonthly }
              : undefined;
    }

    const hasEntry =
      budgetMap.has(cat) || children.some((c) => budgetMap.has(c));

    // Bucket the leaf into a group. Match BusinessBudgetGrouped.resolvedGroupKey
    // exactly so the API and the in-app page bucket identically:
    //   1. User override (drag-drop persisted to business_group_overrides)
    //   2. The LEDGER's own classification, when it says income
    //   3. Template-set membership in INCOME / FIXED / VARIABLE / JAMIE
    //   4. Fallback: "variable"
    // (2) sits above (3) so an income-classified account can never land in an
    // expense group on a name match. Its amount is signed credit − debit, so a
    // contra-income row (Chargebacks, Refunds) would sit there as a negative and
    // *shrink* Total Expenses while Gross Income stopped netting it — the same
    // dollars counted twice, worth $8,442.74 of phantom 2025 Operating Profit.
    let groupKey: BudgetGroupKey;
    const override = groupOverridesMap.get(cat);
    if (override) {
      groupKey = override;
    } else if (isIncomeRow) {
      groupKey = "income";
    } else if (INCOME_CATS.has(cat)) {
      groupKey = "income";
    } else if (FIXED_CATS.has(cat)) {
      groupKey = "fixed";
    } else if (VARIABLE_CATS.has(cat)) {
      groupKey = "variable";
    } else if (dynamicJamieCats.has(cat)) {
      groupKey = "jamie";
    } else {
      groupKey = "variable";
    }
    // Interest lives in its OWN group, carved out of Fixed/Variable — exactly
    // what the in-app screen renders (its "Finance Charges" section, and its
    // Total Expenses tile, both exclude interest so Operating Profit measures
    // the gym before any financing cost). Folding interest into totalExpenses
    // here is what made the gym dashboard read $846 higher than the screen for
    // July 2026. The carve-out runs AFTER override resolution, so a row the user
    // dragged into Income or Jamie stays where they put it.
    if ((groupKey === "fixed" || groupKey === "variable") && isFinanceChargeCategory(cat)) {
      groupKey = "finance";
    }

    return {
      category: cat,
      budgeted,
      posted: totalPosted,
      projected,
      plannedTotal,
      accountPath: leafToPath.get(cat),
      projSource,
      ...(stripeInTransit !== undefined ? { stripeInTransit } : {}),
      hasEntry,
      _groupKey: groupKey,
    };
  });

  // Keep any row that has budget, posted activity, an explicit entry, OR a
  // non-zero projected value (historical pace estimate). Rows with only a
  // projected value still contribute to the group totals in MoneyApp's UI
  // ("20 hidden categories") — including them here keeps the API totals
  // consistent with what MoneyApp shows.
  const visibleRows = rows.filter(
    // `posted !== 0`, not `> 0` — now that refunds net, a category can post a
    // net credit for the period and must still show rather than silently drop.
    (r) => r.budgeted > 0 || r.posted !== 0 || r.hasEntry || r.projected > 0,
  );

  // ── Group + sort ─────────────────────────────────────────────────────────
  const groupOrder: BudgetGroupKey[] = ["income", "fixed", "variable", "finance", "jamie"];
  const groups: BudgetDataGroup[] = groupOrder.map((key) => {
    const groupRows = visibleRows
      .filter((r) => r._groupKey === key)
      // Stable-ish: budget desc → posted desc → category asc.
      .sort((a, b) => {
        if (a.budgeted !== b.budgeted) return b.budgeted - a.budgeted;
        if (a.posted !== b.posted) return b.posted - a.posted;
        return a.category.localeCompare(b.category);
      })
      .map<BudgetDataRow>(({ _groupKey, ...row }) => {
        void _groupKey;
        return row;
      });

    const totals = groupRows.reduce(
      (acc, r) => ({
        budgeted: acc.budgeted + r.budgeted,
        posted: acc.posted + r.posted,
        projected: acc.projected + r.projected,
        plannedTotal: acc.plannedTotal + r.plannedTotal,
      }),
      { budgeted: 0, posted: 0, projected: 0, plannedTotal: 0 },
    );

    return { key, label: GROUP_LABEL[key], rows: groupRows, totals };
  });

  // ── KPI rollups (mirror the page's `kpis` array) ─────────────────────────
  const getGroup = (k: BudgetGroupKey) =>
    groups.find((g) => g.key === k)!.totals;
  const inc = getGroup("income");
  const fix = getGroup("fixed");
  const vari = getGroup("variable");
  const finRows = getGroup("finance");
  const jam = getGroup("jamie");

  // The cash-flow waterfall cards, from the SAME helper the screen uses. Note
  // these classify raw interest / liability LINES (by account path and payee
  // name), which is a different lens from the "finance" budget-row group above —
  // the screen carries both numbers too, so they can differ by a few dollars.
  // Deliberately passes ALL period transactions, `exclusion` rows included —
  // the in-app screen's classifier does the same, and parity is the point.
  const cashFlow = computeCashFlowAggregates(bizTxs, histTxs, histMonths);

  const r2 = (n: number) => Math.round(n * 100) / 100;
  const buildKpis = (
    income: number,
    fixed: number,
    variable: number,
    finance: number,
    jamie: number,
    fees: { businessFees: number; personalBusinessFees: number; loanPrincipal: number; loanMoneyIn: number },
  ): BudgetKpiSet => {
    const totalExpenses = r2(fixed + variable);
    const operatingProfit = r2(income - totalExpenses);
    const profit = r2(operatingProfit - fees.businessFees - fees.personalBusinessFees);
    const netProfit = r2(profit - jamie);
    return {
      income: r2(income),
      fixed: r2(fixed),
      variable: r2(variable),
      finance: r2(finance),
      jamie: r2(jamie),
      totalExpenses,
      operatingProfit,
      businessFees: fees.businessFees,
      personalBusinessFees: fees.personalBusinessFees,
      profit,
      netProfit,
      loanPrincipal: fees.loanPrincipal,
      loanMoneyIn: fees.loanMoneyIn,
      netCashFlow: r2(netProfit - fees.loanPrincipal + fees.loanMoneyIn),
    };
  };
  const feesOn = (k: "budgeted" | "actual" | "projected") => ({
    businessFees: cashFlow.businessFees[k],
    personalBusinessFees: cashFlow.personalBusinessFees[k],
    loanPrincipal: cashFlow.loanPrincipal[k],
    loanMoneyIn: cashFlow.loanMoneyIn[k],
  });

  const kpis = {
    budgeted: buildKpis(inc.budgeted, fix.budgeted, vari.budgeted, finRows.budgeted, jam.budgeted, feesOn("budgeted")),
    posted: buildKpis(inc.posted, fix.posted, vari.posted, finRows.posted, jam.posted, feesOn("actual")),
    projected: buildKpis(inc.projected, fix.projected, vari.projected, finRows.projected, jam.projected, feesOn("projected")),
    // Planned mirrors the screen's Planned view, which reads the same
    // (estimate-based) fee cards the Budgeted view does.
    planned: buildKpis(inc.plannedTotal, fix.plannedTotal, vari.plannedTotal, finRows.plannedTotal, jam.plannedTotal, feesOn("budgeted")),
  };

  return { month: monthMM, monthLabel, groups, cashFlow, kpis };
}
