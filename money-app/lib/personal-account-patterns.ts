// business_accounts has no FK to plaid_accounts, so personal/joint accounts that
// slip into the business table (e.g. via QBO/Quicken import) are identified by
// name. Shared by both the UI filters (reconcile pickers) and the server-side
// write path (startReconciliation) so a personal account can't be reconciled as
// business even via a direct call that skips the picker.
// NOTE: "US Bank ... JM" is intentionally NOT in this list. "US Bank Credit Card (JM)
// ••••0860" is a real business credit card (type credit_card, liability) that must be
// reconcilable on the business side, even though Jamie uses it mostly for personal spend.
// The bare "Jamie" term below still excludes true personal Jamie accounts (e.g. "Jamie
// Personal Loan"), but 0860's "(JM)" abbreviation slips past it — which is what we want.
export const PERSONAL_ACCOUNT_PATTERNS =
  /\b(Personal|Jamie|Jamie's|Kinecta|KeyBank|Comerica|PenFed|Venmo|Barclays Mastercard|Capital One|Quicksilver|Citi Double Cash|Taycan Loan|Joint Household|Lennon Court)\b|^(BOA Personal|Personal BOA)/i;

export function isPersonalAccountPath(path: string): boolean {
  return PERSONAL_ACCOUNT_PATTERNS.test(path);
}
