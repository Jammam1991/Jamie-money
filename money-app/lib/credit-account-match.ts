/**
 * Matching a credit-report line to an account already in the app.
 *
 * The bureau prints the lender's legal name — "PENTAGON FEDERAL CR UN",
 * "JPMCB AUTO", "WFBNA CARD" — while the app carries the friendly name the
 * account was set up with ("PenFed LOC", "Chase Auto Account", "Wells Fargo
 * Card ...9983"). Neither string contains the other, so plain name matching
 * declared almost every real loan "new" and created a second copy of it: the
 * 08/04/2026 import added 12 accounts and $665,726 of debt that didn't exist.
 *
 * Two extra safety nets fix that:
 *   1. an issuer-alias tier, so both spellings of a lender normalise to the
 *      same key before comparing;
 *   2. a balance-proximity check on whatever is still unmatched, which flags a
 *      likely duplicate and leaves its "create" box unticked.
 */

/**
 * The only fields matching actually reads. Kept structural so a caller holding
 * a trimmed debt row — the Available Credit query selects five columns, not
 * the whole account — can match without inventing the rest of a `DebtAccount`.
 */
export type MatchCandidate = {
  id: string;
  name: string;
  type: string;
  balance: number;
  scope: string;
};

export function normName(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Lender aliases. Order matters — the first pattern that hits wins, so a
 * store card issued by a bank ("NORDSTROM/TD BANK USA") must be listed above
 * the bank itself or it would be mistaken for the mortgage.
 */
const ISSUER_ALIASES: Array<[RegExp, string]> = [
  [/nordstrom/, "nordstrom"],
  [/macys/, "macys"],
  [/bloomingdale/, "bloomingdale"],
  [/apple\s*card|goldman|gs\s*bank/, "applecard"],
  // Berkshire Bank became Beacon — same HELOC, two names on paper.
  [/dmi|berkshire|beacon/, "beaconheloc"],
  [/pentagon\s*federal|penfed/, "penfed"],
  [/pacific\s*asian\s*consorti|^pace$|pacefinance/, "pace"],
  [/wfbna|wells\s*fargo/, "wellsfargo"],
  [/jpmcb|jpmorgan|chase/, "chase"],
  [/citicards|citibank|citi\s*double|^citi/, "citi"],
  [/barclay/, "barclays"],
  [/keybank|key\s*bank/, "keybank"],
  [/kinecta/, "kinecta"],
  [/sofi/, "sofi"],
  [/ampac/, "ampac"],
  [/capital\s*one|quicksilver/, "capitalone"],
  [/amex|american\s*express/, "amex"],
  [/us\s*bank|usbank/, "usbank"],
  [/td\s*bank/, "tdbank"],
];

export function issuerKey(name: string): string | null {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  for (const [re, key] of ISSUER_ALIASES) if (re.test(s)) return key;
  return null;
}

/** Balance gap small enough that two lines are almost certainly one account. */
function balancesAgree(a: number, b: number): boolean {
  const tolerance = Math.max(500, Math.max(Math.abs(a), Math.abs(b)) * 0.03);
  return Math.abs(a - b) <= tolerance;
}

/** Narrow a candidate list: same type first, then own scope, then nearest balance. */
function pickBest<T extends MatchCandidate>(
  candidates: T[],
  type: string | undefined,
  balance: number | undefined,
  ownScopes: string[],
): T | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const sameType = type ? candidates.filter((a) => a.type === type) : [];
  let pool = sameType.length > 0 ? sameType : candidates;

  const inScope = pool.filter((a) => ownScopes.includes(a.scope));
  if (inScope.length > 0) pool = inScope;

  if (pool.length === 1 || balance == null) return pool[0];
  return pool.reduce((best, cur) =>
    Math.abs(cur.balance - balance) < Math.abs(best.balance - balance) ? cur : best,
  );
}

/**
 * Find the app account a credit-report line refers to, or null.
 * Tiers: exact name → name contains name → same lender.
 */
export function findMatch<T extends MatchCandidate>(
  accounts: T[],
  extractedName: string,
  hintBalance?: number,
  hintType?: string,
  ownScopes: string[] = [],
): T | null {
  const target = normName(extractedName);

  const exact = accounts.filter((a) => normName(a.name) === target);
  if (exact.length > 0) return pickBest(exact, hintType, hintBalance, ownScopes);

  const partial = accounts.filter(
    (a) => normName(a.name).includes(target) || target.includes(normName(a.name)),
  );
  if (partial.length > 0) return pickBest(partial, hintType, hintBalance, ownScopes);

  const key = issuerKey(extractedName);
  if (key) {
    const sameIssuer = accounts.filter((a) => issuerKey(a.name) === key);
    if (sameIssuer.length > 0) return pickBest(sameIssuer, hintType, hintBalance, ownScopes);
  }

  return null;
}

/**
 * Last line of defence for a report line no rule matched: an existing account
 * carrying nearly the same balance is far more likely to be that same debt
 * under a different name than a genuinely new loan.
 */
export function findLikelyDuplicate<T extends MatchCandidate>(
  accounts: T[],
  balance: number | undefined,
  type: string | undefined,
): T | null {
  if (balance == null || balance <= 0) return null;
  const near = accounts.filter((a) => a.balance > 0 && balancesAgree(a.balance, balance));
  if (near.length === 0) return null;
  const sameType = type ? near.filter((a) => a.type === type) : [];
  const pool = sameType.length > 0 ? sameType : near;
  return pool.reduce((best, cur) =>
    Math.abs(cur.balance - balance) < Math.abs(best.balance - balance) ? cur : best,
  );
}
