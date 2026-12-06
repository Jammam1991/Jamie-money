/**
 * The catalog behind "What your CPA needs" on /global/tax.
 *
 * This is a list of every document, number, and answer an accountant typically
 * asks for, written in plain words. It lives in code rather than the database
 * so it can be edited without a migration — the database only remembers what
 * Chris did with each item (got it / doesn't apply / a note).
 *
 * Each item carries an `applies` test against signals pulled from the books, so
 * the page can sort "this is definitely yours" above "only you know". It never
 * hides an item outright: a year with no rent on the books can still be a year
 * with a rental, and quietly dropping the line is how something gets missed.
 *
 * Nothing here is tax advice. It's a packing list.
 */

import type { TaxSide } from "./tax-center-types";

/**
 * The two halves of the list.
 *
 * Everything ends up on one 1040 — the gym rides along on Schedule C — but the
 * paperwork comes from two completely different places, and a single mixed
 * list is how an afternoon gets spent hunting for a December bank statement
 * that was never personal to begin with. Green is personal and blue is the gym
 * everywhere else in the app, so the list follows the same rule.
 */
export type ChecklistSideMeta = { key: TaxSide; label: string; blurb: string };

export const CHECKLIST_SIDES: ChecklistSideMeta[] = [
  {
    key: "personal",
    label: "Personal",
    blurb: "You and the household — income, deductions, the house, the rental.",
  },
  {
    key: "business",
    label: "Business",
    blurb: "The gym's own books and paperwork — the part that becomes Schedule C.",
  },
];

export type ChecklistSectionKey =
  | "basics"
  | "income"
  | "business"
  | "rental"
  | "deductions"
  | "payments"
  | "life"
  | "carryforward";

export type ChecklistSection = {
  key: ChecklistSectionKey;
  label: string;
  blurb: string;
  /** Which half of the list this section lives under. */
  side: TaxSide;
};

export const CHECKLIST_SECTIONS: ChecklistSection[] = [
  {
    key: "basics",
    label: "Start here",
    blurb: "The handful of things the CPA needs before they can open the file at all.",
    side: "personal",
  },
  {
    key: "income",
    label: "Money that came in",
    blurb: "Every source of income, whether or not a form showed up in the mail.",
    side: "personal",
  },
  {
    key: "business",
    label: "The gym",
    blurb: "What the business earned and spent, and the paperwork that proves it.",
    side: "business",
  },
  {
    key: "rental",
    label: "The rental property",
    blurb: "Rent collected, money spent on the place, and the depreciation history.",
    side: "personal",
  },
  {
    key: "deductions",
    label: "Things that lower the bill",
    blurb: "Deductions and credits — each one needs a receipt or a form behind it.",
    side: "personal",
  },
  {
    key: "payments",
    label: "Tax already paid",
    blurb: "Miss these and you pay the same tax twice, then wait months for it back.",
    side: "personal",
  },
  {
    key: "life",
    label: "Life changes",
    blurb: "Things that change the math but never show up as a form.",
    side: "personal",
  },
  {
    key: "carryforward",
    label: "Carried over from before",
    blurb: "Leftovers from prior years that only get used if someone remembers them.",
    side: "personal",
  },
];

/** What the books can tell us about the year, used to sort the list. */
export type ChecklistSignals = {
  year: number;
  wages: number;
  businessIncome: number;
  businessNetProfit: number;
  rentalIncome: number;
  rentalPropertyCount: number;
  interestDividends: number;
  investmentHoldingCount: number;
  /** Disability and paid-leave money the books saw this year. */
  disabilityIncome: number;
  hsaContribution: number;
  propertyTaxes: number;
  charitableGifts: number;
  mortgageInterestCandidates: number;
  federalEstimatedPaid: number;
  stateEstimatedPaid: number;
  /** Contractors paid $600 or more — one 1099-NEC each. */
  contractorsToFile: number;
  /** Of those, how many have no W-9 on file yet. */
  contractorsMissingW9: number;
  vehicleCount: number;
  mortgageCount: number;
  studentLoanCount: number;
  businessLoanCount: number;
};

