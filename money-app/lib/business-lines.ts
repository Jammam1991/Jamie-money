import type { SupabaseClient } from "@supabase/supabase-js";
import { ACQUISITION_DATE, ACQUISITION_ERA_TX_IDS } from "./business-era";
import { fetchAllRows } from "./supabase/fetch-all";

// Liabilities that are NOT credit cards — payroll holding accounts, sales/tax
// payables, accounts payable, loans, debts. The cash-flow page should NOT
// surface these as "Credit Card" sections.
export const NON_CC_LIABILITY_RX =
  /(payroll|payable|loan|debt|notes? payable|\btax\b|sba|pacefinance|grant)/i;

// Chart-account names that read as a bank/cash account by keyword alone.
export const BANK_RX = /(checking|savings|paypal|venmo|cash|stripe|bank account|operating)/i;

// Last-4 masks of the user's linked depository (bank) accounts. Deliberately
// does not throw: if Plaid is unreachable the bank test degrades to keyword-only
// rather than 500-ing every page that calls it.
export async function fetchLinkedBankMasks(
  supabase: SupabaseClient,
  userId: string,
): Promise<Set<string>> {
  const { data } = await supabase
    .from("plaid_accounts")
    .select("mask")
    .eq("user_id", userId)
    .eq("is_hidden", false)
    .in("subtype", ["checking", "savings", "money market", "prepaid", "cash management"]);
  return new Set((data ?? []).map((r) => r.mask as string).filter(Boolean));
}

// THE test for "is this asset line a bank line".
//
// Business chart accounts are frequently named by number — "Montier Martial
// Arts ••••4192", "US Bank 9380" — with no keyword for BANK_RX to catch, so the
// linked account's last-4 mask is the only thing identifying them as banks.
//
// Every page that collapses business journal lines into a cash-flow amount MUST
// use this. The sign of that amount goes straight into the recurring key
// (`<payee>|<sign>|<cadence>`), so a page using a narrower test computes
// different keys — and then a hide made on one page silently stops matching on
// another. That divergence is exactly what left a "Bofa Atm" deposit visible on
// Business Cash Flow with no matching row on Recurring to remove it: with the
// keyword test alone, every transaction through ••••4192 collapsed to $0 and was
// dropped before detection could see it.
export function isBankPath(path: string, bankMasks: ReadonlySet<string>): boolean {
  if (BANK_RX.test(path)) return true;
  const masks = path.match(/\b(\d{4})\b/g);
  return masks ? masks.some((m) => bankMasks.has(m)) : false;
}

// Below this, a retired account's remaining balance is rounding noise, not
// something left to forecast. Matches the bank-account display threshold.
const DEAD_ACCOUNT_EPSILON = 1;

// Drop retired chart accounts (business_accounts.is_active = false) that have
// nothing left on them. Every other business page filters on is_active, but the
// cash-flow and recurring pages derive their account list from journal lines,
// so a deactivated account keeps rendering as a live bank/CC section forever.
// Typical case: QBO-migration placeholders like "Citi Card" (Chris's PERSONAL
// card — a few business purchases were charged to it and later cleared to Due
// to Chris). It nets to zero and is deactivated, yet its two leftover journal
// lines still put a "Citi Card" card on Business cash flow.
//
// Balance is part of the test on purpose: some accounts are deactivated in the
// chart while still carrying real money (e.g. US Bank Credit Card (JM) ••••0860
// at ~$519). Those still need tracking, so only the empty ones are dropped.
export function dropDeadAccounts(
  balances: Map<string, { type: "bank" | "credit_card"; balance: number }>,
  inactivePaths: Set<string>,
  onDrop?: (path: string) => void,
): void {
  for (const [path, info] of balances) {
    if (inactivePaths.has(path) && Math.abs(info.balance) <= DEAD_ACCOUNT_EPSILON) {
      balances.delete(path);
      onDrop?.(path);
    }
  }
}

// Account paths retired from the business chart (is_active = false).
export async function fetchInactiveAccountPaths(
  supabase: SupabaseClient,
  userId: string,
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("business_accounts")
    .select("path")
    .eq("user_id", userId)
    .eq("is_active", false);
  if (error) throw error;
  return new Set((data ?? []).map((r) => r.path as string).filter(Boolean));
}

// Supabase Postgrest caps result sets at 1000 rows by default (max_rows
// setting). The cash-flow + recurring pages need ALL business lines to
// compute account balances correctly, so we page through 1000 at a time
// using .range() until exhausted.
export async function fetchAllBusinessLines(supabase: SupabaseClient) {
  const { data, error } = await fetchAllRows<unknown>(
    (from, to) =>
      supabase
        .from("business_transaction_lines")
        .select(
          "classification, account_path, debit, credit, transaction_id, business_transactions!inner(date, type, name, memo, id)",
        )
        // Order the PARENT rows (the lines) — a foreignTable order only sorts
        // the embedded object and leaves the page sequence unspecified, so
        // consecutive pages could overlap or skip rows under concurrent writes.
        .order("id", { ascending: true })
        .range(from, to),
    { maxRows: 50_000 },
  );
  if (error) throw error;
  return data;
}

// Same 1000-row cap applies to business_transactions itself. The budget page
// queries a date range that can span the whole "BoxingRX" 21-month preset —
// well over 1000 transactions — so it needs the same .range() paging as
// fetchAllBusinessLines, or the oldest months in the range get silently
// dropped (Postgrest returns the first 1000 rows with no error/warning).
export async function fetchAllBusinessTransactions(
  supabase: SupabaseClient,
  userId: string,
  select: string,
  range: { start: string; end: string },
) {
  // A range starting exactly on ACQUISITION_DATE is the Boxing RX era, and that
  // era is not purely a date cut: a handful of named pre-acquisition
  // transactions belong to it (see ACQUISITION_ERA_TX_IDS). They fall before
  // range.start by definition, so the paged query below can never return them
  // and there is nothing to de-duplicate against.
  //
  // Doing it here rather than at each call site means the Budget screen, the
  // Reports P&L and the pnl-bridge ladder all agree without three copies of
  // the rule — three surfaces disagreeing is what this exists to prevent.
  const wantsEraExtras =
    range.start === ACQUISITION_DATE && ACQUISITION_ERA_TX_IDS.length > 0;

  const [paged, eraExtras] = await Promise.all([
    fetchAllRows<unknown>(
      (from, to) =>
        supabase
          .from("business_transactions")
          .select(select)
          .eq("user_id", userId)
          .gte("date", range.start)
          .lte("date", range.end)
          // Secondary tiebreaker on `id` keeps page boundaries deterministic —
          // ordering by `date` alone leaves same-date rows in an unspecified
          // order, which can skip or repeat rows across pages.
          .order("date", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      { maxRows: 50_000 },
    ),
    wantsEraExtras
      ? supabase
          .from("business_transactions")
          .select(select)
          .eq("user_id", userId)
          .in("id", [...ACQUISITION_ERA_TX_IDS])
      : Promise.resolve({ data: null, error: null }),
  ]);

  if (paged.error) throw paged.error;
  const all: unknown[] = [...paged.data];

  // Throw rather than swallow: quietly dropping these leaves the era showing
  // a number that disagrees with itself, which is the bug being fixed.
  if (eraExtras.error) throw eraExtras.error;
  if (eraExtras.data) all.push(...eraExtras.data);

  return all;
}
