/**
 * Married-filing-jointly vs married-filing-separately (and the post-divorce
 * shapes), run over the same set of assumptions.
 *
 * The thing that makes this non-obvious in California: it's a COMMUNITY
 * PROPERTY state. On separate returns, income earned during the marriage is
 * generally split 50/50 no matter whose name the paycheck is in. So "file
 * separately so my income stays mine" mostly doesn't work here — separate
 * returns end up reporting near-identical halves, and lose the wider joint
 * brackets on top. The split is a toggle because it stops applying once
 * spouses are living apart and no longer pooling income.
 *
 * Planning model, not a filing engine — see `tax-engine.ts` for what it skips.
 */

import {
  calculateTaxPlan,
  emptyInputs,
  type DeductionMode,
  type TaxPlanInputs,
  type TaxPlanResult,
} from "./tax-engine";
import type { FilingStatus } from "./tax-rates";

/** One person's slice of the picture. */
export type TaxpayerInputs = {
  label: string;

  // Income
  w2Wages: number;
  businessNetProfit: number;
  rentalNetIncome: number;
  interestDividends: number;
  longTermCapitalGains: number;
  otherIncome: number;

  // Above-the-line adjustments — these follow the account holder, not the marriage
  hsaContribution: number;
  retirementContribution: number;
  selfEmployedHealthInsurance: number;
  studentLoanInterest: number;

  // Itemized deduction candidates
  mortgageInterest: number;
  propertyTaxes: number;
  charitableGifts: number;
  medicalExpenses: number;
  otherItemized: number;

  // Paid in
  federalWithheld: number;
  stateWithheld: number;
  federalEstimatedPaid: number;
  stateEstimatedPaid: number;

  /** Dependents this person would claim on a separate return. */
  dependentsUnder17: number;
  otherDependents: number;

  /**
   * Whether this person could file Head of Household: they paid over half the
   * cost of a home a qualifying child lived in for more than half the year, and
   * (if still married) lived apart from their spouse for the last six months.
   */
  qualifiesForHoh: boolean;
};

export type GlobalTaxInputs = {
  year: number;
  inflationRate: number;
  a: TaxpayerInputs;
  b: TaxpayerInputs;
  /** Married on Dec 31 — the only date the IRS looks at for filing status. */
  marriedAtYearEnd: boolean;
  /** Apply California's 50/50 community-income split to separate returns. */
  communityProperty: boolean;
  deductionMode: DeductionMode;
  /**
   * The business's net profit as the books total it, BEFORE it is split between
   * the two people. Held separately from either person's `businessNetProfit` so
   * moving the ownership share around never loses the original figure, and so
   * "your books have changed" can compare like with like.
   */
  businessProfitFromBooks: number;
  /**
   * The Tax Center lens (as its link fragment, "" for the default) that
   * `businessProfitFromBooks` was cut under. Saved alongside it so switching
   * the lens re-prices from that lens's books instead of comparing — or
   * overwriting — one lens's profit with another's. Absent on plans saved
   * before this existed, which were all cut under the default.
   */
  bookLens?: string;
  /**
   * How much of that profit belongs to person `a`, as a percentage. 100 means
   * all of it.
   *
   * Schedule C is a ONE-owner form: whoever is on the entity reports the profit
   * and carries the self-employment tax on it. The ledger has no idea whose name
   * is on the paperwork, so this is a stated fact rather than something read from
   * the books — and it changes which return the profit lands on, which is most of
   * what this page exists to answer.
   */
  businessOwnerSharePctA: number;
  priorYearFederalTax: number;
  priorYearStateTax: number;
  priorYearAgi: number;
};

export type FilingReturn = {
  label: string;
  status: FilingStatus;
  result: TaxPlanResult;
};

export type FilingOption = {
  key: string;
  label: string;
  blurb: string;
  available: boolean;
  unavailableReason?: string;
  returns: FilingReturn[];
  totalTax: number;
  totalPayments: number;
  /** Positive = owe. Negative = refund. */
  balance: number;
  /** Extra tax versus the cheapest available option. 0 for the winner. */
  costVsBest: number;
  /** Rules this option trips that are easy to miss. */
  caveats: string[];
};