export const emptySignals = (year: number): ChecklistSignals => ({
  year,
  wages: 0,
  businessIncome: 0,
  businessNetProfit: 0,
  rentalIncome: 0,
  rentalPropertyCount: 0,
  interestDividends: 0,
  investmentHoldingCount: 0,
  disabilityIncome: 0,
  hsaContribution: 0,
  propertyTaxes: 0,
  charitableGifts: 0,
  mortgageInterestCandidates: 0,
  federalEstimatedPaid: 0,
  stateEstimatedPaid: 0,
  contractorsToFile: 0,
  contractorsMissingW9: 0,
  vehicleCount: 0,
  mortgageCount: 0,
  studentLoanCount: 0,
  businessLoanCount: 0,
});

export type ChecklistItem = {
  key: string;
  section: ChecklistSectionKey;
  /** Plain-words name. No form numbers in the title unless that IS the name. */
  title: string;
  /** What the thing actually is, for someone who doesn't do this for a living. */
  what: string;
  /** Why the CPA can't finish without it. */
  why: string;
  /** Where to go get it. */
  where?: string;
  /** A page in this app that already has the number or the file. */
  link?: { href: string; label: string };
  /**
   * true  → the books say this is yours
   * false → the books show nothing, so it probably isn't
   * null  → the books can't know either way
   */
  applies: (s: ChecklistSignals) => boolean | null;
  /** One line of proof from the books. */
  evidence?: (s: ChecklistSignals) => string | null;
  /**
   * Don't type this into the app — hand it to the CPA directly. Bank numbers,
   * SSNs and the like have no business sitting in a notes field.
   */
  sensitive?: boolean;
  /**
   * Overrides the section's side for the handful of lines that sit in a
   * personal section but are really the gym's — a Stripe 1099-K is the gym's
   * card volume no matter which form it lands on.
   */
  side?: TaxSide;
};

