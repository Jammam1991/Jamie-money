/**
 * Shapes and pure helpers for the figures the books already know about a tax
 * year, so the planner starts from real numbers instead of a blank form.
 *
 * Everything here is a STARTING POINT. The planner stores per-field overrides,
 * so anything Chris edits by hand sticks while every untouched line keeps
 * re-reading from the ledger as new transactions land.
 *
 * Kept free of server imports so client components can share the types and the
 * annualizing math. The Supabase queries live in `tax-actuals-server.ts`.
 */

import { emptyInputs, type TaxPlanInputs } from "./tax-engine";

/**
 * Personal categories the paystub importer writes. Exact matches, not prefixes.
 *
 * TWO names on purpose. The category tree the rest of the app uses is
 * "Personal Income:*" (Paycheck, Interest Earned, Tax Refund, Disability), and
 * that is what the 2025 and 2026 paycheck rows carry. The bare "Income:Paycheck"
 * is what the importer wrote originally and it is still on every 2024 row, so
 * dropping it here would blank out a whole filed year. Both stay until the
 * older rows are re-stamped.
 */
export const WAGE_CATEGORIES = ["Personal Income:Paycheck", "Income:Paycheck"];

/**
 * Payroll deductions taken BEFORE tax, so they never appear in W-2 box 1.
 * Gross pay is what lands on the books, so these come back off it to get the
 * taxable wage figure the planner actually needs.
 *
 * Deliberately NOT here:
 *   - HSA. It is pre-tax too, but the planner already subtracts it as an
 *     above-the-line adjustment (and California adds it straight back), so
 *     taking it off wages as well would deduct it twice.
 *   - "Retirement:401(k) Loan Repayment". Paying yourself back is after-tax
 *     money; it does not shrink the wage.
 *   - Life, AD&D and the legal plan, which come out after tax.
 */
export const PRE_TAX_PAYROLL = [
  "Retirement:401(k)",
  "Health & Medical:Medical Premium",
  "Health & Medical:Dental",
  "Health & Medical:Vision",
];

/**
 * Disability and paid-leave money — Lincoln Financial and California EDD.
 *
 * Reported, never auto-filled. Whether a disability payment is taxable turns on
 * who paid the premium and with what kind of dollars, which is not a question
 * the ledger can answer, so this surfaces on the CPA checklist as "here is the
 * number, go get the statement" instead of quietly becoming taxable income.
 */
export const DISABILITY_INCOME_PREFIX = "Disability Income";
export const FEDERAL_WITHHOLDING = ["Taxes:Federal", "Taxes:Federal Tax"];
export const STATE_WITHHOLDING = ["Taxes:CA State", "Taxes:State Tax"];
export const SOCIAL_SECURITY = ["Taxes:Social Security"];
export const MEDICARE = ["Taxes:Medicare"];
export const CA_SDI = ["Taxes:CA SDI"];
export const HSA = ["Health & Medical:HSA Contribution"];
export const PROPERTY_TAX = ["Home Office:Property Taxes (home)"];
export const CHARITY = ["Charity & Donations"];
export const RENTAL_INCOME = ["Rental Income"];
export const INTEREST_INCOME = ["Personal Income:Interest Earned"];
/**
 * Interest lines that MIGHT be deductible mortgage interest. These buckets also
 * hold card and personal-loan interest, which isn't deductible, so they're
 * surfaced as suggestions to confirm rather than auto-filled into the return.
 */
export const INTEREST_EXPENSE_CANDIDATES = [
  "Debt & Interest:Interest Expense",
  "Debt & Interest:Loan Interest",
];

/** Payees that look like a direct tax payment rather than payroll withholding. */
export const FEDERAL_TAX_PAYEE = /\birs\b|usataxpymt|united states treasury|eftps/i;
export const STATE_TAX_PAYEE = /franchise tax|\bftb\b|ca\.?\s*state tax/i;

export type CategoryTotal = { category: string; amount: number };
export type PaymentCandidate = { id: string; date: string; payee: string; amount: number };

