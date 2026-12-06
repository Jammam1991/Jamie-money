import type { SupabaseClient } from "@supabase/supabase-js";
import { CATEGORY_CATALOG } from "./plaid-category";
import { buildAccountLabelIndex, canonicalizeTransferCategory } from "./account-classify";
import { fetchAllRows } from "./supabase/fetch-all";

// "Send to Business" re-tags the personal row `Boxing RX:<leaf>` so it stays on
// the card but reads as business spending. That tag is written by the app, never
// picked by hand, so it must be stripped from the personal category picker.
// Matched loosely on purpose: a hand-typed "BoxingRX:Software" (no space) is the
// same tag with a typo, and an exact `startsWith("Boxing RX:")` let those leak
// back into the picker, where they became re-pickable and spread. Mirrors the
// same regex the personal dashboard uses to bucket BoxingRX spending.
// NOTE: only the `<something>:` prefix form is a business tag — "Private Loans:
// Boxing RX Loans" is a real personal category (the biz↔personal clearing
// account) and must stay pickable.
export function isBoxingRxTagCategory(c: string): boolean {
  return /^boxing[\s_-]*rx\s*:/i.test(c);
}

// Set once a render learns the DB function isn't installed, so later renders on
// this instance go straight to the paged fallback instead of paying a failed
// round trip each time. See supabase/distinct_personal_categories.sql.
let distinctRpcUnavailable = false;

// Every distinct category the user has actually assigned to a row.
//
// One round trip through the DB function when it's installed. Otherwise page
// the `category` column down several requests at a time: the ledger runs to
// tens of thousands of rows, and walking it one 1,000-row page after another
// was the slowest thing on the transactions page — 40+ serial round trips on
// every render, and every edit re-renders the page.
async function loadUsedCategories(supabase: SupabaseClient, userId: string): Promise<string[]> {
  if (!distinctRpcUnavailable) {
    const { data, error } = await supabase.rpc("distinct_personal_categories", { p_user_id: userId });
    if (!error && Array.isArray(data)) {
      return (data as { category: string | null }[])
        .map((r) => r.category)
        .filter((c): c is string => !!c);
    }
    // PGRST202 = no such function. Anything else is transient: fall back this
    // once, but try the fast path again next render.
    if (error?.code === "PGRST202") distinctRpcUnavailable = true;
  }
  const { data } = await fetchAllRows<{ category: string | null }>(
    (from, to) =>
      supabase
        .from("transactions")
        .select("category")
        .eq("user_id", userId)
        .not("category", "is", null)
        .neq("category", "NA")
        // A stable sort is REQUIRED: range() pagination without an explicit order
        // has no guaranteed row order across pages, so rows can be skipped and a
        // low-frequency category (e.g. one with 3 transactions out of 8,000) can
        // drop out of the list entirely. Order by the primary key to page cleanly.
        .order("id", { ascending: true })
        .range(from, to),
    { concurrency: 8, expectMany: true },
  );
  return data.map((r) => r.category).filter((c): c is string => !!c);
}