const money = (n: number) =>
  `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;

/** Yes when the books show it, "only you know" when they're silent. */
const seenOrUnknown = (n: number) => (n > 0 ? true : null);

export const CHECKLIST_ITEMS: ChecklistItem[] = [
  // ── Start here ────────────────────────────────────────────────────────────
  {
    key: "prior-return",
    section: "basics",
    title: "Last year's tax return — the whole thing",
    what: "Every page of the federal and California returns you filed last year, including the schedules at the back.",
    why: "It's the CPA's starting point. Carryovers, depreciation, and last year's numbers all come off it, and it's what the safe-harbor rule is measured against.",
    where: "Your CPA's client portal, or the PDF you signed. If it's gone, an IRS transcript is the backup.",
    link: { href: "/personal/tax?tab=cpa", label: "Upload it in CPA Prep" },
    applies: () => true,
  },
  {
    key: "identity",
    section: "basics",
    title: "Names, Social Security numbers, and birthdates",
    what: "Full legal name, SSN, and date of birth for everyone who goes on the return.",
    why: "The IRS rejects a return where a name and SSN don't match their records — it bounces before anyone even looks at the numbers.",
    where: "Give these to the CPA directly. Don't type them into this app or email them.",
    applies: () => true,
    sensitive: true,
  },
  {
    key: "bank-details",
    section: "basics",
    title: "Bank account for the refund or the payment",
    what: "The routing and account number for wherever a refund should land, or whatever a balance due should come out of.",
    why: "Direct deposit takes weeks off a refund, and a wrong digit sends it to a stranger.",
    where: "Give these to the CPA directly — never store them here.",
    applies: () => true,
    sensitive: true,
  },
  {
    key: "irs-transcript",
    section: "basics",
    title: "IRS wage and account transcript",
    what: "A free IRS printout of every form filed under your SSN, plus what you've paid and what you owe.",
    why: "It catches income you forgot about and payments the IRS says it never got — both of which turn into a letter later if nobody looks.",
    where: "irs.gov/individuals/get-transcript. California's is at ftb.ca.gov.",
    link: { href: "/personal/tax?tab=history", label: "Read a transcript here" },
    applies: () => true,
  },
  {
    key: "irs-notices",
    section: "basics",
    title: "Any letters from the IRS or the FTB",
    what: "Every notice that came in the mail this year, even the ones that looked like junk.",
    why: "A notice usually means an open item — a missing payment, an adjustment, or a deadline. The CPA has to clear it before filing on top of it.",
    applies: () => null,
  },
  {
    key: "engagement",
    section: "basics",
    title: "Signed engagement letter and e-file authorization",
    what: "The CPA's contract, plus the 8879 form that lets them push the button.",
    why: "They legally can't e-file without the signed authorization, so it's the last thing that holds up an otherwise finished return.",
    applies: () => true,
  },

  // ── Money that came in ────────────────────────────────────────────────────
  {
    key: "w2",
    section: "income",
    title: "W-2 from your job",
    what: "The year-end form from the employer showing wages and everything withheld.",
    why: "It's the wage number and the withholding number, and the IRS already has a copy — they'll match it line for line.",
    where: "Employer's payroll portal, usually up by the end of January.",
    link: { href: "/personal/paychecks", label: "Paychecks on file" },
    applies: (s) => s.wages > 0,
    evidence: (s) => (s.wages > 0 ? `Books show ${money(s.wages)} of wages` : null),
  },
  {
    key: "final-paystub",
    section: "income",
    title: "The last paystub of the year",
    what: "The December stub with year-to-date totals on it.",
    why: "It's the cross-check on the W-2, and it breaks out things the W-2 buries — HSA, retirement, disability withholding.",
    link: { href: "/personal/paychecks", label: "Paychecks" },
    applies: (s) => s.wages > 0,
  },
  {
    key: "1099-nec-received",
    section: "income",
    title: "1099-NEC or 1099-MISC you received",
    what: "Forms from anyone who paid you as a contractor rather than an employee.",
    why: "This income has no tax withheld, so it's usually where a surprise bill comes from.",
    applies: () => null,
  },
  {
    key: "1099-k",
    side: "business",
    section: "income",
    title: "1099-K from payment processors",
    what: "The year-end form from Stripe, PayPal, Venmo-for-business, and the like.",
    why: "It reports gross card volume before fees and refunds. If the return doesn't reconcile to it, the IRS assumes you underreported.",
    link: { href: "/business/stripe", label: "Stripe activity" },
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
  {
    key: "1099-int-div",
    section: "income",
    title: "1099-INT and 1099-DIV from banks and brokers",
    what: "Interest earned on savings, and dividends from investments.",
    why: "Small amounts still have to be reported, and the IRS matches every one of these automatically.",
    applies: (s) => seenOrUnknown(s.interestDividends),
    evidence: (s) =>
      s.interestDividends > 0
        ? `Books show ${money(s.interestDividends)} of interest and dividends`
        : null,
  },
  {
    key: "1099-b",
    section: "income",
    title: "1099-B — anything you sold in a brokerage account",
    what: "The form listing every stock, fund, or crypto sale, plus what you originally paid.",
    why: "Without the cost basis the IRS treats the whole sale price as profit, which can be wildly wrong in your favor's opposite direction.",
    applies: (s) => (s.investmentHoldingCount > 0 ? true : null),
    evidence: (s) =>
      s.investmentHoldingCount > 0
        ? `${s.investmentHoldingCount} investment holding${s.investmentHoldingCount === 1 ? "" : "s"} tracked`
        : null,
  },
  {
    key: "1099-r",
    section: "income",
    title: "1099-R — money taken out of a retirement account",
    what: "Any withdrawal, rollover, or distribution from a 401(k) or IRA.",
    why: "A rollover isn't taxable but looks identical to a withdrawal on paper. Miss the paperwork and you get taxed plus a 10% penalty on money you never actually spent.",
    applies: () => null,
  },
  {
    key: "disability-income",
    section: "income",
    title: "Disability and leave payments",
    what: "Statements from Lincoln Financial and California EDD for anything paid out during the year.",
    why: "Some of it is taxable and some isn't, depending on who paid the premium — the CPA can't guess, they need the statements.",
    link: { href: "/personal/disability", label: "Disability records" },
    applies: (s) => (s.disabilityIncome > 0 ? true : null),
    evidence: (s) =>
      s.disabilityIncome > 0
        ? `${money(s.disabilityIncome)} of disability and leave payments on the books`
        : null,
  },
  {
    key: "1099-g",
    section: "income",
    title: "1099-G — unemployment or a state refund",
    what: "Sent by the state if you collected unemployment or got a California refund last year.",
    why: "A state refund can be taxable federally if you itemized the year before. It's a small number that triggers a letter when it's missing.",
    applies: () => null,
  },
  {
    key: "k1",
    section: "income",
    title: "K-1s from any partnership or S-corp",
    what: "The form an entity sends each owner showing their share of the profit.",
    why: "Nothing can be finalized until every K-1 lands, and they're famous for arriving in September.",
    applies: () => null,
  },
  {
    key: "other-income",
    section: "income",
    title: "Income with no form behind it",
    what: "Cash, private training paid directly, side work, gambling, a lawsuit settlement — anything real that never generated a form.",
    why: "It's still income. Telling the CPA up front is a bookkeeping conversation; having them find it later is a different kind of conversation.",
    applies: () => null,
  },

  // ── The gym ───────────────────────────────────────────────────────────────
  {
    key: "biz-pnl",
    section: "business",
    title: "Profit and loss for the year",
    what: "Income and expenses for the business, January through December.",
    why: "It's the backbone of the business return — every other business item is a footnote to this.",
    link: { href: "/business/reports", label: "Business reports" },
    applies: (s) => (s.businessIncome !== 0 || s.businessNetProfit !== 0 ? true : null),
    evidence: (s) =>
      s.businessIncome > 0
        ? `Books show ${money(s.businessIncome)} in, ${money(s.businessNetProfit)} net`
        : null,
  },
  {
    key: "biz-balance-sheet",
    section: "business",
    title: "Balance sheet as of December 31",
    what: "What the business owns and owes on the last day of the year.",
    why: "The business return has a balance sheet section, and the CPA reconciles it against last year's to catch anything that walked off the books.",
    link: { href: "/business/reports/balance-sheet", label: "Balance sheet" },
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
  {
    key: "biz-schedule-c-map",
    section: "business",
    title: "Expenses grouped the way the tax form wants them",
    what: "Your categories mapped onto the actual lines of the tax return.",
    why: "Saves the CPA hours of guessing which of your buckets is 'supplies' versus 'equipment' — and the guess is usually the expensive one.",
    link: { href: "/business/reports/schedule-c", label: "Schedule C mapping" },
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
  {
    key: "biz-year-end-statements",
    section: "business",
    title: "December bank and credit card statements",
    what: "The last statement of the year for every business account and card.",
    why: "It's how the CPA proves the year-end cash balance is real instead of taking the books' word for it.",
    link: { href: "/business/accounts", label: "Business accounts" },
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
  {
    key: "biz-1099-filed",
    section: "business",
    title: "1099-NECs for the contractors you paid",
    what: "One form for every non-employee paid $600 or more, due to them and the IRS by January 31.",
    why: "Late filing is a per-form penalty, and a contractor payment with no 1099 behind it is the first deduction an auditor throws out.",
    link: { href: "/business/reports/1099", label: "1099 summary" },
    applies: (s) => (s.contractorsToFile > 0 ? true : null),
    evidence: (s) =>
      s.contractorsToFile > 0
        ? `${s.contractorsToFile} contractor${s.contractorsToFile === 1 ? "" : "s"} over $600` +
          (s.contractorsMissingW9 > 0 ? ` · ${s.contractorsMissingW9} still missing a W-9` : "")
        : null,
  },
  {
    key: "biz-w9s",
    section: "business",
    title: "A W-9 from every contractor",
    what: "The one-page form with their legal name, address, and tax ID.",
    why: "You can't issue a correct 1099 without it, and chasing someone for a W-9 in January never works.",
    link: { href: "/business/contractors", label: "Contractors" },
    applies: (s) => (s.contractorsMissingW9 > 0 ? true : s.contractorsToFile > 0 ? true : null),
    evidence: (s) =>
      s.contractorsMissingW9 > 0
        ? `${s.contractorsMissingW9} contractor${s.contractorsMissingW9 === 1 ? "" : "s"} with no W-9 on file`
        : null,
  },
  {
    key: "biz-payroll",
    section: "business",
    title: "Payroll filings if anyone was on W-2",
    what: "The quarterly 941s, the state DE-9s, and copies of any W-2s the business issued.",
    why: "Payroll is filed separately during the year, and the totals have to tie to the wage deduction on the return.",
    applies: () => null,
  },
  {
    key: "biz-assets",
    section: "business",
    title: "Anything big the business bought",
    what: "Receipts for equipment, build-out, or gear over roughly $2,500 — with the date it was first used.",
    why: "Big purchases get written off over several years rather than all at once, and the CPA needs the date and the price to set that up.",
    applies: () => null,
  },
  {
    key: "biz-assets-sold",
    section: "business",
    title: "Anything the business sold or scrapped",
    what: "Equipment sold, traded, or thrown out during the year.",
    why: "It has to come off the depreciation schedule, and there's often a gain or loss attached that nobody expects.",
    applies: () => null,
  },
  {
    key: "biz-vehicle",
    section: "business",
    title: "Vehicle miles and costs",
    what: "Business miles driven, total miles on the car, and either a mileage log or the year's actual gas, insurance, and repair costs.",
    why: "You pick whichever method deducts more, but the choice needs both sets of numbers — and a mileage log is the single most-audited item on a small business return.",
    link: { href: "/personal/vehicles", label: "Vehicles" },
    applies: (s) => (s.vehicleCount > 0 ? true : null),
    evidence: (s) =>
      s.vehicleCount > 0 ? `${s.vehicleCount} vehicle${s.vehicleCount === 1 ? "" : "s"} tracked` : null,
  },
  {
    key: "biz-home-office",
    section: "business",
    title: "Home office square footage",
    what: "The square feet used only for work, and the total square feet of the house.",
    why: "It's the ratio that decides how much of the mortgage, utilities, and insurance the business can deduct.",
    applies: () => null,
  },
  {
    key: "biz-loans",
    section: "business",
    title: "Business loan statements and year-end balances",
    what: "December statements for every business loan and line of credit.",
    why: "Only the interest is deductible, not the payment — the CPA needs the split, and the balance for the balance sheet.",
    link: { href: "/business/debt", label: "Business debt" },
    applies: (s) => (s.businessLoanCount > 0 ? true : null),
    evidence: (s) =>
      s.businessLoanCount > 0
        ? `${s.businessLoanCount} business loan${s.businessLoanCount === 1 ? "" : "s"} tracked`
        : null,
  },
  {
    key: "biz-owner-money",
    section: "business",
    title: "Money you put in and money you took out",
    what: "Everything you personally lent or contributed to the business, and everything you drew back out.",
    why: "A loan, a contribution, and a draw are three different things on the return with three different outcomes. Getting it wrong is the most common way an owner overpays.",
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
  {
    key: "biz-entity-docs",
    section: "business",
    title: "Entity paperwork",
    what: "The LLC filing, the EIN letter, the operating agreement, and any S-corp election that was filed.",
    why: "It decides which return gets filed at all. A CPA who's new to you can't start without knowing what the entity actually is.",
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
  {
    key: "biz-state-filings",
    section: "business",
    title: "California and city filings",
    what: "The $800 franchise tax, the LLC fee, city business license, and any sales tax returns.",
    why: "These are separate from the income tax return and have their own deadlines and penalties.",
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
  {
    key: "biz-inventory",
    section: "business",
    title: "Merch on the shelf at December 31",
    what: "What retail stock was left over, valued at what you paid for it.",
    why: "Unsold inventory isn't an expense yet. Deducting it early is a real audit adjustment.",
    applies: () => null,
  },

  // ── The rental property ───────────────────────────────────────────────────
  {
    key: "rental-income",
    section: "rental",
    title: "Rent collected for the year",
    what: "Total rent received per property, including anything a tenant paid late or in advance.",
    why: "It's the top line of the rental schedule, and it's the number most likely to be short because rent lands in several accounts.",
    applies: (s) => (s.rentalIncome > 0 || s.rentalPropertyCount > 0 ? true : null),
    evidence: (s) => (s.rentalIncome > 0 ? `Books show ${money(s.rentalIncome)} of rent` : null),
  },
  {
    key: "rental-expenses",
    section: "rental",
    title: "What you spent on the property",
    what: "Repairs, insurance, HOA, management fees, utilities, and travel to the place.",
    why: "These come straight off the rent. Left out, you pay tax on money you never kept.",
    applies: (s) => (s.rentalPropertyCount > 0 ? true : null),
  },
  {
    key: "rental-1098",
    section: "rental",
    title: "Mortgage interest statement for the rental",
    what: "The 1098 from the lender on the rental's loan — a different form from the one on your house.",
    why: "Rental mortgage interest is deducted in a completely different place than home mortgage interest, and mixing them up changes the answer.",
    applies: (s) => (s.rentalPropertyCount > 0 ? true : null),
  },
  {
    key: "rental-improvements",
    section: "rental",
    title: "Big work done on the place",
    what: "A new roof, new HVAC, a remodel — anything beyond a normal repair, with dates and amounts.",
    why: "A repair is deducted now; an improvement is spread over decades. The CPA has to sort each one, and only you know what the work actually was.",
    applies: () => null,
  },
  {
    key: "rental-depreciation",
    section: "rental",
    title: "The depreciation schedule from last year's return",
    what: "The page listing the property's original cost, the date it was first rented, and what's been written off so far.",
    why: "Depreciation has to continue exactly where it left off. Restarting it is an error the IRS will eventually notice, and it follows you until you sell.",
    applies: (s) => (s.rentalPropertyCount > 0 ? true : null),
  },
  {
    key: "rental-usage",
    section: "rental",
    title: "Days rented versus days you used it",
    what: "How many days the place was rented out, and how many days family or friends stayed there.",
    why: "Personal use above a threshold cuts the deductions down hard. It's a question the CPA is required to ask.",
    applies: (s) => (s.rentalPropertyCount > 0 ? true : null),
  },

  // ── Things that lower the bill ────────────────────────────────────────────
  {
    key: "home-1098",
    section: "deductions",
    title: "Mortgage interest statement for your home",
    what: "The 1098 from the lender showing interest paid, plus any property tax they paid out of escrow.",
    why: "Usually the largest single deduction on a personal return.",
    applies: (s) => (s.mortgageCount > 0 || s.mortgageInterestCandidates > 0 ? true : null),
    evidence: (s) =>
      s.mortgageInterestCandidates > 0
        ? `Books show ${money(s.mortgageInterestCandidates)} of interest to confirm`
        : null,
  },
  {
    key: "property-tax",
    section: "deductions",
    title: "Property tax bills",
    what: "Both installments of the county property tax, for every property you own.",
    why: "Deductible, but capped when combined with state income tax — the CPA needs the real number to work out where the cap bites.",
    applies: (s) => seenOrUnknown(s.propertyTaxes),
    evidence: (s) => (s.propertyTaxes > 0 ? `Books show ${money(s.propertyTaxes)} paid` : null),
  },
  {
    key: "charity",
    section: "deductions",
    title: "Charitable donation receipts",
    what: "Acknowledgment letters for cash gifts, and a list of anything donated that wasn't money.",
    why: "Anything over $250 needs a letter from the charity. Without it the deduction is disallowed outright, no matter how real it was.",
    applies: (s) => seenOrUnknown(s.charitableGifts),
    evidence: (s) => (s.charitableGifts > 0 ? `Books show ${money(s.charitableGifts)} given` : null),
  },
  {
    key: "hsa",
    section: "deductions",
    title: "HSA contributions and withdrawals",
    what: "The 5498-SA showing what went in and the 1099-SA showing what came out.",
    why: "Money in is a deduction; money out is tax-free only if it went to medical costs. Both forms are needed to show that.",
    applies: (s) => seenOrUnknown(s.hsaContribution),
    evidence: (s) => (s.hsaContribution > 0 ? `Books show ${money(s.hsaContribution)} contributed` : null),
  },
  {
    key: "retirement-contrib",
    section: "deductions",
    title: "Retirement contributions outside of work",
    what: "Anything paid into an IRA, SEP, or solo 401(k) — with the date each one was made.",
    why: "Some of these can still be made after the year ends and counted backwards, which is one of the few levers left at filing time.",
    applies: () => null,
  },
  {
    key: "medical",
    section: "deductions",
    title: "Out-of-pocket medical costs",
    what: "What you actually paid for doctors, dentists, prescriptions, and health insurance premiums.",
    why: "Only counts above a percentage of income, so it usually only matters in a heavy year — but a heavy year is exactly when nobody has the receipts.",
    applies: () => null,
  },
  {
    key: "student-loan",
    section: "deductions",
    title: "Student loan interest",
    what: "The 1098-E from the loan servicer.",
    why: "It's a deduction you get even without itemizing, so it's pure downside to leave out.",
    applies: (s) => (s.studentLoanCount > 0 ? true : null),
  },
  {
    key: "childcare",
    section: "deductions",
    title: "Childcare and camp costs",
    what: "What you paid, plus the provider's name, address, and tax ID.",
    why: "It's a credit, which comes straight off the tax rather than off the income — but the provider's tax ID is required and is a pain to get later.",
    applies: () => null,
  },
  {
    key: "education",
    section: "deductions",
    title: "Tuition statements",
    what: "The 1098-T from any school, plus receipts for books and required supplies.",
    why: "Education credits are worth real money and the school's form on its own is often wrong about what was actually paid.",
    applies: () => null,
  },
  {
    key: "energy-ev",
    section: "deductions",
    title: "Solar, home energy, or electric vehicle purchases",
    what: "The invoice and the manufacturer's or installer's credit certificate.",
    why: "These credits come off the tax dollar for dollar, and each one has its own paperwork requirement.",
    applies: () => null,
  },
  {
    key: "1095",
    section: "deductions",
    title: "Health insurance form 1095-A",
    what: "Only if coverage came through the Covered California marketplace.",
    why: "The return literally cannot be e-filed without it when it applies — it gets rejected on submission.",
    applies: () => null,
  },
  {
    key: "state-taxes-paid",
    section: "deductions",
    title: "State income tax actually paid during the year",
    what: "California withholding plus any state estimated payments, including the one paid in January for last year.",
    why: "It's deductible in the year you paid it, not the year it was for — which is why it gets counted in the wrong year so often.",
    applies: () => true,
  },

  // ── Tax already paid ──────────────────────────────────────────────────────
  {
    key: "fed-estimates",
    section: "payments",
    title: "Federal estimated payments — amounts and dates",
    what: "Every quarterly payment sent to the IRS, with the exact date each one cleared.",
    why: "The penalty is calculated quarter by quarter. Right total, wrong dates still means a penalty.",
    link: { href: "/personal/tax?tab=planner", label: "Payments the books found" },
    applies: (s) => seenOrUnknown(s.federalEstimatedPaid),
    evidence: (s) =>
      s.federalEstimatedPaid > 0 ? `Books found ${money(s.federalEstimatedPaid)} paid to the IRS` : null,
  },
  {
    key: "state-estimates",
    section: "payments",
    title: "California estimated payments — amounts and dates",
    what: "Same thing for the Franchise Tax Board.",
    why: "California's required quarterly percentages are different from the federal ones, so the dates matter even more.",
    applies: (s) => seenOrUnknown(s.stateEstimatedPaid),
    evidence: (s) =>
      s.stateEstimatedPaid > 0 ? `Books found ${money(s.stateEstimatedPaid)} paid to the FTB` : null,
  },
  {
    key: "overpayment-applied",
    section: "payments",
    title: "Last year's refund that you rolled forward",
    what: "Any overpayment you chose to apply to this year instead of taking as a refund.",
    why: "It counts as a payment made on day one of the year, and it's invisible unless someone reads last year's return.",
    applies: () => true,
  },
  {
    key: "extension-payment",
    section: "payments",
    title: "Anything paid with an extension",
    what: "Money sent in April alongside the extension request.",
    why: "An extension buys time to file, not time to pay. If this payment is missed on the return, you get billed for it twice.",
    applies: () => null,
  },

  // ── Life changes ──────────────────────────────────────────────────────────
  {
    key: "filing-status",
    section: "life",
    title: "Your marital status on December 31",
    what: "Married, separated, or divorced as of the last day of the year — and the date of any decree or separation agreement.",
    why: "December 31 decides the filing status for the whole year. It's the single biggest lever on the bill, and there's a real fork between joint and separate here.",
    link: { href: "/global/tax", label: "Compare joint vs separate" },
    applies: () => true,
  },
  {
    key: "dependents",
    section: "life",
    title: "Who claims the kids",
    what: "Names, SSNs, and birthdates, plus whatever the agreement says about who claims whom.",
    why: "Two people claiming the same child means both returns get frozen and someone has to prove it. Sorting it up front avoids months of that.",
    applies: () => null,
    sensitive: true,
  },
  {
    key: "support-payments",
    section: "life",
    title: "Spousal or child support paid or received",
    what: "Amounts, plus the date the agreement was signed.",
    why: "Agreements signed in 2019 or later are treated completely differently from older ones. The date changes whether any of it is deductible at all.",
    applies: () => null,
  },
  {
    key: "property-transfers",
    section: "life",
    title: "Property or accounts split in the divorce",
    what: "Anything transferred between the two of you — house, retirement accounts, business interest, vehicles.",
    why: "Most of it moves tax-free but carries its original cost basis with it. That basis has to be recorded now or it's lost forever.",
    applies: () => null,
  },
  {
    key: "home-sale",
    section: "life",
    title: "A house bought, sold, or refinanced",
    what: "The closing statement — the itemized page from escrow.",
    why: "It's the one document with every deductible item from the deal on it, and nobody can reconstruct it later.",
    applies: () => null,
  },
  {
    key: "residency",
    section: "life",
    title: "Moves or work in another state",
    what: "Dates you moved, and any state other than California you earned money in.",
    why: "It can mean a second state return, and states are aggressive about claiming you never really left.",
    applies: () => null,
  },
  {
    key: "foreign-accounts",
    section: "life",
    title: "Any account or asset outside the US",
    what: "Foreign bank accounts, foreign property, foreign income.",
    why: "The reporting penalties here are severe and start at $10,000 even when no tax is owed. It's a yes/no question worth answering out loud.",
    applies: () => null,
  },

  // ── Carried over from before ──────────────────────────────────────────────
  {
    key: "capital-loss-carryover",
    section: "carryforward",
    title: "Leftover investment losses",
    what: "Losses from prior years that were bigger than the annual limit and got carried forward.",
    why: "They keep offsetting future gains until they run out. If nobody carries them over, they're just gone.",
    applies: () => null,
  },
  {
    key: "nol-carryover",
    side: "business",
    section: "carryforward",
    title: "Prior-year business losses",
    what: "A year where the business lost more than everything else earned.",
    why: "That loss can shelter this year's profit. It only works if it's tracked from return to return.",
    applies: () => null,
  },
  {
    key: "passive-loss-carryover",
    section: "carryforward",
    title: "Suspended rental losses",
    what: "Rental losses that were too big to use in the year they happened.",
    why: "They sit parked until there's rental income to absorb them, or until you sell the property. Easy to lose track of, worth real money.",
    applies: (s) => (s.rentalPropertyCount > 0 ? true : null),
  },
  {
    key: "depreciation-schedules",
    section: "carryforward",
    title: "Depreciation schedules for everything",
    what: "The pages from last year's return listing every asset still being written off, business and rental.",
    why: "Without them the CPA has to rebuild the history from scratch, and the rebuild is usually wrong.",
    applies: () => true,
  },
  {
    key: "basis",
    side: "business",
    section: "carryforward",
    title: "Your basis in the business",
    what: "A running tally of what you've put in, taken out, and been allocated in profit or loss.",
    why: "It caps how much loss you're allowed to deduct and decides what's taxable when you take money out. It's tracked nowhere except across returns.",
    applies: (s) => (s.businessIncome > 0 ? true : null),
  },
];

export const ITEMS_BY_KEY = new Map(CHECKLIST_ITEMS.map((i) => [i.key, i]));

const SECTION_SIDE = new Map(CHECKLIST_SECTIONS.map((s) => [s.key, s.side]));

/** Which half of the list a section belongs to. */
export function sideForSection(section: ChecklistSectionKey): TaxSide {
  return SECTION_SIDE.get(section) ?? "personal";
}

/** A line's side: its own override if it has one, otherwise its section's. */
export function sideForItem(line: { section: ChecklistSectionKey; side?: TaxSide }): TaxSide {
  return line.side ?? sideForSection(line.section);
}

/** Sort within a section: books say yes, then unknown, then probably-not. */
export function appliesRank(v: boolean | null): number {
  return v === true ? 0 : v === null ? 1 : 2;
}
