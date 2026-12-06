/**
 * The Tax Center calculator: a set of income/deduction assumptions in, a full
 * federal + California estimate out.
 *
 * Deliberately a PLANNING model, not a filing engine. It covers the pieces that
 * actually move Chris's number — W-2 wages, Schedule C profit and its SE tax,
 * rental income, the standard-vs-itemized choice, QBI, and the credits — and
 * skips AMT, passive-loss limits, multi-state apportionment, and the rest of
 * the long tail. Every screen that renders this says so.
 */

import {
  CA_QUARTER_WEIGHTS,
  DEFAULT_INFLATION_RATE,
  getCaliforniaTable,
  getFederalTable,
  marginalRate,
  quarterlyDueDates,
  taxFromBrackets,
  type Bracket,
  type FilingStatus,
} from "./tax-rates";

export type DeductionMode = "auto" | "standard" | "itemized";

export type TaxPlanInputs = {
  year: number;
  filingStatus: FilingStatus;
  dependentsUnder17: number;
  otherDependents: number;
  /** Used to project bracket tables past the newest published year. */
  inflationRate: number;

  // ── Income ──
  w2Wages: number;
  spouseW2Wages: number;
  /** Schedule C net profit — the piece that carries self-employment tax. */
  businessNetProfit: number;
  /**
   * The spouse's own Schedule C profit, on a joint return.
   *
   * Kept separate from `businessNetProfit` because self-employment tax is
   * figured per person: each spouse gets their own Social Security wage base,
   * consumed by their own W-2 wages. Pooling both spouses' profit into one
   * number would let one spouse's salary eat the other's wage-base room and
   * understate the tax.
   */
  spouseBusinessNetProfit: number;
  /**
   * Self-employment tax base, when it differs from the profit reported here.
   *
   * Community-property states split business INCOME 50/50 on separate returns,
   * but self-employment tax stays entirely with the spouse who actually carried
   * on the business (IRC 1402(a)(5)). So the operator reports half the income
   * and pays SE tax on all of it, and the other spouse reports half and pays
   * none. Null means "use businessNetProfit", which is the normal case.
   */
  seProfitOverride: number | null;
  /** Schedule E rental net income. Not subject to SE tax. */
  rentalNetIncome: number;
  interestDividends: number;
  longTermCapitalGains: number;
  otherIncome: number;

  // ── Above-the-line adjustments ──
  hsaContribution: number;
  traditionalIra: number;
  selfEmployedHealthInsurance: number;
  studentLoanInterest: number;
  otherAdjustments: number;

  // ── Itemized deduction candidates ──
  deductionMode: DeductionMode;
  mortgageInterest: number;
  propertyTaxes: number;
  charitableGifts: number;
  medicalExpenses: number;
  otherItemized: number;

  // ── Temporary OBBBA deductions (2025–2028), allowed alongside the standard ──
  tipIncome: number;
  overtimeIncome: number;
  carLoanInterest: number;
  /** Number of filers age 65+ claiming the senior deduction. */
  seniorCount: number;

  // ── QBI ──
  qbiEligible: boolean;
  /** Rental only qualifies for QBI when it rises to a trade or business. */
  rentalQualifiesForQbi: boolean;

  // ── Payments already made ──
  federalWithheld: number;
  stateWithheld: number;
  federalEstimatedPaid: number;
  stateEstimatedPaid: number;
  otherFederalCredits: number;

  // ── Prior year, for the safe-harbor floor ──
  priorYearFederalTax: number;
  priorYearStateTax: number;
  priorYearAgi: number;
};

export type QuarterPlan = {
  label: string;
  dueDate: string;
  covers: string;
  federal: number;
  state: number;
  total: number;
  /** True once the due date has passed relative to `asOf`. */
  past: boolean;
};