export function emptyTaxpayer(label: string): TaxpayerInputs {
  return {
    label,
    w2Wages: 0,
    businessNetProfit: 0,
    rentalNetIncome: 0,
    interestDividends: 0,
    longTermCapitalGains: 0,
    otherIncome: 0,
    hsaContribution: 0,
    retirementContribution: 0,
    selfEmployedHealthInsurance: 0,
    studentLoanInterest: 0,
    mortgageInterest: 0,
    propertyTaxes: 0,
    charitableGifts: 0,
    medicalExpenses: 0,
    otherItemized: 0,
    federalWithheld: 0,
    stateWithheld: 0,
    federalEstimatedPaid: 0,
    stateEstimatedPaid: 0,
    dependentsUnder17: 0,
    otherDependents: 0,
    qualifiesForHoh: false,
  };
}

/**
 * Divide a business's profit between the two people by ownership share.
 *
 * Rounded to whole dollars on side `a` with the remainder handed to `b`, so the
 * two halves always add back to the original — a naive round on both sides can
 * lose or invent a dollar, and a tax return that is off by one is still off.
 */
export function splitBusinessProfit(total: number, pctA: number): { a: number; b: number } {
  const pct = Math.min(100, Math.max(0, Number(pctA) || 0));
  const whole = Math.round(Number(total) || 0);
  const a = Math.round((whole * pct) / 100);
  return { a, b: whole - a };
}

export function emptyGlobalInputs(year: number, aLabel = "You", bLabel = "Spouse"): GlobalTaxInputs {
  return {
    year,
    inflationRate: 0.025,
    a: emptyTaxpayer(aLabel),
    b: emptyTaxpayer(bLabel),
    marriedAtYearEnd: true,
    communityProperty: true,
    deductionMode: "auto",
    businessProfitFromBooks: 0,
    businessOwnerSharePctA: 100,
    priorYearFederalTax: 0,
    priorYearStateTax: 0,
    priorYearAgi: 0,
  };
}

/**
 * A taxpayer plus the profit their OWN self-employment tax is figured on, which
 * comes apart from reported business income once community splitting applies.
 */
type SplitTaxpayer = TaxpayerInputs & { seProfit: number };

/**
 * Income and the tax paid against it, halved between the spouses.
 *
 * Two things deliberately do NOT split:
 *   - Adjustments tied to a personal account (HSA, IRA, SE health insurance)
 *     stay with their owner; splitting them would let one spouse deduct a
 *     contribution they never made.
 *   - Self-employment tax stays with whoever ran the business. Only the income
 *     is community property — the SE tax liability isn't.
 */
function splitCommunity(a: TaxpayerInputs, b: TaxpayerInputs): [SplitTaxpayer, SplitTaxpayer] {
  const half = (x: number, y: number) => (x + y) / 2;
  const shared = {
    w2Wages: half(a.w2Wages, b.w2Wages),
    businessNetProfit: half(a.businessNetProfit, b.businessNetProfit),
    rentalNetIncome: half(a.rentalNetIncome, b.rentalNetIncome),
    interestDividends: half(a.interestDividends, b.interestDividends),
    longTermCapitalGains: half(a.longTermCapitalGains, b.longTermCapitalGains),
    otherIncome: half(a.otherIncome, b.otherIncome),
    // Withholding follows the income it was taken out of.
    federalWithheld: half(a.federalWithheld, b.federalWithheld),
    stateWithheld: half(a.stateWithheld, b.stateWithheld),
    federalEstimatedPaid: half(a.federalEstimatedPaid, b.federalEstimatedPaid),
    stateEstimatedPaid: half(a.stateEstimatedPaid, b.stateEstimatedPaid),
    // Deductions paid out of community funds are shared the same way.
    mortgageInterest: half(a.mortgageInterest, b.mortgageInterest),
    propertyTaxes: half(a.propertyTaxes, b.propertyTaxes),
    charitableGifts: half(a.charitableGifts, b.charitableGifts),
    otherItemized: half(a.otherItemized, b.otherItemized),
  };
  return [
    { ...a, ...shared, seProfit: a.businessNetProfit },
    { ...b, ...shared, seProfit: b.businessNetProfit },
  ];
}

