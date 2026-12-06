// Postable business-account classifications offered by the "Send to Business"
// picker. Same set the business-side category picker shows, so the personal
// picker mirrors the full business chart of accounts. Kept in its own module
// (not actions.ts) because "use server" files may only export async functions.
export const SEND_TO_BUSINESS_CLASSES = [
  "income",
  "other_income",
  "cogs",
  "expense",
  "other_expense",
  "asset",
  "liability",
  "equity",
] as const;
