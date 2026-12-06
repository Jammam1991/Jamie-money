/**
 * Server-side loaders for the Tax Center planner. Split from `tax-actuals.ts`
 * so client components can import the shapes and the annualizing math without
 * pulling the Supabase server client into the bundle.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { isOtherIncomeLine, nonOpExpenseRe } from "@/lib/business-operational";
import { isAccountPnlHidden, sellerLensRevealsHidden } from "@/lib/pnl-lens";
import { isEquityAccountPath, normalizeDistLeaf } from "@/lib/business-distributions";
import { fetchJamieDrawLines } from "@/lib/jamie-draws";
import { isFinanceChargeCategory } from "@/lib/business-cashflow-aggregates";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { createClient } from "@/lib/supabase/server";
import {
  fetchFedTaggedTxIds,
  fetchMistakeScales,
  fetchSellerOnlyTxIds,
  scaleFor,
} from "@/lib/pnl-lens-scales";
import { TAX_CATEGORIES } from "@/lib/tax-categories";
import {
  CA_SDI,
  CHARITY,
  DISABILITY_INCOME_PREFIX,
  emptyActuals,
  FEDERAL_TAX_PAYEE,
  FEDERAL_WITHHOLDING,
  annualizeActuals,
  HSA,
  INTEREST_EXPENSE_CANDIDATES,
  INTEREST_INCOME,
  MEDICARE,
  PRE_TAX_PAYROLL,
  PROPERTY_TAX,
  RENTAL_INCOME,
  SOCIAL_SECURITY,
  STATE_TAX_PAYEE,
  STATE_WITHHOLDING,
  transcriptFederalTax,
  WAGE_CATEGORIES,
  yearFraction,
  type TaxActuals,
} from "./tax-actuals";

type PersonalRow = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
  /** "paycheck" marks the split children the paystub importer posted. */
  created_via: string | null;
};

/**
 * PostgREST types an embedded relation as an array even for a to-one join, so
 * the row is narrowed at the point of use rather than trusted here. `name` and
 * `memo` hand each Schedule C line its transactions for drill-down.
 */
type BizTxRefNamed = {
  id: string;
  date: string;
  exclusion: boolean | null;
  name: string | null;
  memo: string | null;
};
type ScheduleCLineRow = {
  account_path: string;
  classification: string;
  debit: number;
  credit: number;
  business_transactions: BizTxRefNamed | BizTxRefNamed[] | null;
};

/**
 * `hideFed` is the same "FED" lens the Business P&L screens offer: drop every
 * transaction carrying the FED tag. Off by default, so the personal and global
 * Tax Centers keep seeing the whole ledger unless they ask otherwise.
 *
 * `noMistakes` is the "No Mistakes" lens from those same screens: take out the
 * dollars marked as start-up mistakes (see lib/pnl-lens.ts). Also off by
 * default, and honored only by `loadScheduleCFor` — the roll-up is the one
 * figure anybody asks that question of. Display math: the books keep the full
 * amounts so they still tie to the bank statement.
 *
 * `operational` drops depreciation and the "Taxes paid" tree from expenses —
 * the same non-operating expense lines the Business P&L Budget's
 * All/Operational toggle drops (see `nonOpExpenseRe` in
 * lib/business-operational.ts). Grant/forgiveness income needs no flag for
 * this: it's always split into `otherIncome` rather than `income` (see
 * `isOtherIncomeLine`), so a caller reading `income` already gets
 * real-revenue-only regardless of this flag — `operational` only decides
 * whether the two non-op expense lines above still count. This does not
 * pull in the full Budget waterfall (business fees, owner distributions,
 * loan cash flow), which this roll-up has no concept of. Off by default —
 * honored only by `loadScheduleCFor`, same as `noMistakes`.
 *
 * `slim` is the "Slim" lens from those same screens: drop every transaction
 * marked "Remove from P&L" (`pnl_hidden`) outright — the seller's-eye view,
 * where one-off owner spending that a buyer would never inherit stops
 * counting. Independent of `noMistakes`: a transaction can be marked either,
 * both, or neither, and turning both on drops the union. Off by default, and
 * honored only by `loadScheduleCFor`, same as the two above. Display math —
 * the books keep the full amounts so they still tie to the bank statement.
 *
 * `fedDetail` allows the roll-up to REPORT what the FED tag covers, in
 * `cutDetail.fed`. Separate from `hideFed` on purpose, and a permission gate
 * rather than a lens: when a shared-access guest's tick-box hides FED, the
 * whole point is that they can't see those rows — so listing their categories
 * and amounts back to them would undo it. A caller may only set this when the
 * viewer is allowed to see FED in the first place, and then `hideFed` becomes
 * that viewer's own choice about a total they could already have seen.
 *
 * `month` (1-12) narrows the year down to one calendar month. Omit it and the
 * roll-up covers the whole `year`, same as always. Honored only by
 * `loadScheduleCFor` — nothing else in this file is queried by month.
 *
 * `from` ("YYYY-MM-DD") moves the start of whatever range the two above settle
 * on later — never earlier (see `yearOrMonthRange`). It exists for the one case
 * a calendar year can't express: the books cover Montier's pre-acquisition
 * history as well as Chris's, so "2024" and "the gym's first two months" are
 * very different questions and only this can ask the second one.
 */
export type TaxLoadOptions = {
  hideFed?: boolean;
  fedDetail?: boolean;
  noMistakes?: boolean;
  slim?: boolean;
  operational?: boolean;
  month?: number;
  from?: string;
  /**
   * Read as this user with this client, instead of resolving a cookie session.
   *
   * For API-key callers — the tax-center export, which jamie-money reads with
   * a key and no browser session, and which already resolved the user itself.
   * The client passed in is service-role, so RLS is off and every query here
   * has to stay scoped by `user_id` on its own. They all already are.
   */
  as?: { supabase: SupabaseClient; userId: string };
};