function toPlanInputs(
  t: SplitTaxpayer,
  g: GlobalTaxInputs,
  status: FilingStatus,
  deductionMode: DeductionMode
): TaxPlanInputs {
  return {
    ...emptyInputs(g.year),
    // Only differs from businessNetProfit when community splitting moved half
    // the income to the other return but left the SE tax here.
    seProfitOverride: t.seProfit === t.businessNetProfit ? null : t.seProfit,
    filingStatus: status,
    inflationRate: g.inflationRate,
    dependentsUnder17: t.dependentsUnder17,
    otherDependents: t.otherDependents,
    w2Wages: t.w2Wages,
    businessNetProfit: t.businessNetProfit,
    rentalNetIncome: t.rentalNetIncome,
    interestDividends: t.interestDividends,
    longTermCapitalGains: t.longTermCapitalGains,
    otherIncome: t.otherIncome,
    hsaContribution: t.hsaContribution,
    traditionalIra: t.retirementContribution,
    selfEmployedHealthInsurance: t.selfEmployedHealthInsurance,
    // Married-filing-separately loses the student loan interest deduction
    // outright — it isn't reduced, it's disallowed.
    studentLoanInterest: status === "mfs" ? 0 : t.studentLoanInterest,
    deductionMode,
    mortgageInterest: t.mortgageInterest,
    propertyTaxes: t.propertyTaxes,
    charitableGifts: t.charitableGifts,
    medicalExpenses: t.medicalExpenses,
    otherItemized: t.otherItemized,
    federalWithheld: t.federalWithheld,
    stateWithheld: t.stateWithheld,
    federalEstimatedPaid: t.federalEstimatedPaid,
    stateEstimatedPaid: t.stateEstimatedPaid,
    // The safe-harbor floor is a whole-household number; splitting it across two
    // separate returns would double-count it, so it only rides on joint returns.
    priorYearFederalTax: status === "mfj" ? g.priorYearFederalTax : 0,
    priorYearStateTax: status === "mfj" ? g.priorYearStateTax : 0,
    priorYearAgi: g.priorYearAgi,
  };
}

function jointPlanInputs(g: GlobalTaxInputs): TaxPlanInputs {
  const { a, b } = g;
  const sum = (k: keyof TaxpayerInputs) => Number(a[k] ?? 0) + Number(b[k] ?? 0);
  return {
    ...emptyInputs(g.year),
    filingStatus: "mfj",
    inflationRate: g.inflationRate,
    dependentsUnder17: sum("dependentsUnder17"),
    otherDependents: sum("otherDependents"),
    w2Wages: a.w2Wages,
    spouseW2Wages: b.w2Wages,
    // Kept apart so each spouse's SE tax gets its own Social Security wage base.
    businessNetProfit: a.businessNetProfit,
    spouseBusinessNetProfit: b.businessNetProfit,
    rentalNetIncome: sum("rentalNetIncome"),
    interestDividends: sum("interestDividends"),
    longTermCapitalGains: sum("longTermCapitalGains"),
    otherIncome: sum("otherIncome"),
    hsaContribution: sum("hsaContribution"),
    traditionalIra: sum("retirementContribution"),
    selfEmployedHealthInsurance: sum("selfEmployedHealthInsurance"),
    studentLoanInterest: sum("studentLoanInterest"),
    deductionMode: g.deductionMode,
    mortgageInterest: sum("mortgageInterest"),
    propertyTaxes: sum("propertyTaxes"),
    charitableGifts: sum("charitableGifts"),
    medicalExpenses: sum("medicalExpenses"),
    otherItemized: sum("otherItemized"),
    federalWithheld: sum("federalWithheld"),
    stateWithheld: sum("stateWithheld"),
    federalEstimatedPaid: sum("federalEstimatedPaid"),
    stateEstimatedPaid: sum("stateEstimatedPaid"),
    priorYearFederalTax: g.priorYearFederalTax,
    priorYearStateTax: g.priorYearStateTax,
    priorYearAgi: g.priorYearAgi,
  };
}