export type TaxActuals = {
  year: number;
  /** Latest transaction date on the books for this year — how far the data goes. */
  throughDate: string | null;
  /** 0–1. A closed year is 1; a year in progress is the share elapsed. */
  fractionOfYear: number;
  isPartialYear: boolean;

  // Payroll (from posted paystub splits)
  /** Gross pay, straight off the stub. */
  grossWages: number;
  /** 401(k) and pre-tax insurance premiums, which never reach W-2 box 1. */
  preTaxPayrollDeductions: number;
  /** Gross less those deductions — what box 1 of the W-2 would say. */
  w2Wages: number;
  federalWithheld: number;
  stateWithheld: number;
  socialSecurityWithheld: number;
  medicareWithheld: number;
  caSdiWithheld: number;

  // Schedule C
  businessIncome: number;
  /** The grant/forgiveness and card-reward part of `businessIncome`. One-off
   *  money, so a year in progress is never scaled up by it. */
  businessOtherIncome: number;
  businessCogs: number;
  businessExpenses: number;
  businessNetProfit: number;
  /** Paycheck deposits with no posted stub. They count at take-home pay
   *  rather than gross, and carry no withholding, until the stub is posted. */
  unpostedPaychecks: { count: number; total: number; dates: string[] };
  /** Set when `year` hasn't started: the figures are this year's so far,
   *  scaled to a full year. */
  projectedFromYear?: number;

  // Other income
  rentalIncomeGross: number;
  interestDividends: number;
  /** Disability and leave payments. Flagged for the CPA, not treated as taxable. */
  disabilityIncome: number;

  // Deduction candidates
  hsaContribution: number;
  propertyTaxes: number;
  charitableGifts: number;
  mortgageInterestCandidates: CategoryTotal[];

  // Direct tax payments made outside payroll
  federalEstimatedPaid: number;
  stateEstimatedPaid: number;
  estimatedPaymentCandidates: PaymentCandidate[];
};

export const emptyActuals = (year: number): TaxActuals => ({
  year,
  throughDate: null,
  fractionOfYear: 1,
  isPartialYear: false,
  grossWages: 0,
  preTaxPayrollDeductions: 0,
  w2Wages: 0,
  federalWithheld: 0,
  stateWithheld: 0,
  socialSecurityWithheld: 0,
  medicareWithheld: 0,
  caSdiWithheld: 0,
  businessIncome: 0,
  businessOtherIncome: 0,
  businessCogs: 0,
  businessExpenses: 0,
  businessNetProfit: 0,
  unpostedPaychecks: { count: 0, total: 0, dates: [] },
  rentalIncomeGross: 0,
  interestDividends: 0,
  disabilityIncome: 0,
  hsaContribution: 0,
  propertyTaxes: 0,
  charitableGifts: 0,
  mortgageInterestCandidates: [],
  federalEstimatedPaid: 0,
  stateEstimatedPaid: 0,
  estimatedPaymentCandidates: [],
});

/** How much of `year` has elapsed as of `today`. Past years are complete. */
export function yearFraction(year: number, today = new Date()): number {
  const nowYear = today.getUTCFullYear();
  if (year < nowYear) return 1;
  if (year > nowYear) return 0;
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1);
  return Math.min(1, Math.max(0, (today.getTime() - start) / (end - start)));
}

/**
 * Which tax year the Tax Center should open to by default, with no `?year=`
 * in the URL. Most of the year that's still the PRIOR calendar year's return
 * — due (with extension) October 15th. After that date, or the moment a
 * year's Filed record exists (`filedYears`), attention shifts to the next
 * year. The while loop only matters if a return somehow got filed early.
 */
export function defaultCpaYear(today: Date, filedYears: Set<number> = new Set()): number {
  const calendarYear = today.getUTCFullYear();
  const extendedDeadline = Date.UTC(calendarYear, 9, 15, 23, 59, 59); // Oct 15, end of day
  let year = today.getTime() > extendedDeadline ? calendarYear : calendarYear - 1;
  while (filedYears.has(year)) year++;
  return year;
}

/**
 * Scale a part-year total up to a full year. Guarded against a tiny fraction
 * early in January turning $200 of wages into a seven-figure projection.
 */
export function annualize(value: number, fraction: number): number {
  if (fraction <= 0.02) return value;
  if (fraction >= 0.999) return value;
  return value / fraction;
}