/**
 * Who to read as: the caller's own client and user when `opts.as` is set,
 * otherwise whoever the cookie session resolves to. Null means nobody is
 * signed in and there's nothing to read.
 */
async function resolveReader(
  opts: TaxLoadOptions
): Promise<{ supabase: SupabaseClient; userId: string } | null> {
  if (opts.as) return opts.as;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user ? { supabase: supabase as unknown as SupabaseClient, userId: user.id } : null;
}

/**
 * "YYYY-01-01".."YYYY-12-31", or narrowed to one month when `month` (1-12) is
 * given, or narrowed again to start no earlier than `from`.
 *
 * `from` can only ever move the START later — it's how a caller asks for "this
 * year, but only from the day the business began", and letting it widen would
 * turn a display option into a way of reading a year nobody granted. A `from`
 * after the range simply yields an empty window (start > end), which every
 * query below answers with zero rows rather than an error.
 */
export function yearOrMonthRange(
  year: number,
  month?: number,
  from?: string
): { start: string; end: string } {
  const range =
    !month || month < 1 || month > 12
      ? { start: `${year}-01-01`, end: `${year}-12-31` }
      : (() => {
          const mm = String(month).padStart(2, "0");
          const lastDay = String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0");
          return { start: `${year}-${mm}-01`, end: `${year}-${mm}-${lastDay}` };
        })();
  if (from && from > range.start) range.start = from;
  return range;
}

export async function loadTaxActuals(
  year: number,
  today = new Date(),
  opts: TaxLoadOptions = {}
): Promise<TaxActuals> {
  // A year that hasn't started has no books yet. Planning it from an empty
  // ledger priced every future year at $0, so it's built from this year's
  // books so far, scaled to a full year. Estimated payments stay behind: none
  // have been made toward a year that hasn't begun.
  const nowYear = today.getUTCFullYear();
  if (year > nowYear) {
    const current = annualizeActuals(await loadTaxActuals(nowYear, today, opts));
    return {
      ...current,
      year,
      fractionOfYear: 1,
      isPartialYear: false,
      federalEstimatedPaid: 0,
      stateEstimatedPaid: 0,
      estimatedPaymentCandidates: [],
      projectedFromYear: nowYear,
    };
  }

  const resolved = await resolveReader(opts);
  if (!resolved) return emptyActuals(year);
  const { supabase, userId } = resolved;

  const start = `${year}-01-01`;
  const end = `${year}-12-31`;

  // The business side is the Schedule C roll-up itself, so the planner prices
  // exactly the Line 31 the Tax Center, the CPA portal and the report show.
  const [personalRead, rollup] = await Promise.all([
    fetchAllRows<PersonalRow>((from, to) =>
      supabase
        .from("transactions")
        .select("id, date, payee, category, amount, created_via")
        .eq("user_id", userId)
        .gte("date", start)
        .lte("date", end)
        // Split parents are placeholders for their children; counting both would
        // double every paycheck. Excluded rows are transfers, not income.
        .not("is_split_parent", "is", true)
        .not("exclusion", "is", true)
        .order("id")
        .range(from, to)
    ),
    loadScheduleCFor(supabase, userId, year, {
      hideFed: opts.hideFed,
      noMistakes: opts.noMistakes,
      slim: opts.slim,
    }),
  ]);

  const personal = personalRead.data;

  const a = emptyActuals(year);

  // ── Personal ledger ────────────────────────────────────────────────────────
  // The named category or any sub-category under it, ignoring case: a gift
  // filed under "Charity & Donations:Church" or a "Taxes:Federal:Estimated"
  // line used to drop out of the tax figures with no warning. ("Retirement:
  // 401(k) Loan Repayment" is not under "Retirement:401(k)" — no colon.)
  const inSet = (cat: string | null, set: string[]) => {
    if (!cat) return false;
    const c = cat.trim().toLowerCase();
    return set.some((name) => {
      const n = name.toLowerCase();
      return c === n || c.startsWith(`${n}:`);
    });
  };
  const interestByCategory = new Map<string, number>();

  for (const t of personal) {
    const amt = Number(t.amount) || 0;
    const cat = t.category;

    if (inSet(cat, WAGE_CATEGORIES)) {
      a.grossWages += amt;
      if (t.created_via !== "paycheck") {
        a.unpostedPaychecks.count += 1;
        a.unpostedPaychecks.total += amt;
        if (!a.unpostedPaychecks.dates.includes(t.date)) a.unpostedPaychecks.dates.push(t.date);
      }
    }
    // Gated on the paystub importer, because these buckets also hold ordinary
    // spending — a dentist visit sits in "Health & Medical:Dental" too, and it
    // is not a payroll deduction.
    else if (t.created_via === "paycheck" && inSet(cat, PRE_TAX_PAYROLL)) {
      a.preTaxPayrollDeductions += Math.abs(amt);
    } else if (cat === DISABILITY_INCOME_PREFIX || cat?.startsWith(`${DISABILITY_INCOME_PREFIX}:`)) {
      // Only money coming IN. The same tree also carries the payroll deduction
      // for the disability policy itself, which is an outgoing line.
      if (amt > 0) a.disabilityIncome += amt;
    } else if (inSet(cat, FEDERAL_WITHHOLDING)) {
      // A direct payment to the IRS is an estimated payment, not withholding —
      // lumping them together would overstate withholding and wreck the safe
      // harbor math, which only counts withholding as spread across the year.
      // Money IN from the IRS is a refund, not a payment, so it is never
      // counted as paid (it used to be added); a money-in withholding line is
      // a payroll correction and takes withholding down. Paystub tax lines
      // are saved as money out.
      if (FEDERAL_TAX_PAYEE.test(t.payee ?? "")) {
        if (amt < 0) {
          a.federalEstimatedPaid += -amt;
          a.estimatedPaymentCandidates.push({ id: t.id, date: t.date, payee: t.payee ?? "—", amount: -amt });
        }
      } else a.federalWithheld += -amt;
    } else if (inSet(cat, STATE_WITHHOLDING)) {
      if (STATE_TAX_PAYEE.test(t.payee ?? "")) {
        if (amt < 0) {
          a.stateEstimatedPaid += -amt;
          a.estimatedPaymentCandidates.push({ id: t.id, date: t.date, payee: t.payee ?? "—", amount: -amt });
        }
      } else a.stateWithheld += -amt;
    } else if (inSet(cat, SOCIAL_SECURITY)) a.socialSecurityWithheld += Math.abs(amt);
    else if (inSet(cat, MEDICARE)) a.medicareWithheld += Math.abs(amt);
    else if (inSet(cat, CA_SDI)) a.caSdiWithheld += Math.abs(amt);
    else if (inSet(cat, HSA)) a.hsaContribution += Math.abs(amt);
    // Signed: a property-tax refund or a returned donation takes the total
    // down instead of adding to it.
    else if (inSet(cat, PROPERTY_TAX)) a.propertyTaxes += -amt;
    else if (inSet(cat, CHARITY)) a.charitableGifts += -amt;
    else if (inSet(cat, RENTAL_INCOME)) a.rentalIncomeGross += amt;
    else if (inSet(cat, INTEREST_INCOME)) a.interestDividends += amt;
    else if (inSet(cat, INTEREST_EXPENSE_CANDIDATES)) {
      interestByCategory.set(cat!, (interestByCategory.get(cat!) ?? 0) + Math.abs(amt));
    } else if (FEDERAL_TAX_PAYEE.test(t.payee ?? "") && amt < 0) {
      a.federalEstimatedPaid += Math.abs(amt);
      a.estimatedPaymentCandidates.push({ id: t.id, date: t.date, payee: t.payee ?? "—", amount: Math.abs(amt) });
    } else if (STATE_TAX_PAYEE.test(t.payee ?? "") && amt < 0) {
      a.stateEstimatedPaid += Math.abs(amt);
      a.estimatedPaymentCandidates.push({ id: t.id, date: t.date, payee: t.payee ?? "—", amount: Math.abs(amt) });
    }
  }

  // Box 1 of the W-2 is gross pay less whatever came out before tax. The books
  // hold the gross and each deduction as separate split children, so the taxable
  // wage has to be rebuilt here rather than read off a single row.
  a.w2Wages = Math.max(0, a.grossWages - a.preTaxPayrollDeductions);

  a.mortgageInterestCandidates = [...interestByCategory.entries()]
    .map(([category, amount]) => ({ category, amount }))
    .sort((x, y) => y.amount - x.amount);
  a.estimatedPaymentCandidates.sort((x, y) => x.date.localeCompare(y.date));

  a.unpostedPaychecks.dates.sort();

  // ── Schedule C ─────────────────────────────────────────────────────────────
  a.businessIncome = rollup.scheduleC.income;
  a.businessOtherIncome = rollup.otherIncome;
  a.businessCogs = rollup.scheduleC.cogs;
  a.businessExpenses = rollup.scheduleC.expenses;
  a.businessNetProfit = rollup.scheduleC.netProfit;

  // ── Coverage ───────────────────────────────────────────────────────────────
  const dates = [...personal.map((t) => t.date)].sort();
  a.throughDate = dates.length ? dates[dates.length - 1] : null;
  a.fractionOfYear = yearFraction(year, today);
  a.isPartialYear = a.fractionOfYear < 0.999;

  return a;
}

