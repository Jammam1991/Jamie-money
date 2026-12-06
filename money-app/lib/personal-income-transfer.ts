// What counts as INCOME, and what is just money moving between Chris's own
// accounts, on the Personal side. One copy, so the home page, its totals
// (lib/personal-totals.ts) and Reports can't drift apart again.
//
// They did: Reports kept an older rule with no credit-card check, no
// "Transfer from …" payee check and no Jamie-gift carve-out. A $4,000
// "Payment Received" on a card that Plaid tagged "Income" was dropped on the
// home page but counted as $4,000 of income on Reports.

import {
  isTransferCategory,
  isReturnedItemPayee,
  isTransferLikePayee,
} from "@/lib/transfer-classify";
import { isPrincipalCategory } from "@/lib/period-interest";

/** Fallback income patterns for categories not in the income_categories table. */
export const PERSONAL_INCOME_PATTERNS: readonly RegExp[] = [
  /\bincome\b/i,
  /paycheck|payroll/i,
  /\bsalary\b/i,
  /\bwages?\b/i,
  /\bgifts?\b/i,
  /dividend/i,
  /\bbonus\b/i,
  /social\s+security/i,
  /tax\s+refund/i,
  /rental\s+income/i,
];

/** "Gifts:Jamie Gift" is money Chris gave; a credit there is that gift refunded. */
export const isJamieGiftCategory = (category: string | null | undefined): boolean =>
  !!category && /gifts?.*jamie/i.test(category);

/** Income test: the explicit income_categories list first, then the patterns. */
export function makeIsIncomeCategory(
  explicitIncomeCategories: ReadonlySet<string>,
): (category: string | null) => boolean {
  return (category) => {
    if (!category || category === "NA") return false;
    if (explicitIncomeCategories.has(category)) return true;
    if (isJamieGiftCategory(category)) return false;
    return PERSONAL_INCOME_PATTERNS.some((p) => p.test(category));
  };
}

/**
 * Interest is a cost even when its category names the loan it paid
 * ("…:Loan Interest:Fathers Loan"), so an account-name match must not turn it
 * into a transfer. Principal is balance movement, even under "Debt & Interest".
 */
export const isInterestCostCategory = (category: string | null): boolean =>
  !!category && /\binterest\b/i.test(category) && !isPrincipalCategory(category);

export type TransferTestRow = {
  category: string | null;
  payee: string | null;
  amount: number;
  plaid_account_id?: string | number | null;
  is_transfer?: boolean | null;
};

/**
 * True when a row is money moving between Chris's own accounts (or a returned
 * item), not income or spending.
 *
 * `isAccountNameCategory` is passed in because each page knows its own list of
 * account names. `creditCardPlaidAccountIds`: a positive amount on a card is a
 * payment against the balance, never income, even if Plaid tags it "Income".
 */
export function makeIsPersonalTransfer(opts: {
  isIncomeCategory: (category: string | null) => boolean;
  isAccountNameCategory: (category: string | null) => boolean;
  creditCardPlaidAccountIds?: ReadonlySet<string> | null;
}): (t: TransferTestRow) => boolean {
  const { isIncomeCategory, isAccountNameCategory, creditCardPlaidAccountIds } = opts;
  return (t) =>
    t.is_transfer === true ||
    (!isInterestCostCategory(t.category) &&
      (isTransferCategory(t.category) ||
        isAccountNameCategory(t.category) ||
        isReturnedItemPayee(t.payee) ||
        isTransferLikePayee(t.payee) ||
        (t.amount > 0 &&
          t.plaid_account_id != null &&
          !!creditCardPlaidAccountIds?.has(String(t.plaid_account_id)) &&
          isIncomeCategory(t.category))));
}