/**
 * Total federal tax off a stored IRS transcript. The reader files "Tax per
 * return" under `incomeTax`, and that line already includes self-employment
 * tax, so SE is only added when the figure came from an income-tax-only line.
 */
export function transcriptFederalTax(data: Record<string, unknown>): number {
  const num = (k: string): number => {
    const v = data[k];
    return typeof v === "number" ? v : typeof v === "string" ? Number(v) || 0 : 0;
  };
  if (num("totalTax")) return num("totalTax");
  const raw = Array.isArray(data.rawLines)
    ? data.rawLines.join("\n")
    : typeof data.rawLines === "string"
      ? data.rawLines
      : "";
  return /tax\s+per\s+return/i.test(raw)
    ? num("incomeTax")
    : num("incomeTax") + num("selfEmploymentTax");
}

/** Every actuals figure grossed up to a full year, for a year still in progress. */
export function annualizeActuals(a: TaxActuals): TaxActuals {
  if (!a.isPartialYear) return a;
  const f = a.fractionOfYear;
  const s = (v: number) => annualize(v, f);
  return {
    ...a,
    grossWages: s(a.grossWages),
    preTaxPayrollDeductions: s(a.preTaxPayrollDeductions),
    w2Wages: s(a.w2Wages),
    federalWithheld: s(a.federalWithheld),
    stateWithheld: s(a.stateWithheld),
    socialSecurityWithheld: s(a.socialSecurityWithheld),
    medicareWithheld: s(a.medicareWithheld),
    caSdiWithheld: s(a.caSdiWithheld),
    // A $25,000 grant booked in July is not $25,000 every seven months.
    businessIncome: s(a.businessIncome - a.businessOtherIncome) + a.businessOtherIncome,
    businessCogs: s(a.businessCogs),
    businessExpenses: s(a.businessExpenses),
    businessNetProfit: s(a.businessNetProfit - a.businessOtherIncome) + a.businessOtherIncome,
    rentalIncomeGross: s(a.rentalIncomeGross),
    interestDividends: s(a.interestDividends),
    disabilityIncome: s(a.disabilityIncome),
    hsaContribution: s(a.hsaContribution),
    propertyTaxes: s(a.propertyTaxes),
    charitableGifts: s(a.charitableGifts),
    mortgageInterestCandidates: a.mortgageInterestCandidates.map((c) => ({ ...c, amount: s(c.amount) })),
    // Estimated payments are lumpy and deliberate — annualizing them would
    // invent quarterly payments that were never made.
  };
}


/** Fields the planner can auto-fill from the books; anything else starts blank. */
export const AUTO_FILLED_FIELDS = [
  "w2Wages",
  "businessNetProfit",
  "rentalNetIncome",
  "interestDividends",
  "hsaContribution",
  "propertyTaxes",
  "charitableGifts",
  "federalWithheld",
  "stateWithheld",
  "federalEstimatedPaid",
  "stateEstimatedPaid",
] as const;

export type AutoField = (typeof AUTO_FILLED_FIELDS)[number];

/**
 * Turn a year's actuals into planner inputs.
 *
 * Rental comes in GROSS here — netting it against Schedule E expenses needs
 * judgment the ledger can't make, so the planner exposes it as an editable line
 * and says so rather than quietly passing gross rent off as taxable profit.
 */
export function defaultInputsFromActuals(
  a: TaxActuals,
  base?: Partial<TaxPlanInputs>
): TaxPlanInputs {
  return {
    ...emptyInputs(a.year),
    ...base,
    year: a.year,
    w2Wages: round2(a.w2Wages),
    businessNetProfit: round2(a.businessNetProfit),
    rentalNetIncome: round2(a.rentalIncomeGross),
    interestDividends: round2(a.interestDividends),
    hsaContribution: round2(a.hsaContribution),
    propertyTaxes: round2(a.propertyTaxes),
    charitableGifts: round2(a.charitableGifts),
    federalWithheld: round2(a.federalWithheld),
    stateWithheld: round2(a.stateWithheld),
    federalEstimatedPaid: round2(a.federalEstimatedPaid),
    stateEstimatedPaid: round2(a.stateEstimatedPaid),
  };
}

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}
