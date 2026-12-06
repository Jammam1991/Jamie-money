// P&L "lens" — the two view toggles on the Business P&L (Budget) screen that
// re-cut the same ledger without changing it.
//
//   Actual / No Mistakes  → drop the dollars Chris flagged as start-up mistakes
//   Full   / Slim         → drop whole transactions he flagged "Remove from P&L"
//   FED                   → drop whole transactions carrying the "FED" tag
//
// And one that runs the other way:
//
//   Seller Only tag       → hidden EVERYWHERE except under the Seller lens
//
// The first two read per-transaction flags on `business_transactions`
// (mistake_full, mistake_amount, pnl_hidden). FED and Seller Only read TAGS,
// which live in `business_transaction_tags` rather than on the row — so the
// caller resolves them and hands the answers in as `fedTagged` / `sellerOnly`.
// The books always keep the full amount so they still tie to the bank statement
// — this is display math only.

/** Business tag whose transactions the FED lens hides. Matched case-insensitively. */
export const FED_TAG_NAME = "FED";

/**
 * Business tag that makes a transaction SELLER-ONLY.
 *
 * Every other mark subtracts: the row is on the books, and a lens takes it
 * away. This one is the mirror image — the row is hidden from the P&L, the
 * reports, the dashboards, the tax centers and the CPA portal by default, and
 * ONLY the Seller lens brings it back. It exists for money a buyer has to see
 * to understand what the gym really earns, but that has no business anywhere
 * else (off-books PT cash being the case it was built for).
 *
 * Matched case-insensitively by NAME, same as FED, so it starts working the
 * moment the tag exists and survives being deleted and remade.
 */
export const SELLER_ONLY_TAG_NAME = "Seller Only";

export type PnlLens = {
  /** "No Mistakes": subtract flagged mistake dollars. */
  noMistakes: boolean;
  /** "Slim": drop transactions flagged "Remove from P&L". */
  slim: boolean;
  /** "FED": drop transactions tagged FED. */
  noFed: boolean;
};

export const DEFAULT_PNL_LENS: PnlLens = { noMistakes: false, slim: false, noFed: false };

/** The flag columns this module reads. Loosely typed so both the page's row
 *  shape and the API's can be passed straight in. */
export type PnlLensFlags = {
  exclusion?: boolean | null;
  mistake_full?: boolean | null;
  mistake_amount?: number | string | null;
  pnl_hidden?: boolean | null;
  /** NOT a column — set by the caller from `business_transaction_tags`. */
  fedTagged?: boolean | null;
  /** NOT a column — set by the caller from `business_transaction_tags`.
   *  Inverted sense: true means "hidden everywhere EXCEPT the Seller lens". */
  sellerOnly?: boolean | null;
};

/**
 * FED and Seller are mutually exclusive.
 *
 * They answer different questions for different audiences: FED is the tax/CPA
 * cut (leave out the off-books cash), Seller is the buyer cut (leave out
 * financing the buyer won't inherit). Stacking them produces a number that is
 * neither, and nobody has a use for it — so the toggles on both P&L screens
 * clear each other.
 *
 * This resolves the case the toggles can't prevent: a stale bookmark or a
 * hand-typed URL carrying both. **FED wins.** The tolerable failure is a buyer
 * view that still counts interest; the intolerable one is a tax-facing view
 * quietly showing income FED was meant to leave out.
 *
 * Keep the toggle components in sync with this — they derive their "on" state
 * the same way so a both-set URL never renders two lit buttons.
 */
export function resolvePnlLensExclusivity(lens: PnlLens): PnlLens {
  return lens.noFed && lens.slim ? { ...lens, slim: false } : lens;
}

/**
 * Whether the active lens is the one view allowed to show seller-only rows.
 *
 * Seller on, FED off — and the second half is the part that matters. On the two
 * P&L screens `resolvePnlLensExclusivity` already guarantees the pair can't both
 * be set, so this reads as plain "is Seller on". The **Tax Centers deliberately
 * let them stack** (FED+Seller is a documented combination there), and on those
 * pages FED's entire job is keeping off-books money out of a tax-facing number
 * — which a seller-only row is, by construction. So FED keeps them hidden, and
 * anyone who genuinely wants the buyer's cut on a tax page has to turn FED off
 * first. That is an explicit act, not something a default walks into.
 */
