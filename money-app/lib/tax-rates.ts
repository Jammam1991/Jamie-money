/**
 * Federal + California tax constants for the Tax Center planner.
 *
 * Two kinds of year in here:
 *   - VERIFIED years: figures published by the IRS / FTB. `verified: true`.
 *   - PROJECTED years: no published table yet, so we inflation-index the newest
 *     verified year forward. `verified: false` — the UI labels these as
 *     estimates so nobody mistakes a projection for a filing-grade number.
 *
 * Rates themselves (10/12/22/… and CA's 1%–12.3%) are statutory and don't move
 * with inflation, so only the bracket EDGES, standard deductions, and dollar
 * thresholds get indexed. That keeps a projected year's marginal rate correct
 * even when its cutoffs are approximate.
 *
 * When the IRS/FTB publish a new year, add a verified table below and the
 * projections downstream of it disappear on their own.
 */

export type FilingStatus = "single" | "mfj" | "mfs" | "hoh";

export const FILING_STATUSES: { value: FilingStatus; label: string; short: string }[] = [
  { value: "single", label: "Single", short: "Single" },
  { value: "mfj", label: "Married filing jointly", short: "Married (joint)" },
  { value: "mfs", label: "Married filing separately", short: "Married (separate)" },
  { value: "hoh", label: "Head of household", short: "Head of household" },
];

/** A bracket edge: pay `rate` on income above `from` and up to the next `from`. */
export type Bracket = { from: number; rate: number };

export type ByStatus<T> = Record<FilingStatus, T>;

export type FederalTable = {
  year: number;
  verified: boolean;
  /** Ordinary-income brackets by filing status. */
  brackets: ByStatus<Bracket[]>;
  standardDeduction: ByStatus<number>;
  /** Long-term capital gain / qualified dividend rate breakpoints. */
  ltcgBrackets: ByStatus<Bracket[]>;
  /** Social Security wage base — SE tax's 12.4% half stops here. */
  socialSecurityWageBase: number;
  /** Wages + SE income above this pay an extra 0.9% Medicare tax. */
  additionalMedicareThreshold: ByStatus<number>;
  /** Net Investment Income Tax (3.8%) MAGI threshold. */
  niitThreshold: ByStatus<number>;
  /** State & local tax deduction cap, and where it phases down. */
  saltCap: ByStatus<number>;
  saltPhasedownMagi: ByStatus<number>;
  saltFloor: ByStatus<number>;
  /** Qualified Business Income deduction phase-in threshold. */
  qbiThreshold: ByStatus<number>;
  qbiPhaseInRange: ByStatus<number>;
  /** Child tax credit per qualifying child, and per other dependent. */
  childTaxCredit: number;
  otherDependentCredit: number;
  childTaxCreditPhaseout: ByStatus<number>;
  /** Temporary OBBBA deductions available alongside the standard deduction. */
  tipsDeductionCap: number;
  overtimeDeductionCap: ByStatus<number>;
  carLoanInterestCap: number;
  seniorDeduction: number;
};

export type CaliforniaTable = {
  year: number;
  verified: boolean;
  brackets: ByStatus<Bracket[]>;
  standardDeduction: ByStatus<number>;
  /** Exemption credits are subtracted from tax, not income. */
  personalExemptionCredit: ByStatus<number>;
  dependentExemptionCredit: number;
  /** 1% Mental Health Services surcharge above this much taxable income. */
  mentalHealthThreshold: number;
  mentalHealthRate: number;
  /** CA SDI is withheld on all wages (no cap since 2024). */
  sdiRate: number;
};

/** Default annual indexing used to project years past the newest verified table. */
export const DEFAULT_INFLATION_RATE = 0.025;

// ─── Federal — verified tables ────────────────────────────────────────────────

