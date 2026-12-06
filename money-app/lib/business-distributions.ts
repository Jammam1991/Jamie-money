// Shared rules for "what counts as an owner distribution" in the Business
// scope. The Business overview uses these to identify which QBO lines and
// budget categories drive the Distributions card (vs. expenses), and the
// Budget page uses the leaf set to group rows under "Jamie Distribution".
//
// The card is currently scoped to Jamie only — generic "draw"/"distribution"
// names are intentionally NOT matched here, since those catch Chris's draws
// and pass-through payments. Keep this aligned with the jamieQboRegex in
// app/business/page.tsx.

// Path-based guard: any line under the "Shareholders' equity" tree is an owner
// contribution/distribution (equity), never a P&L expense — even if an
// individual journal line was mis-stamped with classification "expense" during
// import. Keyed on the account PATH (not the leaf name) so it catches Chris's
// AND Jamie's distributions without matching same-named pass-through expense
// lines elsewhere in the chart of accounts.
export function isEquityAccountPath(accountPath: string): boolean {
  return /^shareholders'? equity:/i.test((accountPath ?? "").trim());
}

export const jamieQboRegex = /jamie|taycan/i;

export const jamieExcludeRegex = /advance/i;

export const bizCarInsuranceRegex = /auto insurance|car insurance|vehicle insurance/i;

// distribution_override='jamie' tags a whole entry, but only its equity draw leg
// is the distribution: the bank/card leg would cancel it, an expense leg is
// already in expenses, and Opening balance equity is a pre-BoxingRX placeholder
// the P&L (Budget) never counts.
export function isForcedJamieLine(
  override: string | null | undefined,
  classification: string,
  accountPath: string,
): boolean {
  return override === "jamie" && classification === "equity" && !/opening balance equity/i.test(accountPath);
}

// The sub-accounts under "Shareholders' equity:Distributions:Distributions -
// Jamie". Chris re-split the tree into these on 08/02/2026 — before that,
// everything that wasn't the Taycan loan sat in one "Jamie Paycheck (Equinox)"
// junk drawer alongside ~11 real Equinox payments.
export const JAMIE_DIST_BUCKETS = ["Taycan", "Equinox", "Charges", "Transfers", "Car Insurance", "Jamie PT Cash (Cash he kept)", "Card Interest (Jamie's draw)"] as const;

export const JAMIE_DIST_PARENT_PATH = "Shareholders' equity:Distributions:Distributions - Jamie";

// True for a line booked anywhere in Jamie's distribution tree. Prefer this
// over leaf-name matching: "Charges" and "Transfers" are generic enough that
// they'd be unsafe to match on their own.
export function isJamieDistPath(accountPath: string): boolean {
  const p = (accountPath ?? "").trim();
  return p === JAMIE_DIST_PARENT_PATH || p.startsWith(`${JAMIE_DIST_PARENT_PATH}:`);
}

// Budget categories grouped under "Jamie Distribution" on the Business Budget
// page. None of the bucket names match jamieQboRegex on their own, so they have
// to be listed here — keep this in sync with the chart of accounts.
export const JAMIE_BUDGET_LEAVES = new Set<string>([
  "Jamie Distribution",
  ...JAMIE_DIST_BUCKETS,
]);

// A card's "Interest Charge On Purchases"/"Interest Charge On Balance
// Transfers" line, when its business-use share was booked to Jamie's
// distribution tree (e.g. card ••••0860's non-business share) rather than as
// a real expense. Same parent path as the PT-cash JEs below, so it needs its
// own name check to avoid being swept into that bucket — this is finance
// cost, not cash Jamie collected from a client.
const cardInterestChargeRegex = /^interest charge on /i;

// Normalize a raw account-path leaf to the canonical budget category name, so
// pre-08/2026 leaves (and any QBO re-import that resurrects them) roll up to
// the same key as the current buckets instead of creating duplicate rows.
// `txName` (the transaction's own name/payee) disambiguates leaves that share
// an account path with no sub-bucket — currently only Distributions - Jamie.
export function normalizeDistLeaf(rawLeaf: string, txName?: string | null): string {
  if (/taycan/i.test(rawLeaf)) return "Taycan";
  if (/equinox/i.test(rawLeaf)) return "Equinox";
  if (/misc charges/i.test(rawLeaf)) return "Charges";
  if (rawLeaf === "Distributions - Jamie") {
    if (txName && cardInterestChargeRegex.test(txName)) return "Card Interest (Jamie's draw)";
    // Lines booked directly to the parent path (no sub-bucket leaf) are the
    // Jamie-PT-cash manual JEs from the 08/17/2026 client-detail rebuild —
    // both the client draws and the ATM-deposit paybacks reclassified against
    // them (scripts/jamie-pt-client-detail-rebuild-2026-08-17.mjs). Give them
    // their own bucket instead of the generic parent leaf name so this money
    // doesn't read as an unlabeled catch-all next to Taycan/Equinox/etc.
    return "Jamie PT Cash (Cash he kept)";
  }
  return rawLeaf;
}

// True if a budget category (just the leaf name) should drive the
// Distributions baseline rather than the Expenses baseline.
export function isDistributionBudgetLeaf(category: string): boolean {
  if (jamieExcludeRegex.test(category)) return false;
  if (JAMIE_BUDGET_LEAVES.has(category)) return true;
  if (jamieQboRegex.test(category)) return true;
  if (bizCarInsuranceRegex.test(category)) return true;
  return false;
}