// ─── Prior-year figures for the safe harbor ──────────────────────────────────

export type PriorYearFigures = {
  year: number;
  agi: number;
  federalTax: number;
  stateTax: number;
  /** True when it came from a filed IRS transcript rather than being derived. */
  fromTranscript: boolean;
};

type TranscriptRow = { tax_year: number; data: Record<string, unknown> | null };

/**
 * Prior-year tax, used as the safe-harbor floor. An IRS transcript is the real
 * filed number, so it wins; otherwise the caller falls back to the planner's
 * own estimate for that year.
 */
export async function loadPriorYearFromTranscript(
  year: number,
  opts: TaxLoadOptions = {}
): Promise<PriorYearFigures | null> {
  const resolved = await resolveReader(opts);
  if (!resolved) return null;
  const { supabase, userId } = resolved;

  const { data } = await supabase
    .from("tax_transcripts")
    .select("tax_year, data")
    .eq("user_id", userId)
    .eq("tax_year", year)
    .limit(1);

  const row = (data ?? [])[0] as TranscriptRow | undefined;
  if (!row?.data) return null;

  const num = (k: string): number => {
    const v = row.data?.[k];
    return typeof v === "number" ? v : typeof v === "string" ? Number(v) || 0 : 0;
  };

  const federalTax = transcriptFederalTax(row.data);
  if (!federalTax && !num("agi")) return null;

  return {
    year,
    agi: num("agi"),
    federalTax,
    // Transcripts are federal-only — CA never appears, so the caller supplies
    // the state figure from its own prior-year estimate.
    stateTax: 0,
    fromTranscript: true,
  };
}

// ─── Schedule C roll-up ───────────────────────────────────────────────────────

export type ScheduleCLineTx = {
  id: string;
  date: string;
  name: string | null;
  memo: string | null;
  amount: number;
  /** The specific ledger account this booked to — one level more specific
   *  than the Schedule C line it sits under (e.g. "Sales:Recurring
   *  Memberships" inside "Gross receipts or sales"). On a transaction split
   *  across multiple accounts under the same line, this is whichever one
   *  carried the largest amount — same "dominant line" rule loadMistakes
   *  uses for its own category label. */
  accountPath: string;
};