const FED_2025: FederalTable = {
  year: 2025,
  verified: true,
  brackets: {
    single: [
      { from: 0, rate: 0.1 }, { from: 11_925, rate: 0.12 }, { from: 48_475, rate: 0.22 },
      { from: 103_350, rate: 0.24 }, { from: 197_300, rate: 0.32 }, { from: 250_525, rate: 0.35 },
      { from: 626_350, rate: 0.37 },
    ],
    mfj: [
      { from: 0, rate: 0.1 }, { from: 23_850, rate: 0.12 }, { from: 96_950, rate: 0.22 },
      { from: 206_700, rate: 0.24 }, { from: 394_600, rate: 0.32 }, { from: 501_050, rate: 0.35 },
      { from: 751_600, rate: 0.37 },
    ],
    mfs: [
      { from: 0, rate: 0.1 }, { from: 11_925, rate: 0.12 }, { from: 48_475, rate: 0.22 },
      { from: 103_350, rate: 0.24 }, { from: 197_300, rate: 0.32 }, { from: 250_525, rate: 0.35 },
      { from: 375_800, rate: 0.37 },
    ],
    hoh: [
      { from: 0, rate: 0.1 }, { from: 17_000, rate: 0.12 }, { from: 64_850, rate: 0.22 },
      { from: 103_350, rate: 0.24 }, { from: 197_300, rate: 0.32 }, { from: 250_500, rate: 0.35 },
      { from: 626_350, rate: 0.37 },
    ],
  },
  standardDeduction: { single: 15_750, mfj: 31_500, mfs: 15_750, hoh: 23_625 },
  ltcgBrackets: {
    single: [{ from: 0, rate: 0 }, { from: 48_350, rate: 0.15 }, { from: 533_400, rate: 0.2 }],
    mfj: [{ from: 0, rate: 0 }, { from: 96_700, rate: 0.15 }, { from: 600_050, rate: 0.2 }],
    mfs: [{ from: 0, rate: 0 }, { from: 48_350, rate: 0.15 }, { from: 300_000, rate: 0.2 }],
    hoh: [{ from: 0, rate: 0 }, { from: 64_750, rate: 0.15 }, { from: 566_700, rate: 0.2 }],
  },
  socialSecurityWageBase: 176_100,
  additionalMedicareThreshold: { single: 200_000, mfj: 250_000, mfs: 125_000, hoh: 200_000 },
  niitThreshold: { single: 200_000, mfj: 250_000, mfs: 125_000, hoh: 200_000 },
  saltCap: { single: 40_000, mfj: 40_000, mfs: 20_000, hoh: 40_000 },
  saltPhasedownMagi: { single: 500_000, mfj: 500_000, mfs: 250_000, hoh: 500_000 },
  saltFloor: { single: 10_000, mfj: 10_000, mfs: 5_000, hoh: 10_000 },
  qbiThreshold: { single: 197_300, mfj: 394_600, mfs: 197_300, hoh: 197_300 },
  qbiPhaseInRange: { single: 50_000, mfj: 100_000, mfs: 50_000, hoh: 50_000 },
  childTaxCredit: 2_200,
  otherDependentCredit: 500,
  childTaxCreditPhaseout: { single: 200_000, mfj: 400_000, mfs: 200_000, hoh: 200_000 },
  tipsDeductionCap: 25_000,
  overtimeDeductionCap: { single: 12_500, mfj: 25_000, mfs: 12_500, hoh: 12_500 },
  carLoanInterestCap: 10_000,
  seniorDeduction: 6_000,
};

