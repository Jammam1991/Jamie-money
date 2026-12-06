/**
 * Shared "operational vs. everything" ledger-line test.
 *
 * Both the Business Overview (`/business`, `?view=all`) and the Business P&L
 * Budget (`/business/budget`, `?ops=operational`) offer an All / Operational
 * toggle. They MUST agree on what "operational" means, otherwise the same month
 * reads two different Operating Profits on two pages — so the rules live here.
 */

export type OperationalLine = { classification: string; account_path: string };

/**
 * "Other Income" = income-classified lines that aren't operational gym revenue —
 * e.g. the TM Community Grant forgiveness booked to a "Grant Forgiveness"
 * account. Kept OUT of Revenue so the Revenue line reflects real gym
 * performance, but still flows into the bottom-line Net Profit.
 */
export const otherIncomeRe = /grant|forgiv/i;

export const isOtherIncome = (path: string) => otherIncomeRe.test(path);

/**
 * A ledger line is non-operational "Other Income" when it carries the dedicated
 * `other_income` classification, or is a legacy `income` line still booked to a
 * grant/forgiveness account (pre-`other_income` migration).
 */
export const isOtherIncomeLine = (l: OperationalLine) =>
  l.classification === "other_income" ||
  (l.classification === "income" && isOtherIncome(l.account_path));

/**
 * The "Taxes paid" expense tree (income/property tax payments — not day-to-day
 * gym costs). Anchored to the START of the path so operational trees like
 * "Payroll expenses:Taxes" or "Travel:Taxis or shared rides" never match.
 */
export const nonOpExpenseRe = /^taxes paid/i;

/**
 * Non-operational = grant/forgiveness income, `other_expense` lines
 * (depreciation), and the "Taxes paid" expense tree. The page-level toggle drops
 * these before any aggregation so a whole page filters at once.
 */
export const isNonOperationalLine = (l: OperationalLine) =>
  isOtherIncomeLine(l) ||
  l.classification === "other_expense" ||
  (l.classification === "expense" && nonOpExpenseRe.test(l.account_path));