/** One ledger account's share of a Schedule C line. */
export type ScheduleCLineAccount = {
  /** Full path, e.g. "Sales:Guest Passes". */
  path: string;
  amount: number;
  /** The transactions that touched THIS account under this line, newest
   *  first. A transaction split across two accounts appears under both,
   *  each time carrying only that account's share of it. */
  transactions: ScheduleCLineTx[];
};

export type ScheduleCLine = {
  code: string;
  label: string;
  scheduleCLine: string;
  classification: "income" | "cogs" | "expense";
  amount: number;
  /** One entry per transaction touching this line, newest first — lets a
   *  caller drill a category down to what's actually in it. */
  transactions: ScheduleCLineTx[];
  /** The same money split by ledger account, largest first — sums to
   *  `amount`.
   *
   *  Use THIS to group a category by account, never `transactions[].
   *  accountPath`. That field can only name one account per transaction (the
   *  dominant line), which is silently wrong for any split transaction: a
   *  Stripe payout carries memberships, guest passes, product sales and
   *  chargebacks on one deposit, so grouping by the label put every dollar
   *  of it under whichever line happened to be biggest. jamie-money's
   *  Business Finances read Guest Passes as $105 of a real $1,775.50 and
   *  lost Chargebacks into Recurring Memberships entirely that way. */
  accounts: ScheduleCLineAccount[];
};

/** One named thing inside a cut's difference — a category and what it came to. */
export type CutItem = {
  label: string;
  amount: number;
  count: number;
  /** One entry per transaction behind this item, newest first — same idea as
   *  ScheduleCLine.transactions, so every number on the page can drill down
   *  to what's actually in it. */
  transactions: ScheduleCLineTx[];
};

/**
 * One reason two cuts of the same year disagree, itemized.
 *
 * Always computed, whatever cut was asked for — the CALLER decides which of
 * these it "left out" and which it "counted", because that depends on which
 * bottom line it puts on screen. `operatingProfit` leaves grants and interest
 * out; `netProfit` counts both. Same numbers either way; only the wording
 * changes.
 */
export type CutBucket = { total: number; items: CutItem[] };

export type ScheduleCRollup = {
  year: number;
  lines: ScheduleCLine[];
  income: number;
  /** Grant/forgiveness income (see `isOtherIncomeLine`) — kept OUT of `income`
   *  so it reads real gym revenue, but still counted in `netProfit`. Mirrors
   *  the Business overview screen's ytdOtherIncome/netProfit split. */
  otherIncome: number;
  cogs: number;
  expenses: number;
  /** Loan interest / finance charges (see `isFinanceChargeCategory`) — kept
   *  OUT of `expenses` so it reads real operating cost, but still subtracted
   *  in `netProfit`. Mirrors the Business P&L Budget's "Finance Charges"
   *  group, which the same way carves interest out of Total Expenses. */
  financeCharges: number;
  /** `income - cogs - expenses` — real gym revenue against real running
   *  costs, with grant/forgiveness income AND loan interest left out.
   *  Matches the Business P&L Budget's "Operating Profit" tile exactly. Pass
   *  `operational: true` to also drop depreciation/taxes-paid from
   *  `expenses` here. */
  operatingProfit: number;
  netProfit: number;
  /**
   * The same money as it lands on the tax return. `income` counts grants and
   * rewards (Line 6) with sales, `expenses` counts interest with every other
   * cost, and the two tax limits apply: meals at 50% and lines tagged
   * non_deductible left out. Each total equals the lines listed under it plus
   * its untagged amount, and `netProfit` is Line 31. The book figures above
   * are unchanged, since other screens match them against the P&L.
   */
  scheduleC: {
    income: number;
    cogs: number;
    expenses: number;
    netProfit: number;
    /** The half of meals the return can't deduct. */
    mealsDisallowed: number;
    /** Expense lines tagged non_deductible. */
    nonDeductible: number;
  };
  /** Dollars sitting on accounts with no tax_category yet, by bucket. */
  untagged: { income: number; cogs: number; expense: number };
  /** Accounts still missing a tax_category — what the auto-tagger would fix. */
  untaggedAccountCount: number;
  /** Net profit per calendar month, for the trend strip. Index 0 = January. */
  monthlyNetProfit: number[];
  /** True when FED-tagged transactions were left out of every figure above. */
  fedHidden: boolean;
  /** How many FED-tagged transactions this year's figures dropped. */
  fedDroppedCount: number;
  /** True when mistake dollars were taken out of every figure above. */
  mistakesRemoved: boolean;
  /** True when transactions marked "Remove from P&L" were left out of every
   *  figure above — the Slim lens. */
  slimmed: boolean;
  /**
   * WHY this cut differs from another one, named category by category.
   *
   * A screen that only says "leaves out grant money" makes someone go and ask
   * which grant. These are the four things any two cuts of this roll-up can
   * disagree about, so a caller can print the list instead of the promise.
   *
   * `removedFromPl` reports what the Slim lens drops (or WOULD drop, when it
   * isn't on). The other three are always part of some figure — they're broken
   * out because `income`/`expenses` deliberately exclude them.
   */
  cutDetail: {
    /** Grant & forgiveness income — the `otherIncome` total, by category. */
    grants: CutBucket;
    /** Loan interest & finance charges — the `financeCharges` total. */
    interest: CutBucket;
    /** Depreciation and the "Taxes paid" tree — what `operational` drops. */
    nonOperational: CutBucket;
    /** Categories and transactions marked "Remove from P&L" — what Slim drops. */
    removedFromPl: CutBucket;
    /** What the FED tag covers. Empty unless `fedDetail` says the viewer is
     *  allowed to know — see the note on that option. */
    fed: CutBucket;
  };
  /** True when depreciation and taxes-paid were left out of `expenses` and
   *  `netProfit` above. `income` vs. `otherIncome` is unaffected — that split
   *  is unconditional, see `otherIncome` above. */
  operational: boolean;
  /** Everything drawn from Shareholders' equity:Distributions:Distributions -
   *  Jamie for this period (Taycan, Equinox, Charges, Transfers, Car
   *  Insurance — the whole tree). Never counted in `expenses` or `netProfit`
   *  above — a distribution isn't a P&L expense under any cut — but a caller
   *  that wants "what's left after Jamie's paid" can subtract it themselves. */
  jamieDistributions: number;
  /** Same total as `jamieDistributions`, itemized by bucket (Taycan, Equinox,
   *  Charges, Transfers, Car Insurance, ...) with each bucket's transactions —
   *  so a caller can show what the draw total is actually made of, not just
   *  the one number. `.total` always equals `jamieDistributions`. */
  jamieDistributionsDetail: CutBucket;
};