const FED_2026: FederalTable = {
  ...FED_2025,
  year: 2026,
  verified: true,
  brackets: {
    single: [
      { from: 0, rate: 0.1 }, { from: 12_400, rate: 0.12 }, { from: 50_400, rate: 0.22 },
      { from: 105_700, rate: 0.24 }, { from: 201_775, rate: 0.32 }, { from: 256_225, rate: 0.35 },
      { from: 640_600, rate: 0.37 },
    ],
    mfj: [
      { from: 0, rate: 0.1 }, { from: 24_800, rate: 0.12 }, { from: 100_800, rate: 0.22 },
      { from: 211_400, rate: 0.24 }, { from: 403_550, rate: 0.32 }, { from: 512_450, rate: 0.35 },
      { from: 768_700, rate: 0.37 },
    ],
    mfs: [
      { from: 0, rate: 0.1 }, { from: 12_400, rate: 0.12 }, { from: 50_400, rate: 0.22 },
      { from: 105_700, rate: 0.24 }, { from: 201_775, rate: 0.32 }, { from: 256_225, rate: 0.35 },
      { from: 384_350, rate: 0.37 },
    ],
    hoh: [
      { from: 0, rate: 0.1 }, { from: 17_700, rate: 0.12 }, { from: 67_450, rate: 0.22 },
      { from: 105_700, rate: 0.24 }, { from: 201_775, rate: 0.32 }, { from: 256_200, rate: 0.35 },
      { from: 640_600, rate: 0.37 },
    ],
  },
  standardDeduction: { single: 16_100, mfj: 32_200, mfs: 16_100, hoh: 24_150 },
  ltcgBrackets: {
    single: [{ from: 0, rate: 0 }, { from: 49_450, rate: 0.15 }, { from: 545_500, rate: 0.2 }],
    mfj: [{ from: 0, rate: 0 }, { from: 98_900, rate: 0.15 }, { from: 613_700, rate: 0.2 }],
    mfs: [{ from: 0, rate: 0 }, { from: 49_450, rate: 0.15 }, { from: 306_850, rate: 0.2 }],
    hoh: [{ from: 0, rate: 0 }, { from: 66_200, rate: 0.15 }, { from: 579_600, rate: 0.2 }],
  },
  socialSecurityWageBase: 184_500,
  saltCap: { single: 40_400, mfj: 40_400, mfs: 20_200, hoh: 40_400 },
  qbiThreshold: { single: 201_775, mfj: 403_550, mfs: 201_775, hoh: 201_775 },
};

// Pre-OBBBA years. Deflating the 2025 table backward carried the new law into
// them — a ~$39k SALT cap, the bigger standard deduction, the $2,200 child
// credit — so they get their own published figures.
const NO_SALT_PHASEDOWN = Number.MAX_SAFE_INTEGER;
const PRE_OBBBA = {
  additionalMedicareThreshold: FED_2025.additionalMedicareThreshold,
  niitThreshold: FED_2025.niitThreshold,
  saltCap: { single: 10_000, mfj: 10_000, mfs: 5_000, hoh: 10_000 },
  saltPhasedownMagi: {
    single: NO_SALT_PHASEDOWN, mfj: NO_SALT_PHASEDOWN, mfs: NO_SALT_PHASEDOWN, hoh: NO_SALT_PHASEDOWN,
  },
  saltFloor: { single: 10_000, mfj: 10_000, mfs: 5_000, hoh: 10_000 },
  qbiPhaseInRange: { single: 50_000, mfj: 100_000, mfs: 50_000, hoh: 50_000 },
  childTaxCredit: 2_000,
  otherDependentCredit: 500,
  childTaxCreditPhaseout: { single: 200_000, mfj: 400_000, mfs: 200_000, hoh: 200_000 },
  tipsDeductionCap: 0,
  overtimeDeductionCap: { single: 0, mfj: 0, mfs: 0, hoh: 0 },
  carLoanInterestCap: 0,
  seniorDeduction: 0,
};