export type TaxPlanResult = {
  year: number;
  /** False when the year's bracket table is an inflation projection. */
  federalTableVerified: boolean;
  stateTableVerified: boolean;

  totalIncome: number;
  adjustments: number;
  agi: number;

  standardDeduction: number;
  itemizedTotal: number;
  itemizedBreakdown: { label: string; amount: number; note?: string }[];
  deductionUsed: number;
  usedItemized: boolean;
  extraDeductions: { label: string; amount: number }[];
  extraDeductionTotal: number;

  qbiDeduction: number;
  taxableIncome: number;

  ordinaryTax: number;
  capitalGainsTax: number;
  selfEmploymentTax: number;
  additionalMedicareTax: number;
  netInvestmentIncomeTax: number;
  federalCredits: number;
  federalTaxBeforeCredits: number;
  totalFederalTax: number;
  federalPayments: number;
  /** Positive = you owe. Negative = refund. */
  federalBalance: number;

  caAgi: number;
  caDeductionUsed: number;
  caUsedItemized: boolean;
  caTaxableIncome: number;
  caTaxBeforeCredits: number;
  caExemptionCredits: number;
  caMentalHealthTax: number;
  totalStateTax: number;
  statePayments: number;
  stateBalance: number;

  combinedTax: number;
  combinedPayments: number;
  /** Positive = you owe. Negative = refund. */
  combinedBalance: number;

  effectiveRate: number;
  federalMarginalRate: number;
  stateMarginalRate: number;
  /** What one more dollar of ordinary wage income costs, all-in. */
  combinedMarginalRate: number;

  safeHarbor: {
    /** 110% when prior-year AGI is over the high-income line, else 100%. */
    federalPercentOfPriorYear: number;
    federalRequired: number;
    stateRequired: number;
    /** Still owed for the year after withholding, spread across quarters. */
    federalRemaining: number;
    stateRemaining: number;
  };
  /** Smallest payments that dodge the underpayment penalty. May still leave a bill in April. */
  quarters: QuarterPlan[];
  /** Payments sized to clear the whole projected balance, so April lands at zero. */
  quartersFullBalance: QuarterPlan[];
};

export function emptyInputs(year: number): TaxPlanInputs {
  return {
    year,
    filingStatus: "mfj",
    dependentsUnder17: 0,
    otherDependents: 0,
    inflationRate: DEFAULT_INFLATION_RATE,
    w2Wages: 0,
    spouseW2Wages: 0,
    businessNetProfit: 0,
    spouseBusinessNetProfit: 0,
    seProfitOverride: null,
    rentalNetIncome: 0,
    interestDividends: 0,
    longTermCapitalGains: 0,
    otherIncome: 0,
    hsaContribution: 0,
    traditionalIra: 0,
    selfEmployedHealthInsurance: 0,
    studentLoanInterest: 0,
    otherAdjustments: 0,
    deductionMode: "auto",
    mortgageInterest: 0,
    propertyTaxes: 0,
    charitableGifts: 0,
    medicalExpenses: 0,
    otherItemized: 0,
    tipIncome: 0,
    overtimeIncome: 0,
    carLoanInterest: 0,
    seniorCount: 0,
    qbiEligible: true,
    rentalQualifiesForQbi: false,
    federalWithheld: 0,
    stateWithheld: 0,
    federalEstimatedPaid: 0,
    stateEstimatedPaid: 0,
    otherFederalCredits: 0,
    priorYearFederalTax: 0,
    priorYearStateTax: 0,
    priorYearAgi: 0,
  };
}

const pos = (n: number) => (Number.isFinite(n) ? Math.max(0, n) : 0);
const val = (n: number) => (Number.isFinite(n) ? n : 0);

/**
 * Long-term gains sit ON TOP of ordinary income, so which preferential rate
 * they hit depends on how much ordinary income is underneath them. Taxing the
 * gains from $0 instead would understate the bill for anyone with a salary.
 */
function stackedCapitalGainsTax(ordinaryTaxable: number, gains: number, brackets: Bracket[]): number {
  if (gains <= 0) return 0;
  let tax = 0;
  let remaining = gains;
  let cursor = Math.max(0, ordinaryTaxable);
  for (let i = 0; i < brackets.length && remaining > 0; i++) {
    const top = i + 1 < brackets.length ? brackets[i + 1].from : Infinity;
    if (cursor >= top) continue;
    const room = top - Math.max(cursor, brackets[i].from);
    const amount = Math.min(remaining, room);
    if (amount > 0) {
      tax += amount * brackets[i].rate;
      remaining -= amount;
      cursor += amount;
    }
  }
  return tax;
}