// Returns every distinct personal category the user has ever used, plus
// any custom categories from the settings page. Used by:
//   - the swipe-categorize picker on /personal/transactions
//   - the cash-tx modal on the overview + transactions page
export async function loadAllPersonalCategories(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[]> {
  // All three reads go out together. Query builders don't fire until something
  // awaits them, so the old "declare early, await late" ordering still ran
  // these one after the other.
  const [usedCategories, { data: customCatRows }, { data: acctRows }] = await Promise.all([
    loadUsedCategories(supabase, userId),
    supabase.from("custom_categories").select("name").eq("user_id", userId),
    // Needed to collapse stale "Transfer:<old account name>" strings onto the
    // account's current label — see canonicalizeTransferCategory. Without this a
    // renamed/re-linked account shows up twice in the picker ("Transfer:Personal
    // - 5788" AND "Transfer:Personal 5788").
    supabase
      .from("plaid_accounts")
      .select("name, custom_name, plaid_items(institution_name)")
      .eq("user_id", userId),
  ]);
  const customCatNames = ((customCatRows ?? []) as { name: string }[])
    .map((r) => r.name)
    .filter(Boolean);
  const labelIndex = buildAccountLabelIndex(acctRows ?? []);
  // Always offer the full known catalog (CATEGORY_CATALOG) on top of the
  // categories the user has actually used and their custom ones, so common
  // categories like "Dining & Drinks:Restaurants" are pickable even before
  // they've been assigned to a single transaction.
  //
  // Transfer categories are canonicalized to each account's CURRENT label
  // before the Set dedupes, so every stale spelling folds into one entry.
  const allCategories = [
    ...new Set(
      [
        ...CATEGORY_CATALOG,
        ...usedCategories,
        ...customCatNames,
      ].map((c) => canonicalizeTransferCategory(c, labelIndex)),
    ),
  ].sort();
  return deduplicateCategories(allCategories);
}

// Remove duplicate/variant category names that should be consolidated.
// Stored as "Parent:Sub" (the ">" in the UI is just a rendered chevron).
// "Home:HOA", "Home:HOA & Fees", and "Repairs & Maintenance:HOA Dues" are
// all the same thing — keep only the canonical form.
export function deduplicateCategories(categories: string[]): string[] {
  const VARIANTS = new Set([
    "Home:HOA & Fees",
    "Repairs & Maintenance:HOA Dues",
    "Health:Eyecare",
    "Health:Pharmacy",
    "Health:Dental",
    "Health:Primary Care",
    "Health:Vet",
    "Health:Nursing",
    "Health", // standalone "Health"
    "Travel:Lodging",
    "Travel:Airfare",
    "Fitness:Gym",
    "Home:Mortgage",
    "Gas & Fuel", // standalone
    "Electronics", // standalone
    "Clothing", // standalone
    "Shopping:Pet Supplies",
    // Look-alike parents merged into the main ones 10/03/2026.
    "Health:Doctor",
    "Health:Medical",
    "Auto",
    "Auto:Car Payment",
    "Utilities:Gas & Electric",
    "Utilities:Internet & Cable",
    "Income",
    "Income:Paycheck",
    "Income:Tax Refund",
    "Home & Garden",
    "Home & Garden:Hardware",
  ]);

  return categories.filter((cat) => !VARIANTS.has(cat));
}

// Map variant category names to their canonical equivalents.
// Used to normalize existing transactions in the database.
export function normalizeCategory(cat: string | null): string | null {
  if (!cat) return null;
  const MAPPING: Record<string, string> = {
    "Health:Eyecare": "Health & Medical:Eye Care",
    "Health:Pharmacy": "Health & Medical:Pharmacy",
    "Health:Dental": "Health & Medical:Dental",
    "Health:Primary Care": "Health & Medical:Primary Care",
    "Health:Vet": "Health & Medical:Vet",
    "Health:Nursing": "Health & Medical:Nursing",
    Health: "Health & Medical",
    // "Hotel" is the canonical name — it's what every existing transaction
    // already uses, and "Lodging" only ever existed as the Plaid label.
    "Travel:Lodging": "Travel:Hotel",
    "Travel:Airfare": "Travel:Flights",
    "Fitness:Gym": "Personal Care:Gym",
    "Home:Mortgage": "Bills & Utilities:Mortgage",
    "Gas & Fuel": "Auto & Transport:Gas & Fuel",
    Electronics: "Shopping:Electronics",
    Clothing: "Shopping:Clothing",
    "Pets:Pet Food & Supplies": "Pets:Pet Supplies",
    "Shopping:Pet Supplies": "Pets:Pet Supplies",
    // Look-alike parents merged into the main ones 10/03/2026.
    "Health:Doctor": "Health & Medical:Doctor",
    "Health:Medical": "Health & Medical",
    Auto: "Auto & Transport",
    "Auto:Car Payment": "Auto & Transport:Car Payment",
    "Utilities:Gas & Electric": "Bills & Utilities:Gas & Electric",
    "Utilities:Internet & Cable": "Bills & Utilities:Internet & Cable",
    Income: "Personal Income",
    "Income:Paycheck": "Personal Income:Paycheck",
    "Income:Tax Refund": "Personal Income:Tax Refund",
    "Home & Garden": "Home",
    "Home & Garden:Hardware": "Home:Hardware",
  };
  return MAPPING[cat] ?? cat;
}
