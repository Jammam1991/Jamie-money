/**
 * Turning a year's books into a set of tax inputs.
 *
 * Lifted out of the Global Tax Center page so more than one caller can build
 * the same starting point: the page uses it to seed a year's baseline
 * scenario on first visit, and `/api/tax-center/export` uses it to answer for
 * a year Chris never opened that page for — otherwise jamie-money's Tax
 * Center has nothing to show for that year but a refund total.
 */

import { annualizeActuals } from "@/lib/tax-actuals";
import { emptyGlobalInputs, splitBusinessProfit, type GlobalTaxInputs } from "@/lib/tax-filing-compare";

/**
 * Chris confirmed 08/23/2026: the gym's LLC is still legally Jamie's — he
 * acquired the operations 11/27/2024, but the entity paperwork never moved.
 * Schedule C is a one-owner form, so the default has to pick someone; this is
 * the answer he actually gave, not a guess. Callers who know differently for a
 * given year still pass their own `ownerSharePctA`.
 */
export const GYM_OWNER_SHARE_PCT_A = 0;

/**
 * The baseline: everything the ledger knows goes on Chris's side, because the
 * app only tracks his income. The second column starts empty on purpose — it's
 * the "what if Jamie earns X" lever, and inventing a number there would quietly
 * change every comparison on the page.
 *
 * BUSINESS PROFIT IS THE EXCEPTION. It is split by `ownerSharePctA` rather than
 * assumed, because Schedule C is a one-owner form and the ledger cannot see
 * whose name is on the entity. A caller that knows the answer passes it; the
 * default is `GYM_OWNER_SHARE_PCT_A`, above.
 */
export function seedFromBooks(
  year: number,
  annualized: ReturnType<typeof annualizeActuals>,
  prior: { federalTax: number; stateTax: number; agi: number },
  ownerSharePctA = GYM_OWNER_SHARE_PCT_A
): GlobalTaxInputs {
  const base = emptyGlobalInputs(year, "Chris", "Jamie");
  const profit = splitBusinessProfit(annualized.businessNetProfit, ownerSharePctA);
  return {
    ...base,
    businessProfitFromBooks: Math.round(annualized.businessNetProfit),
    businessOwnerSharePctA: ownerSharePctA,
    b: { ...base.b, businessNetProfit: profit.b },
    priorYearFederalTax: Math.round(prior.federalTax),
    priorYearStateTax: Math.round(prior.stateTax),
    priorYearAgi: Math.round(prior.agi),
    a: {
      ...base.a,
      w2Wages: Math.round(annualized.w2Wages),
      businessNetProfit: profit.a,
      // Gross rent — the same caveat the personal planner flags.
      rentalNetIncome: Math.round(annualized.rentalIncomeGross),
      interestDividends: Math.round(annualized.interestDividends),
      hsaContribution: Math.round(annualized.hsaContribution),
      propertyTaxes: Math.round(annualized.propertyTaxes),
      charitableGifts: Math.round(annualized.charitableGifts),
      federalWithheld: Math.round(annualized.federalWithheld),
      stateWithheld: Math.round(annualized.stateWithheld),
      federalEstimatedPaid: Math.round(annualized.federalEstimatedPaid),
      stateEstimatedPaid: Math.round(annualized.stateEstimatedPaid),
    },
  };
}