/**
 * Schedule C by tax-return line, plus a month-by-month profit series.
 *
 * Untagged accounts still count toward the totals — leaving them out would make
 * net profit look better than it is. They're reported separately so the page
 * can offer to tag them.
 */
export async function loadScheduleC(
  year: number,
  opts: TaxLoadOptions = {}
): Promise<ScheduleCRollup> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return emptyScheduleC(year, opts);
  return loadScheduleCFor(supabase, user.id, year, opts);
}

/** An all-zero roll-up. Exported for callers that need the shape without the
 *  query — the CPA portal uses it when the owner has hidden every figure. */
export function emptyScheduleCRollup(year: number, opts: TaxLoadOptions = {}): ScheduleCRollup {
  return emptyScheduleC(year, opts);
}

function emptyScheduleC(year: number, opts: TaxLoadOptions): ScheduleCRollup {
  return {
    year,
    lines: [],
    income: 0,
    otherIncome: 0,
    cogs: 0,
    expenses: 0,
    financeCharges: 0,
    operatingProfit: 0,
    netProfit: 0,
    scheduleC: { income: 0, cogs: 0, expenses: 0, netProfit: 0, mealsDisallowed: 0, nonDeductible: 0 },
    untagged: { income: 0, cogs: 0, expense: 0 },
    untaggedAccountCount: 0,
    monthlyNetProfit: Array(12).fill(0),
    fedHidden: !!opts.hideFed,
    fedDroppedCount: 0,
    mistakesRemoved: !!opts.noMistakes,
    slimmed: !!opts.slim,
    operational: !!opts.operational,
    jamieDistributions: 0,
    jamieDistributionsDetail: emptyBucket(),
    cutDetail: {
      grants: emptyBucket(),
      interest: emptyBucket(),
      nonOperational: emptyBucket(),
      removedFromPl: emptyBucket(),
      fed: emptyBucket(),
    },
  };
}

const emptyBucket = (): CutBucket => ({ total: 0, items: [] });

/**
 * Roll one line into a bucket, keyed by the account's leaf name. `tx` is
 * optional in the type only for callers outside this file that might not
 * have one; every call site below passes it, and the resulting items are
 * what CutRow drills into on the page.
 */
function addToBucket(
  bucket: CutBucket,
  label: string,
  amount: number,
  tx?: { id: string; date: string; name: string | null; memo: string | null },
  accountPath?: string,
) {
  if (amount === 0) return;
  bucket.total += amount;
  const existing = bucket.items.find((i) => i.label === label);
  const item = existing ?? { label, amount: 0, count: 0, transactions: [] };
  item.amount += amount;
  item.count += 1;
  if (tx) {
    const existingTx = item.transactions.find((t) => t.id === tx.id);
    if (existingTx) existingTx.amount += amount;
    else
      item.transactions.push({
        id: tx.id,
        date: tx.date,
        name: tx.name,
        memo: tx.memo,
        amount,
        accountPath: accountPath ?? label,
      });
  }
  if (!existing) bucket.items.push(item);
}

/** "Occupancy:Filtered Water" reads as "Filtered Water" once it's in a list. */
const bucketLabel = (path: string) =>
  path.includes(":") ? path.split(":").pop()!.trim() : path.trim();

/**
 * Everything drawn from Jamie's distribution tree in one date range. A
 * separate query rather than folded into the main `lines` fetch below,
 * because that one filters to `classification in (income, cogs, expense,
 * ...)` — equity lines, which is what a distribution is, never match it.
 *
 * `debit - credit` is the draw direction: a distribution DECREASES equity,
 * and a decrease to equity is a debit.
 *
 * Matches the live Budget page's OWN posted-total loop exactly
 * (`app/business/budget/page.tsx`'s equity branch, ~line 441-455) — an
 * equity-classified line counts as Jamie's draw when it sits under the
 * Distributions - Jamie tree OR its path otherwise matches /jamie|taycan/i,
 * and doesn't match /advance/i. This used to be narrower — only the exact
 * Distributions - Jamie path prefix — which missed Jamie equity lines
 * chart-of-accounts elsewhere (e.g. "Jamie Paycheck Distribution") and made
 * this total read LOW against the Budget page.
 *
 * An earlier version of this function also added a personal-account
 * (Chris's own `transactions` table) car-insurance/force-tagged component,
 * modeled on `lib/business-budget-data.ts`'s `jamiePersonalTxs`. That was
 * wrong for this purpose: `business-budget-data.ts` feeds a DIFFERENT
 * dashboard/projection API, not the Budget page itself — confirmed by
 * reading `app/business/budget/page.tsx` directly, which has zero query
 * against the personal `transactions` table anywhere in its posted-total
 * computation. Adding it here made this total read HIGH against the Budget
 * page instead. Removed.
 */
