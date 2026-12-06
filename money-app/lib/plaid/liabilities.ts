// Plaid Liabilities adapter — STUB.
//
// This file is intentionally a stub so that turning on real Plaid Liabilities
// later is a single-file change. To go live:
//
//   1. Add `Products.Liabilities` to lib/plaid/server.ts → PLAID_PRODUCTS so
//      the Link token requests Liabilities access.
//   2. Implement `fetchLiabilities(accessToken)` below using
//      `plaidClient().liabilitiesGet({ access_token: accessToken })`. The
//      response includes `liabilities.credit`, `liabilities.mortgage`, and
//      `liabilities.student` — map each to `PlaidLiability` and let the
//      caller upsert into `debt_accounts` (using `plaid_account_id` as the
//      idempotency key).
//   3. Add an opt-in toggle on the Plaid Link flow (existing entry points
//      live in components/PlaidLinkButton.tsx + lib/plaid/server.ts).
//
// No live Plaid call happens today — the Debt UI is manual-entry only.

import type { DebtType } from "@/lib/debt";

export type PlaidLiability = {
  plaid_account_id: string;
  name: string;
  type: DebtType;
  balance: number;
  interest_rate: number; // APR percent
  min_monthly_payment: number;
};

/**
 * Stub: returns no liabilities. Real implementation will call
 * `plaidClient().liabilitiesGet({ access_token })` and map the result.
 * The accessToken parameter is intentionally omitted from the stub signature;
 * the live implementation will accept it as the first argument.
 */
export async function fetchLiabilities(): Promise<PlaidLiability[]> {
  return [];
}
