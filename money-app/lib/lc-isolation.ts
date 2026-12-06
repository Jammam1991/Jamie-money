// ── Profile isolation by ACCOUNT OWNER ─────────────────────────────────────
// Some bank accounts belong to a specific person/entity, and every
// transaction posted to them must only surface on that owner's profiles:
//
//   owner='lennon' (Lennon Court): rows surface ONLY under LC ('lennon') and
//     Combined ('all') — never under CM ('chris'), JM ('jamie'), Joint
//     ('joint'), or P ('combined').
//   owner='jamie' (Joint Household, Jamie's cards): rows surface under JM
//     ('jamie'), Joint ('joint'), and Combined ('all') — never under CM
//     ('chris') or P ('combined'). Jamie's pet supplies on the joint checking
//     are his spending, not Chris's, no matter how the row is categorized.
//
// Account owner is the SINGLE SOURCE OF TRUTH. We do NOT pattern-match on
// category, usage, or payee — those are unreliable (e.g. ~half of the rows on
// the LC checking account are tagged usage='Personal', and ALL Joint
// Household rows are). We route purely on which account the money moved
// through.
//
// The one exception is an explicit per-transaction distribution_override:
// tagging a row 'chris' or 'jamie' reassigns that specific transaction to that
// person (e.g. a paycheck slice that cleared through the LC or Joint checking
// account but is really Chris's), so it follows them onto their profiles.
// That's a deliberate, surgical signal — not a fragile heuristic.

export type LcRow = {
  plaid_account_id?: string | null;
  account?: string | null;
  distribution_override?: string | null;
};

type AcctOwnerRow = { id: string | number; owner: string | null };

// Owners that isolate their accounts' rows away from other profiles.
const ISOLATED_OWNERS = new Set(["lennon", "jamie"]);

// CSV-only legacy rows pre-date the Plaid link and may lack a
// plaid_account_id; fall back to the account label for those.
const ownerFromAccountLabel = (account: string | null | undefined): string | null => {
  if (!account) return null;
  if (/lennon\s*court|\b7793\b/i.test(account)) return "lennon";
  if (/joint\s*household|\b6138\b|\(JM\)/i.test(account)) return "jamie";
  return null;
};

/**
 * PostgREST `.or(...)` clause that scopes a `transactions` query to Lennon
 * Court. A row qualifies when it sits on an LC-owned Plaid account, OR when it
 * has no Plaid link at all but carries an LC account label.
 *
 * That second arm is not optional. Rows created outside the Plaid sync never
 * get a plaid_account_id: Simplifi CSV imports that pre-date the link, and
 * split children written by one-off scripts (the Berkshire HELOC
 * principal/interest pair is the live example). A bare
 * `.in('plaid_account_id', ids)` drops them, and because the split PARENT is
 * already filtered out by `is_split_parent=false`, the entire payment
 * disappears from LC — the $1,873.47 HELOC payment simply stopped existing on
 * the Rental dashboard.
 *
 * A bare usage='Lennon Court' tag is deliberately NOT a fallback here — it
 * surfaced mis-tagged AMEX/Citi rows under LC. Label match only, then
 * `makeLcFilter` re-checks ownership in JS.
 */
export function lcScopeOr(lennonAccountIds: Array<string | number>): string {
  return [
    `plaid_account_id.in.(${lennonAccountIds.join(",")})`,
    "and(plaid_account_id.is.null,or(account.ilike.%Lennon Court%,account.ilike.%7793%))",
  ].join(",");
}

/**
 * Resolve a row's effective owner: 'lennon' | 'jamie' | 'chris' | 'other'.
 *
 * A distribution_override of 'chris'/'jamie' reassigns the row to that person;
 * otherwise it follows the account owner ('lennon'/'jamie' for the isolated
 * accounts, 'other' for everything else).
 *
 * Exported for callers that need a STRICT owner match rather than
 * `makeLcFilter`'s profile semantics. `makeLcFilter` deliberately lets 'other'
 * rows through on every personal profile — an untagged account is assumed to be
 * Chris's — which is right for /personal's CM/JM/Joint tabs but wrong for a view
 * that means "only this person's accounts and nothing else" (Global's Jamie Only).
 */
export function makeEffectiveOwner(acctOwnerRows: AcctOwnerRow[]) {
  const ownerByAccountId = new Map<string, string>(
    (acctOwnerRows ?? [])
      .filter((a) => a.owner && ISOLATED_OWNERS.has(a.owner))
      .map((a) => [String(a.id), a.owner as string]),
  );

  const accountOwner = (t: LcRow): string | null =>
    t.plaid_account_id
      ? ownerByAccountId.get(t.plaid_account_id) ?? null
      : ownerFromAccountLabel(t.account);

  return function effectiveOwner(t: LcRow): string {
    return t.distribution_override === "chris" || t.distribution_override === "jamie"
      ? t.distribution_override
      : accountOwner(t) ?? "other";
  };
}

/**
 * Build the owner-isolation predicate from already-fetched plaid_accounts rows.
 * Returns `keep(t)` → true if the row may appear under `person`.
 * Rows on non-isolated accounts always pass through; rows on lennon/jamie
 * accounts pass only when their effective owner (the distribution_override if
 * it reassigns the row, else the account owner) is visible to the profile.
 */
export function makeLcFilter(acctOwnerRows: AcctOwnerRow[], person: string) {
  const effectiveOwner = makeEffectiveOwner(acctOwnerRows);

  // The LC profile is exclusive: it shows ONLY rows whose effective owner is
  // 'lennon' (an LC-account row not reassigned away). Every personal/joint/
  // business account row — e.g. Chris's Comerica paycheck on Personal 5788 —
  // is excluded, which is the reverse direction of the CM/P/JM/Joint leak.
  if (person === "lennon") {
    return function keep<T extends LcRow>(t: T): boolean {
      return effectiveOwner(t) === "lennon";
    };
  }

  // Combined ('all') shows everything.
  if (person === "all") {
    return function keep(): boolean {
      return true;
    };
  }

  // CM / JM / Joint / P: a row passes when its effective owner is visible to
  // the profile. Rows on non-isolated accounts with no override are 'other'
  // and always pass; an explicit override routes the row to that person even
  // on a non-isolated account (e.g. a charge on Chris's 5788 tagged 'jamie'
  // leaves CM and shows under JM/Joint/Total instead — the reverse of a
  // Joint Household paycheck slice tagged 'chris').
  //   JM    ('jamie')    → jamie rows (his accounts, or rows reassigned to him)
  //   Joint ('joint')    → chris + jamie (the shared household view)
  //   P     ('combined') → chris + lennon (Chris's whole world; not Jamie's)
  //   CM    ('chris')    → chris only
  const visible: Set<string> =
    person === "joint" ? new Set(["chris", "jamie"]) :
    person === "combined" ? new Set(["chris", "lennon"]) :
    person === "jamie" ? new Set(["jamie"]) :
    new Set(["chris"]); // chris (CM) and any other personal profile
  return function keep<T extends LcRow>(t: T): boolean {
    const eo = effectiveOwner(t);
    return eo === "other" || visible.has(eo);
  };
}
