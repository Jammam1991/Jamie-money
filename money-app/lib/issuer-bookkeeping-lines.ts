// Issuer bookkeeping lines that look like transactions but aren't.
//
// Card issuers print entries for moving an existing balance between their own
// internal buckets. No money changes hands, the cardholder's total owed is
// unchanged, and the underlying purchase is already on the statement as its own
// line. Booking one of these creates a phantom credit (or a phantom charge)
// that silently cancels out a real expense.
//
// Two families are known, both found in production:
//
//   * **Installment plans** — U.S. Bank "ExtendPay". Moving a purchase into a
//     fixed-payment plan prints a CREDIT for the full purchase amount
//     ("ExtendPay 1 - Plan - Nexo Insurance Serv CR  $804.60") and repeats the
//     plan in the "Fixed Payment Programs Summary" table. On 0860, Dec 2025
//     this wiped $804.60 of liability insurance before the guard existed.
//
//   * **Balance redistribution** — Amex "ADJ REDIST". The card shuffles a
//     balance between its purchase and cash-advance buckets and prints BOTH
//     legs ("DR ADJ REDIST PURCH PRIN" −$876.03 and "ADJ REDIST CASH ADV BAL"
//     +$876.03, 3001, 07/21/2026). The pair nets to zero, so the damage isn't a
//     wrong total — it's two fictitious rows in the register that have to be
//     explained away every time the card is reconciled.
//
// Matched against the description text, so it works on Plaid `name` /
// `merchant_name` and on statement-parsed payees alike.
const ISSUER_BOOKKEEPING_LINE = /\bextendpay\b|\badj\s+redist\b/i;

export function isIssuerBookkeepingLine(...texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => ISSUER_BOOKKEEPING_LINE.test(String(t ?? "")));
}