export function calculateTaxPlan(input: TaxPlanInputs, asOf = new Date()): TaxPlanResult {
  const fed = getFederalTable(input.year, input.inflationRate);
  const ca = getCaliforniaTable(input.year, input.inflationRate);
  const fs = input.filingStatus;

  // ── Self-employment tax ────────────────────────────────────────────────────
  // Only 92.35% of Schedule C profit is subject to SE tax (the employer-half
  // adjustment). The 12.4% Social Security piece shares one wage base with W-2
  // wages, so wages already taxed consume that base first.
  const netProfit = val(input.businessNetProfit);
  const spouseNetProfit = val(input.spouseBusinessNetProfit);
  const wagesTotal = pos(input.w2Wages) + pos(input.spouseW2Wages);

  // Each spouse gets their own wage base, consumed by their own W-2 wages.
  const seFor = (profit: number, ownWages: number) => {
    const earnings = profit > 0 ? profit * 0.9235 : 0;
    const ssRoom = Math.max(0, fed.socialSecurityWageBase - pos(ownWages));
    return { earnings, tax: Math.min(earnings, ssRoom) * 0.124 + earnings * 0.029 };
  };
  const mine = seFor(
    input.seProfitOverride === null || input.seProfitOverride === undefined
      ? netProfit
      : val(input.seProfitOverride),
    input.w2Wages
  );
  const theirs = seFor(spouseNetProfit, input.spouseW2Wages);
  const seEarnings = mine.earnings + theirs.earnings;
  const selfEmploymentTax = mine.tax + theirs.tax;
  const halfSeTax = selfEmploymentTax / 2;

  // ── Income & AGI ───────────────────────────────────────────────────────────
  const ltcg = pos(input.longTermCapitalGains);
  const totalIncome =
    wagesTotal +
    netProfit +
    spouseNetProfit +
    val(input.rentalNetIncome) +
    pos(input.interestDividends) +
    ltcg +
    val(input.otherIncome);

  const adjustments =
    halfSeTax +
    pos(input.hsaContribution) +
    pos(input.traditionalIra) +
    pos(input.selfEmployedHealthInsurance) +
    Math.min(pos(input.studentLoanInterest), 2_500) +
    pos(input.otherAdjustments);

  const agi = totalIncome - adjustments;

  // ── Itemized vs standard ───────────────────────────────────────────────────
  // SALT is capped, and above the phase-down MAGI the cap itself shrinks by 30%
  // of the excess down to a hard floor.
  const stateTaxesPaid = pos(input.stateWithheld) + pos(input.stateEstimatedPaid);
  const saltRaw = stateTaxesPaid + pos(input.propertyTaxes);
  const overPhasedown = Math.max(0, agi - fed.saltPhasedownMagi[fs]);
  const saltCap = Math.max(fed.saltFloor[fs], fed.saltCap[fs] - overPhasedown * 0.3);
  const saltAllowed = Math.min(saltRaw, saltCap);

  // Medical only counts above 7.5% of AGI.
  const medicalFloor = pos(agi) * 0.075;
  const medicalAllowed = Math.max(0, pos(input.medicalExpenses) - medicalFloor);

  const itemizedBreakdown = [
    { label: "Mortgage interest", amount: pos(input.mortgageInterest) },
    {
      label: "State & local taxes (SALT)",
      amount: saltAllowed,
      note: saltRaw > saltAllowed ? `$${Math.round(saltRaw - saltAllowed).toLocaleString()} over the cap` : undefined,
    },
    { label: "Charitable gifts", amount: pos(input.charitableGifts) },
    {
      label: "Medical",
      amount: medicalAllowed,
      note: pos(input.medicalExpenses) > 0 ? `above 7.5% of AGI ($${Math.round(medicalFloor).toLocaleString()})` : undefined,
    },
    { label: "Other itemized", amount: pos(input.otherItemized) },
  ].filter((l) => l.amount > 0 || l.note);

  const itemizedTotal = itemizedBreakdown.reduce((s, l) => s + l.amount, 0);
  const standardDeduction = fed.standardDeduction[fs];
  const usedItemized =
    input.deductionMode === "itemized" ||
    (input.deductionMode === "auto" && itemizedTotal > standardDeduction);
  const deductionUsed = usedItemized ? itemizedTotal : standardDeduction;

  // ── Temporary OBBBA deductions (2025–2028) ─────────────────────────────────
  // These sit below AGI but are allowed even when taking the standard deduction.
  const obbbaWindow = input.year >= 2025 && input.year <= 2028;
  const extraDeductions = obbbaWindow
    ? [
        { label: "Tip income deduction", amount: Math.min(pos(input.tipIncome), fed.tipsDeductionCap) },
        { label: "Overtime deduction", amount: Math.min(pos(input.overtimeIncome), fed.overtimeDeductionCap[fs]) },
        { label: "Car loan interest", amount: Math.min(pos(input.carLoanInterest), fed.carLoanInterestCap) },
        { label: "Senior (65+) deduction", amount: pos(input.seniorCount) * fed.seniorDeduction },
      ].filter((d) => d.amount > 0)
    : [];
  const extraDeductionTotal = extraDeductions.reduce((s, d) => s + d.amount, 0);

  // ── QBI ────────────────────────────────────────────────────────────────────
  // 20% of qualified business income, but never more than 20% of taxable income
  // measured before the QBI deduction and excluding preferential-rate gains.
  const qbiBase = input.qbiEligible
    ? Math.max(0, netProfit + spouseNetProfit - halfSeTax - pos(input.selfEmployedHealthInsurance)) +
      (input.rentalQualifiesForQbi ? pos(input.rentalNetIncome) : 0)
    : 0;
  const taxableBeforeQbi = Math.max(0, agi - deductionUsed - extraDeductionTotal);
  const qbiDeduction = Math.min(qbiBase * 0.2, Math.max(0, taxableBeforeQbi - ltcg) * 0.2);

  const taxableIncome = Math.max(0, taxableBeforeQbi - qbiDeduction);

  // ── Federal tax ────────────────────────────────────────────────────────────
  const ordinaryTaxable = Math.max(0, taxableIncome - ltcg);
  const gainsInTaxable = Math.min(ltcg, taxableIncome);
  const ordinaryTax = taxFromBrackets(ordinaryTaxable, fed.brackets[fs]);
  const capitalGainsTax = stackedCapitalGainsTax(ordinaryTaxable, gainsInTaxable, fed.ltcgBrackets[fs]);

  const additionalMedicareTax =
    Math.max(0, wagesTotal + Math.max(0, seEarnings) - fed.additionalMedicareThreshold[fs]) * 0.009;

  // NIIT: 3.8% on the lesser of net investment income and the MAGI overage.
  const netInvestmentIncome = pos(input.interestDividends) + ltcg + pos(input.rentalNetIncome);
  const netInvestmentIncomeTax =
    Math.min(netInvestmentIncome, Math.max(0, agi - fed.niitThreshold[fs])) * 0.038;

  // Child / dependent credits phase out at $50 per $1,000 of MAGI over the line.
  const rawChildCredit =
    pos(input.dependentsUnder17) * fed.childTaxCredit + pos(input.otherDependents) * fed.otherDependentCredit;
  const ctcOver = Math.max(0, agi - fed.childTaxCreditPhaseout[fs]);
  const ctcReduction = Math.ceil(ctcOver / 1_000) * 50;
  const childCredit = Math.max(0, rawChildCredit - ctcReduction);
  const federalCredits = childCredit + pos(input.otherFederalCredits);

  const federalTaxBeforeCredits =
    ordinaryTax + capitalGainsTax + selfEmploymentTax + additionalMedicareTax + netInvestmentIncomeTax;
  const totalFederalTax = Math.max(0, federalTaxBeforeCredits - federalCredits);
  const federalPayments = pos(input.federalWithheld) + pos(input.federalEstimatedPaid);
  const federalBalance = totalFederalTax - federalPayments;

  // ── California ─────────────────────────────────────────────────────────────
  // CA starts from federal AGI but doesn't follow the HSA deduction, has no QBI
  // deduction, taxes capital gains as ordinary income, and disallows a state
  // income tax deduction inside its own itemized total.
  const caAgi = agi + pos(input.hsaContribution);
  const caItemizedTotal =
    pos(input.mortgageInterest) + pos(input.propertyTaxes) + pos(input.charitableGifts) + medicalAllowed;
  const caStandard = ca.standardDeduction[fs];
  const caUsedItemized =
    input.deductionMode === "itemized" ||
    (input.deductionMode !== "standard" && caItemizedTotal > caStandard);
  const caDeductionUsed = caUsedItemized ? caItemizedTotal : caStandard;
  const caTaxableIncome = Math.max(0, caAgi - caDeductionUsed);

  const caTaxBeforeCredits = taxFromBrackets(caTaxableIncome, ca.brackets[fs]);
  const caExemptionCredits =
    ca.personalExemptionCredit[fs] +
    (pos(input.dependentsUnder17) + pos(input.otherDependents)) * ca.dependentExemptionCredit;
  const caMentalHealthTax =
    Math.max(0, caTaxableIncome - ca.mentalHealthThreshold) * ca.mentalHealthRate;
  const totalStateTax = Math.max(0, caTaxBeforeCredits - caExemptionCredits) + caMentalHealthTax;
  const statePayments = stateTaxesPaid;
  const stateBalance = totalStateTax - statePayments;

  // ── Rates ──────────────────────────────────────────────────────────────────
  const combinedTax = totalFederalTax + totalStateTax;
  const combinedPayments = federalPayments + statePayments;
  const effectiveRate = totalIncome > 0 ? combinedTax / totalIncome : 0;
  const federalMarginalRate = marginalRate(ordinaryTaxable, fed.brackets[fs]);
  const stateMarginalRate = marginalRate(caTaxableIncome, ca.brackets[fs]);

  // ── Safe harbor & quarterly plan ───────────────────────────────────────────
  // Pay the LESSER of 90% of this year's tax or the prior-year percentage, and
  // no penalty applies even if the year comes in higher than planned.
  const highIncomePrior = input.priorYearAgi > (fs === "mfs" ? 75_000 : 150_000);
  const federalPercentOfPriorYear = highIncomePrior ? 1.1 : 1.0;
  const priorFed = pos(input.priorYearFederalTax);
  const federalRequired = priorFed > 0
    ? Math.min(totalFederalTax * 0.9, priorFed * federalPercentOfPriorYear)
    : totalFederalTax * 0.9;
  const priorState = pos(input.priorYearStateTax);
  const stateRequired = priorState > 0
    ? Math.min(totalStateTax * 0.9, priorState * (input.priorYearAgi > 150_000 ? 1.1 : 1.0))
    : totalStateTax * 0.9;

  // Estimated payments already made count toward the requirement too.
  const federalRemaining = Math.max(
    0,
    federalRequired - pos(input.federalWithheld) - pos(input.federalEstimatedPaid)
  );
  const stateRemaining = Math.max(
    0,
    stateRequired - pos(input.stateWithheld) - pos(input.stateEstimatedPaid)
  );

  // What's still owed goes on the quarters still ahead: spreading it over all
  // four parked part of it on due dates that had already passed, leaving the
  // payments still to make short by that much. California keeps its
  // front-loaded weights among whichever quarters remain.
  // The calendar day asOf shows (nowPacific on the server, the phone's own
  // clock in the browser); toISOString() is UTC's day, a day ahead in the evening.
  const today = `${asOf.getFullYear()}-${String(asOf.getMonth() + 1).padStart(2, "0")}-${String(asOf.getDate()).padStart(2, "0")}`;
  const dueDates = quarterlyDueDates(input.year);
  const ahead = dueDates.map((q) => q.date >= today);
  const aheadCount = ahead.filter(Boolean).length;
  const aheadStateWeight = CA_QUARTER_WEIGHTS.reduce((s, w, i) => s + (ahead[i] ? w : 0), 0);
  const buildQuarters = (fedTotal: number, stTotal: number): QuarterPlan[] =>
    dueDates.map((q, i) => {
      const federal = ahead[i] ? fedTotal / aheadCount : 0;
      const state = ahead[i] && aheadStateWeight > 0 ? (stTotal * CA_QUARTER_WEIGHTS[i]) / aheadStateWeight : 0;
      return {
        label: q.label,
        dueDate: q.date,
        covers: q.covers,
        federal,
        state,
        total: federal + state,
        past: !ahead[i],
      };
    });

  const quarters = buildQuarters(federalRemaining, stateRemaining);
  // Safe harbor only buys penalty protection — in a year where income jumped it
  // can be far below what's actually owed, and the shortfall shows up in April.
  // This second schedule covers the real balance so nothing is left hanging.
  const quartersFullBalance = buildQuarters(
    Math.max(0, totalFederalTax - pos(input.federalWithheld) - pos(input.federalEstimatedPaid)),
    Math.max(0, totalStateTax - pos(input.stateWithheld) - pos(input.stateEstimatedPaid))
  );

  return {
    year: input.year,
    federalTableVerified: fed.verified,
    stateTableVerified: ca.verified,
    totalIncome,
    adjustments,
    agi,
    standardDeduction,
    itemizedTotal,
    itemizedBreakdown,
    deductionUsed,
    usedItemized,
    extraDeductions,
    extraDeductionTotal,
    qbiDeduction,
    taxableIncome,
    ordinaryTax,
    capitalGainsTax,
    selfEmploymentTax,
    additionalMedicareTax,
    netInvestmentIncomeTax,
    federalCredits,
    federalTaxBeforeCredits,
    totalFederalTax,
    federalPayments,
    federalBalance,
    caAgi,
    caDeductionUsed,
    caUsedItemized,
    caTaxableIncome,
    caTaxBeforeCredits,
    caExemptionCredits,
    caMentalHealthTax,
    totalStateTax,
    statePayments,
    stateBalance,
    combinedTax,
    combinedPayments,
    combinedBalance: combinedTax - combinedPayments,
    effectiveRate,
    federalMarginalRate,
    stateMarginalRate,
    combinedMarginalRate: federalMarginalRate + stateMarginalRate,
    safeHarbor: {
      federalPercentOfPriorYear,
      federalRequired,
      stateRequired,
      federalRemaining,
      stateRemaining,
    },
    quarters,
    quartersFullBalance,
  };
}