const FED_2023: FederalTable = {
  ...PRE_OBBBA,
  year: 2023,
  verified: true,
  brackets: {
    single: [
      { from: 0, rate: 0.1 }, { from: 11_000, rate: 0.12 }, { from: 44_725, rate: 0.22 },
      { from: 95_375, rate: 0.24 }, { from: 182_100, rate: 0.32 }, { from: 231_250, rate: 0.35 },
      { from: 578_125, rate: 0.37 },
    ],
    mfj: [
      { from: 0, rate: 0.1 }, { from: 22_000, rate: 0.12 }, { from: 89_450, rate: 0.22 },
      { from: 190_750, rate: 0.24 }, { from: 364_200, rate: 0.32 }, { from: 462_500, rate: 0.35 },
      { from: 693_750, rate: 0.37 },
    ],
    mfs: [
      { from: 0, rate: 0.1 }, { from: 11_000, rate: 0.12 }, { from: 44_725, rate: 0.22 },
      { from: 95_375, rate: 0.24 }, { from: 182_100, rate: 0.32 }, { from: 231_250, rate: 0.35 },
      { from: 346_875, rate: 0.37 },
    ],
    hoh: [
      { from: 0, rate: 0.1 }, { from: 15_700, rate: 0.12 }, { from: 59_850, rate: 0.22 },
      { from: 95_350, rate: 0.24 }, { from: 182_100, rate: 0.32 }, { from: 231_250, rate: 0.35 },
      { from: 578_100, rate: 0.37 },
    ],
  },
  standardDeduction: { single: 13_850, mfj: 27_700, mfs: 13_850, hoh: 20_800 },
  ltcgBrackets: {
    single: [{ from: 0, rate: 0 }, { from: 44_625, rate: 0.15 }, { from: 492_300, rate: 0.2 }],
    mfj: [{ from: 0, rate: 0 }, { from: 89_250, rate: 0.15 }, { from: 553_850, rate: 0.2 }],
    mfs: [{ from: 0, rate: 0 }, { from: 44_625, rate: 0.15 }, { from: 276_900, rate: 0.2 }],
    hoh: [{ from: 0, rate: 0 }, { from: 59_750, rate: 0.15 }, { from: 523_050, rate: 0.2 }],
  },
  socialSecurityWageBase: 160_200,
  qbiThreshold: { single: 182_100, mfj: 364_200, mfs: 182_100, hoh: 182_100 },
};

const FED_2024: FederalTable = {
  ...PRE_OBBBA,
  year: 2024,
  verified: true,
  brackets: {
    single: [
      { from: 0, rate: 0.1 }, { from: 11_600, rate: 0.12 }, { from: 47_150, rate: 0.22 },
      { from: 100_525, rate: 0.24 }, { from: 191_950, rate: 0.32 }, { from: 243_725, rate: 0.35 },
      { from: 609_350, rate: 0.37 },
    ],
    mfj: [
      { from: 0, rate: 0.1 }, { from: 23_200, rate: 0.12 }, { from: 94_300, rate: 0.22 },
      { from: 201_050, rate: 0.24 }, { from: 383_900, rate: 0.32 }, { from: 487_450, rate: 0.35 },
      { from: 731_200, rate: 0.37 },
    ],
    mfs: [
      { from: 0, rate: 0.1 }, { from: 11_600, rate: 0.12 }, { from: 47_150, rate: 0.22 },
      { from: 100_525, rate: 0.24 }, { from: 191_950, rate: 0.32 }, { from: 243_725, rate: 0.35 },
      { from: 365_600, rate: 0.37 },
    ],
    hoh: [
      { from: 0, rate: 0.1 }, { from: 16_550, rate: 0.12 }, { from: 63_100, rate: 0.22 },
      { from: 100_500, rate: 0.24 }, { from: 191_950, rate: 0.32 }, { from: 243_700, rate: 0.35 },
      { from: 609_350, rate: 0.37 },
    ],
  },
  standardDeduction: { single: 14_600, mfj: 29_200, mfs: 14_600, hoh: 21_900 },
  ltcgBrackets: {
    single: [{ from: 0, rate: 0 }, { from: 47_025, rate: 0.15 }, { from: 518_900, rate: 0.2 }],
    mfj: [{ from: 0, rate: 0 }, { from: 94_050, rate: 0.15 }, { from: 583_750, rate: 0.2 }],
    mfs: [{ from: 0, rate: 0 }, { from: 47_025, rate: 0.15 }, { from: 291_850, rate: 0.2 }],
    hoh: [{ from: 0, rate: 0 }, { from: 63_000, rate: 0.15 }, { from: 551_350, rate: 0.2 }],
  },
  socialSecurityWageBase: 168_600,
  qbiThreshold: { single: 191_950, mfj: 383_900, mfs: 191_950, hoh: 191_950 },
};