const totalOf = (returns: FilingReturn[]) => ({
  totalTax: returns.reduce((s, r) => s + r.result.combinedTax, 0),
  totalPayments: returns.reduce((s, r) => s + r.result.combinedPayments, 0),
});

/**
 * Build a pair of separate returns.
 *
 * Married filing separately binds the two returns: if one spouse itemizes, the
 * other gets a $0 standard deduction. So with an "mfs" return in the pair,
 * "auto" can't be left to each return independently; both combinations are
 * priced and the cheaper pair wins. Unmarried filers (single, head of
 * household) aren't bound, so each return picks its own method — federal and
 * California separately.
 */
function separatePair(
  g: GlobalTaxInputs,
  statusA: FilingStatus,
  statusB: FilingStatus,
  asOf: Date
): FilingReturn[] {
  const withSe = (t: TaxpayerInputs): SplitTaxpayer => ({ ...t, seProfit: t.businessNetProfit });
  const [ta, tb]: [SplitTaxpayer, SplitTaxpayer] =
    g.communityProperty && g.marriedAtYearEnd
      ? splitCommunity(g.a, g.b)
      : [withSe(g.a), withSe(g.b)];

  const bothWays = (mode: DeductionMode): FilingReturn[] => [
    {
      label: ta.label,
      status: statusA,
      result: calculateTaxPlan(toPlanInputs(ta, g, statusA, mode), asOf),
    },
    {
      label: tb.label,
      status: statusB,
      result: calculateTaxPlan(toPlanInputs(tb, g, statusB, mode), asOf),
    },
  ];

  if (g.deductionMode !== "auto") return bothWays(g.deductionMode);
  if (statusA !== "mfs" && statusB !== "mfs") return bothWays("auto");

  const standard = bothWays("standard");
  const itemized = bothWays("itemized");
  return totalOf(itemized).totalTax < totalOf(standard).totalTax ? itemized : standard;
}

const MFS_CAVEATS = [
  "No student loan interest deduction.",
  "No Earned Income Credit, education credits, or dependent-care credit.",
  "If one of you itemizes, the other gets a $0 standard deduction — you both have to itemize.",
  "The $25,000 rental loss allowance is gone unless you lived apart all year.",
  "More of any Social Security benefits becomes taxable.",
];

/**
 * Price every filing shape that's legally on the table for these assumptions,
 * cheapest first.
 */