async function sumJamieDistributions(
  supabase: SupabaseClient,
  userId: string,
  start: string,
  end: string,
  revealSellerOnly: boolean,
): Promise<CutBucket> {
  // The line-level rule lives in lib/jamie-draws.ts so this total, the Budget
  // page and the monthly statement email can't drift apart again.
  const lines = await fetchJamieDrawLines(supabase, userId, start, end, { revealSellerOnly });

  // Grouped into the same 5 named buckets (Taycan, Equinox, Charges,
  // Transfers, Car Insurance, ...) the rest of the app already uses for this
  // tree, via the same `normalizeDistLeaf` — so a caller showing "what this
  // draw total is made of" reads the same category names Chris sees.
  const bucket = emptyBucket();
  for (const l of lines) {
    addToBucket(
      bucket,
      normalizeDistLeaf(bucketLabel(l.accountPath), l.tx.name),
      l.amount,
      l.tx,
      l.accountPath,
    );
  }
  return bucket;
}

/**
 * The same roll-up for an explicit owner, on a client the caller supplies.
 *
 * This is what the CPA portal reads: the accountant is signed in as himself, so
 * the session's user id is HIS, not Chris's. The portal checks the guest list
 * first and then passes the owner it resolved, using a service-role client that
 * can see the owner's rows. Nothing else may call it with an id that didn't come
 * out of that check.
 */