/**
 * Roll a plan forward N years by growing each income line and re-running the
 * calculation against that year's (projected) brackets. This is what makes the
 * multi-year outlook more than straight-line arithmetic: bracket creep, the SE
 * wage base, and the standard deduction all move with it.
 */
export function projectForward(
  base: TaxPlanInputs,
  years: number,
  growth: { wage: number; business: number; rental: number }
): TaxPlanResult[] {
  const out: TaxPlanResult[] = [];
  for (let i = 1; i <= years; i++) {
    const wageF = Math.pow(1 + growth.wage, i);
    const bizF = Math.pow(1 + growth.business, i);
    const rentF = Math.pow(1 + growth.rental, i);
    out.push(
      calculateTaxPlan({
        ...base,
        year: base.year + i,
        w2Wages: base.w2Wages * wageF,
        spouseW2Wages: base.spouseW2Wages * wageF,
        businessNetProfit: base.businessNetProfit * bizF,
        spouseBusinessNetProfit: base.spouseBusinessNetProfit * bizF,
        rentalNetIncome: base.rentalNetIncome * rentF,
        federalWithheld: base.federalWithheld * wageF,
        stateWithheld: base.stateWithheld * wageF,
        // A future year hasn't had estimates paid yet — carrying this year's in
        // would show a phantom refund for every projected year.
        federalEstimatedPaid: 0,
        stateEstimatedPaid: 0,
      })
    );
  }
  return out;
}