const FEDERAL_TABLES: FederalTable[] = [FED_2023, FED_2024, FED_2025, FED_2026];

// ─── California — verified table ──────────────────────────────────────────────
//
// FTB publishes its indexed brackets late in the year, so only the base year is
// marked verified. CA's rates don't change, so a projected year's marginal rate
// is right even where the cutoffs are approximate.

const CA_SINGLE_2024: Bracket[] = [
  { from: 0, rate: 0.01 }, { from: 10_756, rate: 0.02 }, { from: 25_499, rate: 0.04 },
  { from: 40_245, rate: 0.06 }, { from: 55_866, rate: 0.08 }, { from: 70_606, rate: 0.093 },
  { from: 360_659, rate: 0.103 }, { from: 432_787, rate: 0.113 }, { from: 721_314, rate: 0.123 },
];
const double = (bs: Bracket[]): Bracket[] => bs.map((b) => ({ from: b.from * 2, rate: b.rate }));
// HOH brackets aren't exactly 2x single; FTB uses its own schedule. These are
// close enough for planning and get flagged as an estimate like the rest.
const caHoh2024: Bracket[] = [
  { from: 0, rate: 0.01 }, { from: 21_527, rate: 0.02 }, { from: 51_000, rate: 0.04 },
  { from: 65_744, rate: 0.06 }, { from: 81_364, rate: 0.08 }, { from: 96_107, rate: 0.093 },
  { from: 490_493, rate: 0.103 }, { from: 588_593, rate: 0.113 }, { from: 980_987, rate: 0.123 },
];

const CA_2024: CaliforniaTable = {
  year: 2024,
  verified: true,
  brackets: {
    single: CA_SINGLE_2024,
    mfs: CA_SINGLE_2024,
    mfj: double(CA_SINGLE_2024),
    hoh: caHoh2024,
  },
  standardDeduction: { single: 5_540, mfs: 5_540, mfj: 11_080, hoh: 11_080 },
  personalExemptionCredit: { single: 149, mfs: 149, mfj: 298, hoh: 149 },
  dependentExemptionCredit: 461,
  mentalHealthThreshold: 1_000_000,
  mentalHealthRate: 0.01,
  sdiRate: 0.012,
};

const CALIFORNIA_TABLES: CaliforniaTable[] = [CA_2024];

// ─── Indexing helpers ─────────────────────────────────────────────────────────

/** IRS/FTB round bracket edges; matching that keeps projections tidy. */
function indexDollars(v: number, factor: number, round = 50): number {
  return Math.round((v * factor) / round) * round;
}

function indexBrackets(bs: Bracket[], factor: number): Bracket[] {
  return bs.map((b) => ({ rate: b.rate, from: b.from === 0 ? 0 : indexDollars(b.from, factor) }));
}

function indexByStatus<T extends number | Bracket[]>(
  v: ByStatus<T>,
  factor: number,
  fn: (x: T, f: number) => T
): ByStatus<T> {
  return { single: fn(v.single, factor), mfj: fn(v.mfj, factor), mfs: fn(v.mfs, factor), hoh: fn(v.hoh, factor) };
}

const num = (x: number, f: number) => indexDollars(x, f);
const brk = (x: Bracket[], f: number) => indexBrackets(x, f);

/**
 * Federal table for `year`. Published years come back as-is; later years are
 * indexed forward from the newest published table at `inflation` per year.
 */