export function sellerLensRevealsHidden(lens: PnlLens): boolean {
  return lens.slim && !lens.noFed;
}

/** Parse the lens out of the URL search params the P&L screen round-trips. */
export function readPnlLens(sp: { mistakes?: string; trim?: string; fed?: string }): PnlLens {
  return resolvePnlLensExclusivity({
    noMistakes: sp.mistakes === "none",
    slim: sp.trim === "slim",
    noFed: sp.fed === "hide",
  });
}

/**
 * Parse the lens for a TAX page.
 *
 * Same three toggles and the same URL params as `readPnlLens`, with one
 * deliberate difference: **FED starts ON**. The FED tag marks money that is not
 * in the federal picture, so the un-lensed ledger is the wrong starting point
 * for a page whose whole job is pricing a return — someone who never touches
 * the toggles should be looking at the cut they file against, not a number that
 * happens to be larger. Turning it off is therefore the state that has to be
 * spelled out in the URL (`?fed=show`).
 */
export function readTaxLens(sp: { mistakes?: string; trim?: string; fed?: string }): PnlLens {
  return {
    noMistakes: sp.mistakes === "none",
    slim: sp.trim === "slim",
    noFed: sp.fed !== "show",
  };
}

/** The lens as a link fragment (leading "&"), so it rides along on every link. */
export function taxLensQuery(lens: PnlLens): string {
  const parts: string[] = [];
  if (lens.noMistakes) parts.push("mistakes=none");
  if (lens.slim) parts.push("trim=slim");
  // FED is on by default here, so only the OFF state needs saying.
  if (!lens.noFed) parts.push("fed=show");
  return parts.length ? `&${parts.join("&")}` : "";
}

/**
 * How much of a transaction's P&L amounts should survive the current lens.
 *
 * @param tx       the transaction's flag columns
 * @param lens     the active toggles
 * @param plTotal  the transaction's TOTAL P&L-relevant magnitude (sum of the
 *                 positive per-line amounts the budget screen already computes).
 *                 A partial mistake is prorated across those lines, so a $500
 *                 mistake on a $2,000 charge leaves 75% of every line standing.
 * @returns 0..1 scale factor, or `null` when the transaction drops out entirely.
 */
/**
 * Whether an account path falls under a category-level "Hide from P&L" flag —
 * either the account itself, or one of its ancestors (e.g. "Contract labor:Admin"
 * inherits from "Contract labor"). Mirrors the prefix-match rollup logic in
 * ChartOfAccountsClient's rollupSum, so the P&L lens and the chart's totals
 * agree on what counts as "part of" a hidden category.
 */
export function isAccountPnlHidden(accountPath: string, hiddenPaths: string[]): boolean {
  return hiddenPaths.some((h) => accountPath === h || accountPath.startsWith(h + ":"));
}

export function pnlLensScale(
  tx: PnlLensFlags,
  lens: PnlLens,
  plTotal: number,
): number | null {
  // "Move to Personal" is not a business actual in ANY lens — it leaves every
  // business total by definition (see BizExclusionToggle) and the public
  // /api/business/budget has always skipped it.
  if (tx.exclusion === true) return null;
  // Seller-only runs backwards from every other mark: no lens hides it, the
  // Seller lens REVEALS it — and only that lens, never alongside FED. See
  // `sellerLensRevealsHidden`.
  if (tx.sellerOnly === true && !sellerLensRevealsHidden(lens)) return null;
  if (lens.noFed && tx.fedTagged === true) return null;
  if (lens.slim && tx.pnl_hidden === true) return null;
  if (!lens.noMistakes) return 1;
  if (tx.mistake_full === true) return null;
  const mistake = Number(tx.mistake_amount ?? 0);
  if (!Number.isFinite(mistake) || mistake <= 0) return 1;
  // Nothing on the P&L to shrink (e.g. the mistake sits on a pure transfer) —
  // leave it alone rather than dividing by zero.
  if (plTotal <= 0) return 1;
  return Math.max(0, 1 - mistake / plTotal);
}