export async function loadScheduleCFor(
  supabase: SupabaseClient,
  userId: string,
  year: number,
  opts: TaxLoadOptions = {}
): Promise<ScheduleCRollup> {
  const user = { id: userId };
  const base = emptyScheduleC(year, opts);
  const { start, end } = yearOrMonthRange(year, opts.month, opts.from);

  // FED is a tag, not a column on the transaction, so it's resolved up front and
  // the matching lines are skipped below (same helper the P&L screens use).
  const droppedFedTx = new Set<string>();

  // "No Mistakes" works per transaction, not per line: a $500 mistake marked on
  // a $2,000 charge leaves 75% of every line standing. "Slim" is whole-
  // transaction — a row marked "Remove from P&L" scales to 0 and drops out
  // below. Both ride the same map, so asking for both drops the union rather
  // than one overwriting the other. FED is already handled above, so it's
  // switched off here rather than resolved twice.
  // "Seller Only" applies to a return by default — a seller-only row is
  // off-books money, so it only belongs here under the buyer's cut, and never
  // while FED is on. Like FED it's resolved on its own (`sellerOnlyTxIds`) rather
  // than through the map, because its rows have to leave BEFORE the cut lists
  // below are filled: a row the totals never counted must not be named as
  // something a lens removed. `revealSellerOnly: true` on the map just stops it
  // resolving the tag a second time.
  const revealSellerOnly = sellerLensRevealsHidden({
    noMistakes: !!opts.noMistakes,
    slim: !!opts.slim,
    noFed: !!opts.hideFed,
  });
  const [
    fedTxIds,
    sellerOnlyTxIds,
    mistakeScales,
    slimTxScales,
    { data: accounts },
    linesRead,
    jamieDistributionsDetail,
  ] = await Promise.all([
    opts.hideFed || opts.fedDetail
      ? fetchFedTaggedTxIds(supabase, user.id)
      : Promise.resolve(null),
    revealSellerOnly ? Promise.resolve(null) : fetchSellerOnlyTxIds(supabase, user.id),
    fetchMistakeScales(
      supabase,
      user.id,
      start,
      end,
      { noMistakes: !!opts.noMistakes, slim: !!opts.slim, noFed: false },
      { revealSellerOnly: true },
    ),
    // The per-transaction half of Slim, on its own. `mistakeScales` above blends
    // it with the mistake marks into one scale, which is right for the MATH and
    // useless for saying WHICH lens dropped a row — so the removed-from-P&L list
    // gets its own single-purpose lookup. Cheap: the query only ever returns
    // rows already flagged `pnl_hidden`.
    fetchMistakeScales(supabase, user.id, start, end, {
      noMistakes: false,
      slim: true,
      noFed: false,
    }),
    supabase
      .from("business_accounts")
      .select("path, tax_category, classification, pnl_hidden")
      .eq("user_id", user.id),
    fetchAllRows<ScheduleCLineRow>((from, to) =>
      supabase
        .from("business_transaction_lines")
        .select("account_path, classification, debit, credit, business_transactions!inner(id, date, exclusion, name, memo)")
        .eq("user_id", user.id)
        .in("classification", ["income", "other_income", "cogs", "expense", "other_expense"])
        .gte("business_transactions.date", start)
        .lte("business_transactions.date", end)
        .order("id")
        .range(from, to)
    ),
    sumJamieDistributions(supabase, user.id, start, end, revealSellerOnly),
  ]);

  const lines = linesRead.data;

  // Categories the owner flagged "Hide from P&L". The Slim lens drops these
  // whole trees on top of the per-transaction `pnl_hidden` marks — two
  // independent halves of the same toggle, and honoring only the transaction
  // half makes Slim look almost identical to Full (in Aug 2026: $20 removed
  // instead of $827). Prefix-matched via isAccountPnlHidden so a child
  // account inherits its parent's flag, same as every other screen.
  const hiddenAccountPaths = (accounts ?? [])
    .filter((a) => (a as { pnl_hidden?: boolean | null }).pnl_hidden === true)
    .map((a) => a.path as string);

  const taxCategoryByPath = new Map<string, string | null>();
  for (const a of accounts ?? []) {
    taxCategoryByPath.set(a.path as string, (a.tax_category as string | null) ?? null);
    if (
      !a.tax_category &&
      ["income", "other_income", "cogs", "expense", "other_expense"].includes(a.classification as string)
    ) {
      base.untaggedAccountCount++;
    }
  }

  const byCode = new Map<string, number>();
  // `dominantAbs` is dropped before this reaches ScheduleCLine.lines — it's
  // only here to pick which line's account_path wins on a split transaction.
  type TxAccum = ScheduleCLineTx & { dominantAbs: number };
  const byCodeTx = new Map<string, Map<string, TxAccum>>();
  // The same money kept per ACCOUNT rather than per transaction, because the
  // two answer different questions and only one of them survives a split.
  // See `ScheduleCLine.accounts`.
  type AccountAccum = { path: string; amount: number; txs: Map<string, ScheduleCLineTx> };
  const byCodeAccount = new Map<string, Map<string, AccountAccum>>();

  for (const l of lines) {
    const tx = Array.isArray(l.business_transactions) ? l.business_transactions[0] : l.business_transactions;
    if (!tx || tx.exclusion === true) continue;
    // First, ahead of the cut lists: hidden from the totals means hidden from
    // the itemized "what this cut leaves out" lists too.
    if (sellerOnlyTxIds?.has(tx.id)) continue;
    const isFedTagged = fedTxIds?.has(tx.id) ?? false;
    if (isFedTagged && opts.hideFed) droppedFedTx.add(tx.id);
    const debit = Number(l.debit) || 0;
    const credit = Number(l.credit) || 0;
    // Grant/forgiveness money: counted like income for direction (credit -
    // debit) and for the monthly/net-profit bottom line, but kept out of
    // `income` so that figure reads real gym revenue — same split the
    // Business overview screen makes (ytdIncome vs. ytdOtherIncome).
    const otherIncome = isOtherIncomeLine({ classification: l.classification, account_path: l.account_path });
    const isIncome = !otherIncome && l.classification === "income";
    const isIncomeLike = isIncome || otherIncome;
    // Loan interest / finance charges — same category-name test the Budget
    // page uses to carve interest out of Total Expenses (fixed/variable),
    // matched against the account's leaf name the same way that page derives it.
    const isFinanceExpense =
      (l.classification === "expense" || l.classification === "other_expense") &&
      isFinanceChargeCategory(
        l.account_path.includes(":") ? l.account_path.split(":").pop()!.trim() : l.account_path.trim(),
      );
    // Owner distributions/contributions booked under Shareholders' equity are
    // never a real P&L expense — not even when an individual line was
    // mis-stamped with classification "expense" during import. Mirrors the
    // Budget page's guard so a mis-tagged draw doesn't inflate expenses here
    // while the Budget page correctly excludes it.
    const isEquity =
      (l.classification === "expense" || l.classification === "cogs" || l.classification === "other_expense") &&
      isEquityAccountPath(l.account_path);
    // Same non-operating expense lines the Budget's Operational toggle drops —
    // depreciation and "Taxes paid" aren't "how the gym is running".
    const isNonOperational =
      l.classification === "other_expense" ||
      (l.classification === "expense" && nonOpExpenseRe.test(l.account_path));
    // Both halves of Slim: a category flagged "Hide from P&L" (inherited by its
    // children) and a transaction marked one-by-one.
    const slimDropped =
      isAccountPnlHidden(l.account_path, hiddenAccountPaths) || scaleFor(slimTxScales, tx.id) === 0;
    const rawAmount = isIncomeLike ? credit - debit : debit - credit;

    // The itemized "what this cut leaves out" lists, filled BEFORE the filters
    // below run — a line about to be dropped still has to be named, and once
    // `continue` fires there's nothing left to name it with. Unscaled on
    // purpose: these describe what a lens removed, not what survived a
    // different lens. Equity draws are skipped for the same reason they're
    // skipped below — they were never a P&L cost to leave out.
    if (!isEquity) {
      if (isNonOperational) {
        addToBucket(base.cutDetail.nonOperational, bucketLabel(l.account_path), rawAmount, tx, l.account_path);
      }
      if (slimDropped) {
        addToBucket(base.cutDetail.removedFromPl, bucketLabel(l.account_path), rawAmount, tx, l.account_path);
      }
      if (isFedTagged && opts.fedDetail) {
        addToBucket(base.cutDetail.fed, bucketLabel(l.account_path), rawAmount, tx, l.account_path);
      }
    }

    if (isFedTagged && opts.hideFed) continue;

    // Income is untouched by `operational`: the income/otherIncome split runs
    // unconditionally, so this only ever decides whether the two non-op
    // expense trees still count.
    if (opts.operational && isNonOperational) continue;
    if (opts.slim && isAccountPnlHidden(l.account_path, hiddenAccountPaths)) continue;

    // 1 when the transaction carries no mistake mark, 0 when the whole thing was
    // one. A fully-mistaken transaction contributes nothing anywhere, so it's
    // dropped here rather than added as a zero. Slim's per-transaction half
    // also lands as a 0 here, via the blended map.
    const scale = scaleFor(mistakeScales, tx.id);
    if (scale === 0) continue;

    if (isEquity) continue;

    const amount = (isIncomeLike ? credit - debit : debit - credit) * scale;

    // Grants and interest are always SOMEBODY's difference — the operating cut
    // leaves both out, every other cut counts them — so they're itemized off
    // the surviving amount rather than the raw one.
    if (otherIncome) addToBucket(base.cutDetail.grants, bucketLabel(l.account_path), amount, tx, l.account_path);
    if (isFinanceExpense)
      addToBucket(base.cutDetail.interest, bucketLabel(l.account_path), amount, tx, l.account_path);

    if (otherIncome) base.otherIncome += amount;
    else if (isIncome) base.income += amount;
    else if (l.classification === "cogs") base.cogs += amount;
    else if (isFinanceExpense) base.financeCharges += amount;
    else base.expenses += amount;

    // Month index from the ISO date string directly — `new Date("2026-03-01")`
    // parses as UTC midnight and can land in the previous month locally.
    const month = Number(tx.date.slice(5, 7)) - 1;
    if (month >= 0 && month < 12) {
      base.monthlyNetProfit[month] += isIncomeLike ? amount : -amount;
    }

    // A grant/forgiveness line is detected by name pattern (isOtherIncomeLine),
    // not by the account's own stored tax_category — so an account tagged
    // "Gross receipts or sales" (the common default for anything booked as
    // plain income) silently pulled its grant dollars into Schedule C Line 1
    // instead of Line 6, inflating Gross receipts by the full grant amount
    // while `base.income` correctly excluded it (08/2026: a $25,000 grant
    // moved Gross receipts $25,000 above what jamie-money's Total Revenue —
    // built from `base.income` — could ever add up to). Force it onto "Other
    // income" regardless of what the account is tagged, so the two can't
    // diverge — this is the exact bucket the "otherIncome" split already
    // means, and it holds even when the underlying account is later retagged.
    const code = otherIncome ? "other_income" : (taxCategoryByPath.get(l.account_path) ?? null);
    if (!code) {
      if (isIncomeLike) base.untagged.income += amount;
      else if (l.classification === "cogs") base.untagged.cogs += amount;
      else base.untagged.expense += amount;
      continue;
    }
    // Line 24b is the deductible half of meals, so the line (and every drill-
    // down under it) carries half; the rest is held back from the return.
    const lineAmount = code === "meals" && !isIncomeLike ? amount / 2 : amount;
    if (!isIncomeLike) {
      if (code === "meals") base.scheduleC.mealsDisallowed += amount - lineAmount;
      else if (code === "non_deductible") base.scheduleC.nonDeductible += amount;
    }
    byCode.set(code, (byCode.get(code) ?? 0) + lineAmount);

    // Per-transaction, not per-line: two lines on the same transaction under
    // the same code (rare, but possible on a split charge) fold into one
    // entry rather than listing the transaction twice. `accountPath` follows
    // whichever line is biggest so far, same "dominant line" rule loadMistakes
    // uses.
    const codeTxs = byCodeTx.get(code) ?? new Map<string, TxAccum>();
    const existing = codeTxs.get(tx.id);
    const absAmt = Math.abs(lineAmount);
    if (existing) {
      existing.amount += lineAmount;
      if (absAmt > existing.dominantAbs) {
        existing.accountPath = l.account_path;
        existing.dominantAbs = absAmt;
      }
    } else {
      codeTxs.set(tx.id, {
        id: tx.id,
        date: tx.date,
        name: tx.name,
        memo: tx.memo,
        amount: lineAmount,
        accountPath: l.account_path,
        dominantAbs: absAmt,
      });
    }
    byCodeTx.set(code, codeTxs);

    // Per account, keyed by the line's own path rather than the transaction's
    // dominant one — so a split payout contributes its guest-pass share to
    // Guest Passes and its chargeback to Chargebacks, instead of both landing
    // wherever the largest line pointed.
    const codeAccounts = byCodeAccount.get(code) ?? new Map<string, AccountAccum>();
    const acct = codeAccounts.get(l.account_path) ?? {
      path: l.account_path,
      amount: 0,
      txs: new Map<string, ScheduleCLineTx>(),
    };
    acct.amount += lineAmount;
    // Still per-transaction WITHIN an account: two lines booked to the same
    // account on one transaction are one row, same as above.
    const acctTx = acct.txs.get(tx.id);
    if (acctTx) {
      acctTx.amount += lineAmount;
    } else {
      acct.txs.set(tx.id, {
        id: tx.id,
        date: tx.date,
        name: tx.name,
        memo: tx.memo,
        amount: lineAmount,
        accountPath: l.account_path,
      });
    }
    codeAccounts.set(l.account_path, acct);
    byCodeAccount.set(code, codeAccounts);
  }

  jamieDistributionsDetail.items.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  for (const bucket of Object.values(base.cutDetail)) {
    bucket.items.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  }

  base.operatingProfit = base.income - base.cogs - base.expenses;
  base.netProfit = base.income + base.otherIncome - base.cogs - base.expenses - base.financeCharges;
  const sc = base.scheduleC;
  sc.income = base.income + base.otherIncome;
  sc.cogs = base.cogs;
  sc.expenses = base.expenses + base.financeCharges - sc.mealsDisallowed - sc.nonDeductible;
  sc.netProfit = sc.income - sc.cogs - sc.expenses;
  base.fedDroppedCount = droppedFedTx.size;
  base.jamieDistributions = jamieDistributionsDetail.total;
  base.jamieDistributionsDetail = jamieDistributionsDetail;
  base.lines = TAX_CATEGORIES.filter((c) => (byCode.get(c.code) ?? 0) !== 0).map((c) => ({
    code: c.code,
    label: c.label,
    scheduleCLine: c.scheduleCLine,
    classification: c.classification,
    amount: byCode.get(c.code) ?? 0,
    transactions: [...(byCodeTx.get(c.code)?.values() ?? [])]
      .map(({ dominantAbs: _dominantAbs, ...t }) => t)
      .sort((a, b) => b.date.localeCompare(a.date)),
    accounts: [...(byCodeAccount.get(c.code)?.values() ?? [])]
      .map((a) => ({
        path: a.path,
        amount: a.amount,
        transactions: [...a.txs.values()].sort((x, y) => y.date.localeCompare(x.date)),
      }))
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
  }));

  return base;
}