export function getFederalTable(year: number, inflation = DEFAULT_INFLATION_RATE): FederalTable {
  const exact = FEDERAL_TABLES.find((t) => t.year === year);
  if (exact) return exact;

  const base = year < FEDERAL_TABLES[0].year
    ? FEDERAL_TABLES[0]
    : FEDERAL_TABLES[FEDERAL_TABLES.length - 1];
  const years = year - base.year;
  const factor = Math.pow(1 + inflation, years);

  return {
    ...base,
    year,
    verified: false,
    brackets: indexByStatus(base.brackets, factor, brk),
    standardDeduction: indexByStatus(base.standardDeduction, factor, num),
    ltcgBrackets: indexByStatus(base.ltcgBrackets, factor, brk),
    socialSecurityWageBase: indexDollars(base.socialSecurityWageBase, factor, 300),
    // The 0.9% Medicare surtax and 3.8% NIIT thresholds are fixed in statute —
    // they have never been indexed, so they must NOT drift with inflation.
    additionalMedicareThreshold: base.additionalMedicareThreshold,
    niitThreshold: base.niitThreshold,
    saltCap: indexByStatus(base.saltCap, factor, num),
    qbiThreshold: indexByStatus(base.qbiThreshold, factor, num),
  };
}

/** California table for `year`, indexed forward from the newest published year. */
export function getCaliforniaTable(year: number, inflation = DEFAULT_INFLATION_RATE): CaliforniaTable {
  const exact = CALIFORNIA_TABLES.find((t) => t.year === year);
  if (exact) return exact;

  const base = year < CALIFORNIA_TABLES[0].year
    ? CALIFORNIA_TABLES[0]
    : CALIFORNIA_TABLES[CALIFORNIA_TABLES.length - 1];
  const factor = Math.pow(1 + inflation, year - base.year);

  return {
    ...base,
    year,
    verified: false,
    brackets: indexByStatus(base.brackets, factor, brk),
    standardDeduction: indexByStatus(base.standardDeduction, factor, num),
    personalExemptionCredit: indexByStatus(base.personalExemptionCredit, factor, (x, f) =>
      Math.round(x * f)
    ),
    dependentExemptionCredit: Math.round(base.dependentExemptionCredit * factor),
  };
}

// ─── Bracket math ─────────────────────────────────────────────────────────────

/** Tax owed on `income` under a progressive bracket schedule. */
export function taxFromBrackets(income: number, brackets: Bracket[]): number {
  if (income <= 0) return 0;
  let tax = 0;
  for (let i = 0; i < brackets.length; i++) {
    const from = brackets[i].from;
    if (income <= from) break;
    const to = i + 1 < brackets.length ? brackets[i + 1].from : Infinity;
    tax += (Math.min(income, to) - from) * brackets[i].rate;
  }
  return tax;
}

/** The rate the next dollar of ordinary income would be taxed at. */
export function marginalRate(income: number, brackets: Bracket[]): number {
  let rate = brackets[0]?.rate ?? 0;
  for (const b of brackets) if (income > b.from) rate = b.rate;
  return rate;
}

// ─── Estimated-payment due dates ──────────────────────────────────────────────

/** Federal quarterly due dates. Q4 lands in January of the following year. */
export function quarterlyDueDates(year: number): { label: string; date: string; covers: string }[] {
  return [
    { label: "Q1", date: `${year}-04-15`, covers: "Jan 1 – Mar 31" },
    { label: "Q2", date: `${year}-06-15`, covers: "Apr 1 – May 31" },
    { label: "Q3", date: `${year}-09-15`, covers: "Jun 1 – Aug 31" },
    { label: "Q4", date: `${year + 1}-01-15`, covers: "Sep 1 – Dec 31" },
  ];
}

/**
 * California front-loads its estimates: 30% / 40% / 0% / 30% (no Q3 payment).
 * Using the federal even-quarters split here would under-pay Q1 and trip a
 * penalty even when the year total is right.
 */
export const CA_QUARTER_WEIGHTS = [0.3, 0.4, 0, 0.3];