export function compareFilingOptions(g: GlobalTaxInputs, asOf = new Date()): FilingOption[] {
  const options: FilingOption[] = [];
  const hohA = g.a.qualifiesForHoh;
  const hohB = g.b.qualifiesForHoh;

  const push = (
    key: string,
    label: string,
    blurb: string,
    returns: FilingReturn[],
    caveats: string[] = []
  ) => {
    const { totalTax, totalPayments } = totalOf(returns);
    options.push({
      key,
      label,
      blurb,
      available: true,
      returns,
      totalTax,
      totalPayments,
      balance: totalTax - totalPayments,
      costVsBest: 0,
      caveats,
    });
  };

  if (g.marriedAtYearEnd) {
    push(
      "mfj",
      "Married filing jointly",
      "One return for both of you. Widest brackets and every credit stays available.",
      [{ label: "Joint return", status: "mfj", result: calculateTaxPlan(jointPlanInputs(g), asOf) }],
      ["Both of you are on the hook for the whole bill, including anything the other under-reported."]
    );

    push(
      "mfs",
      "Married filing separately",
      "Two returns. Each of you is only responsible for your own tax.",
      separatePair(g, "mfs", "mfs", asOf),
      g.communityProperty
        ? [
            "California splits your community income 50/50 anyway, so separating rarely lowers the total.",
            ...MFS_CAVEATS,
          ]
        : MFS_CAVEATS
    );

    // "Considered unmarried": lived apart for the last six months of the year
    // and kept up a home for a qualifying child. That unlocks HOH's wider
    // brackets and bigger standard deduction on one of the two returns.
    if (hohA || hohB) {
      push(
        "mfs_hoh",
        "Separate, one files Head of Household",
        "If you lived apart the last six months of the year and one of you kept up a home for a child.",
        separatePair(g, hohA ? "hoh" : "mfs", hohB ? "hoh" : "mfs", asOf),
        [
          "Only counts if you lived apart from July 1 onward — a temporary absence doesn't qualify.",
          "Only one of you can claim the child.",
        ]
      );
    }
  } else {
    push(
      "single",
      "Two single returns",
      "What filing looks like once the divorce is final before December 31.",
      separatePair(g, "single", "single", asOf),
      ["Your status is set by where you stand on December 31 — not the date you separated."]
    );

    if (hohA || hohB) {
      push(
        "single_hoh",
        "One Head of Household, one Single",
        "Post-divorce, whoever the child mainly lives with gets the better brackets.",
        separatePair(g, hohA ? "hoh" : "single", hohB ? "hoh" : "single", asOf),
        ["Only one of you can claim Head of Household for the same child."]
      );
    }
  }

  options.sort((x, y) => x.totalTax - y.totalTax);
  const best = options[0]?.totalTax ?? 0;
  for (const o of options) o.costVsBest = o.totalTax - best;
  return options;
}

// ─── Scenarios ────────────────────────────────────────────────────────────────

export type ScenarioPreset = {
  key: string;
  name: string;
  description: string;
  /** Applied on top of the baseline inputs. */
  apply: (base: GlobalTaxInputs) => GlobalTaxInputs;
};

/**
 * Ready-made "what happens if…" starting points. Each returns a full input set
 * the user can then edit — they're a first draft, not a locked template.
 */
export const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    key: "spouse_w2",
    name: "Spouse takes a W-2 job",
    description: "Adds a $60,000 salary with typical withholding on the second return.",
    apply: (base) => ({
      ...base,
      b: {
        ...base.b,
        w2Wages: 60_000,
        // Roughly what a single-allowance W-4 pulls out at this income.
        federalWithheld: 6_000,
        stateWithheld: 1_800,
      },
    }),
  },
  {
    key: "close_business",
    name: "Business closes",
    description: "Zeroes out Schedule C profit and the self-employment tax with it.",
    apply: (base) => ({
      ...base,
      a: { ...base.a, businessNetProfit: 0, selfEmployedHealthInsurance: 0 },
      b: { ...base.b, businessNetProfit: 0, selfEmployedHealthInsurance: 0 },
    }),
  },
  {
    key: "living_apart",
    name: "Living apart all year",
    description:
      "Turns off the 50/50 community split, so each return reports only its own income.",
    apply: (base) => ({ ...base, communityProperty: false }),
  },
  {
    key: "divorce_final",
    name: "Divorce final this year",
    description: "Married status drops, so the comparison becomes Single vs Head of Household.",
    apply: (base) => ({ ...base, marriedAtYearEnd: false, communityProperty: false }),
  },
  {
    key: "sell_rental",
    name: "Sell the rental",
    description: "Drops rental income and books a $150,000 long-term capital gain.",
    apply: (base) => ({
      ...base,
      a: { ...base.a, rentalNetIncome: 0, longTermCapitalGains: base.a.longTermCapitalGains + 150_000 },
      b: { ...base.b, rentalNetIncome: 0 },
    }),
  },
  {
    key: "big_year",
    name: "Business has a big year",
    description: "Doubles Schedule C profit to see where the extra lands.",
    apply: (base) => ({
      ...base,
      a: { ...base.a, businessNetProfit: base.a.businessNetProfit * 2 },
      b: { ...base.b, businessNetProfit: base.b.businessNetProfit * 2 },
    }),
  },
];
