// Real bank statement periods + balances, extracted from the account's PDF
// statements. Keyed by the `transactions.account` name. Used by the Statement
// view (app/personal/statements) to reconcile the app's running balance against
// the bank's own beginning/ending balances — to the penny.
//
// Periods are contiguous and INCLUSIVE of both `start` and `end` (the next
// period's start = this end + 1 day). `beginning` is the bank's balance at the
// start of `start`; `ending` is the balance at the close of `end`.
//
// To add a new statement: append a row here (a code change ships via PR).

import { normalizeAccountKey } from "./account-classify";

export type StatementPeriod = {
  start: string; // YYYY-MM-DD, inclusive
  end: string; // YYYY-MM-DD, inclusive
  beginning: number;
  ending: number;
};

export const ACCOUNT_STATEMENTS: Record<string, StatementPeriod[]> = {
  "Platinum Card®": [
    { start: "2023-11-22", end: "2023-12-21", beginning: 0.00, ending: -1096.72 },
    { start: "2023-12-22", end: "2024-01-21", beginning: -1096.72, ending: -299.63 },
    { start: "2024-01-22", end: "2024-02-19", beginning: -299.63, ending: -48078.63 },
    { start: "2024-02-20", end: "2024-03-21", beginning: -48078.63, ending: -10793.66 },
    { start: "2024-03-22", end: "2024-04-19", beginning: -10793.66, ending: -7046.90 },
    { start: "2024-04-20", end: "2024-05-21", beginning: -7046.90, ending: 819.20 },
    { start: "2024-05-22", end: "2024-06-20", beginning: 819.20, ending: -29419.54 },
  ],
  "Personal - 5788": [
    { start: "2022-12-24", end: "2023-01-25", beginning: 2273.1, ending: 814.35 },
    { start: "2023-01-26", end: "2023-02-22", beginning: 814.35, ending: 2522.12 },
    { start: "2023-02-23", end: "2023-03-27", beginning: 2522.12, ending: 293.78 },
    { start: "2023-03-28", end: "2023-04-24", beginning: 293.78, ending: 24680.3 },
    { start: "2023-04-25", end: "2023-05-24", beginning: 24680.3, ending: 9142.87 },
    { start: "2023-05-25", end: "2023-06-26", beginning: 9142.87, ending: 15435.02 },
    { start: "2023-06-27", end: "2023-07-25", beginning: 15435.02, ending: 32320.53 },
    { start: "2023-07-26", end: "2023-08-25", beginning: 32320.53, ending: 2067.42 },
    { start: "2023-08-26", end: "2023-09-25", beginning: 2067.42, ending: 907 },
    { start: "2023-09-26", end: "2023-10-25", beginning: 907, ending: 1483.08 },
    { start: "2023-10-26", end: "2023-11-24", beginning: 1483.08, ending: 8211.6 },
    { start: "2023-11-25", end: "2023-12-22", beginning: 8211.6, ending: 7941.86 },
    { start: "2023-12-23", end: "2024-01-25", beginning: 7941.86, ending: 1189.42 },
    { start: "2024-01-26", end: "2024-02-23", beginning: 1189.42, ending: 1650.87 },
    { start: "2024-02-24", end: "2024-03-25", beginning: 1650.87, ending: 925.79 },
    { start: "2024-03-26", end: "2024-04-24", beginning: 925.79, ending: 453.13 },
    { start: "2024-04-25", end: "2024-05-24", beginning: 453.13, ending: 5410.69 },
    { start: "2024-05-25", end: "2024-06-24", beginning: 5410.69, ending: 360.8 },
    { start: "2024-06-25", end: "2024-07-25", beginning: 360.8, ending: 19412 },
    { start: "2024-07-26", end: "2024-08-26", beginning: 19412, ending: 1341.1 },
    { start: "2024-08-27", end: "2024-09-24", beginning: 1341.1, ending: 1505.31 },
    { start: "2024-09-25", end: "2024-10-25", beginning: 1505.31, ending: 6623.24 },
    { start: "2024-10-26", end: "2024-11-22", beginning: 6623.24, ending: 29999.02 },
    { start: "2024-11-23", end: "2024-12-24", beginning: 29999.02, ending: 1435.5 },
    { start: "2024-12-25", end: "2025-01-27", beginning: 1435.5, ending: 1103.66 },
    { start: "2025-01-28", end: "2025-02-24", beginning: 1103.66, ending: 191.62 },
    { start: "2025-02-25", end: "2025-03-25", beginning: 191.62, ending: 1612 },
    { start: "2025-03-26", end: "2025-04-24", beginning: 1612, ending: 600.57 },
    { start: "2025-04-25", end: "2025-05-23", beginning: 600.57, ending: 2828.18 },
    { start: "2025-05-24", end: "2025-06-24", beginning: 2828.18, ending: 264.99 },
    { start: "2025-06-25", end: "2025-07-25", beginning: 264.99, ending: 531.81 },
    { start: "2025-07-26", end: "2025-08-25", beginning: 531.81, ending: 515.8 },
    { start: "2025-08-26", end: "2025-09-24", beginning: 515.8, ending: 4386.25 },
    { start: "2025-09-25", end: "2025-10-27", beginning: 4386.25, ending: 3570.05 },
    { start: "2025-10-28", end: "2025-11-21", beginning: 3570.05, ending: 1433.17 },
    { start: "2025-11-22", end: "2025-12-24", beginning: 1433.17, ending: 16095.4 },
    { start: "2025-12-25", end: "2026-01-26", beginning: 16095.4, ending: 660.35 },
    { start: "2026-01-27", end: "2026-02-23", beginning: 660.35, ending: 11981.44 },
    { start: "2026-02-24", end: "2026-03-25", beginning: 11981.44, ending: 327.03 },
    { start: "2026-03-26", end: "2026-04-24", beginning: 327.03, ending: 4225.12 },
    { start: "2026-04-25", end: "2026-05-22", beginning: 4225.12, ending: 2232.09 },
  ],
};

export function accountsWithStatements(): string[] {
  return Object.keys(ACCOUNT_STATEMENTS);
}

// Lookup is by normalized key, not exact string. `transactions.account` stores
// the raw Plaid name, so re-linking an item repunctuates it ("Personal - 5788"
// → "Personal 5788") and an exact match silently drops every transaction
// written after the re-link — the reconciler then reports a growing variance
// against the bank with no indication anything is missing.
const STATEMENTS_BY_KEY = new Map(
  Object.entries(ACCOUNT_STATEMENTS).map(([name, periods]) => [
    normalizeAccountKey(name),
    periods,
  ]),
);

export function getStatements(account: string | null | undefined): StatementPeriod[] {
  if (!account) return [];
  return ACCOUNT_STATEMENTS[account] ?? STATEMENTS_BY_KEY.get(normalizeAccountKey(account)) ?? [];
}

// Every spelling of `account` that the statement page must query, so rows
// written under an older name still count toward the reconciliation. Always
// includes the passed-in name, even if it has no statements on file.
//
// Draws from the live account rows AND the statement table's own keys — a
// re-link can leave the superseded plaid_accounts row deleted while its
// transactions keep the old name, and the curated key is then the only record
// that the old spelling ever existed.
export function accountNameVariants(
  account: string,
  knownAccountNames: readonly (string | null | undefined)[],
): string[] {
  const key = normalizeAccountKey(account);
  const out = new Set<string>([account]);
  for (const n of [...knownAccountNames, ...Object.keys(ACCOUNT_STATEMENTS)]) {
    if (n && normalizeAccountKey(n) === key) out.add(n);
  }
  return [...out];
}
