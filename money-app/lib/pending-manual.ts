// Matching rules for hand-entered "pending" transactions — the ones you log
// because you know the charge happened but the bank hasn't posted it yet.
//
// When the real row finally syncs we want two behaviours:
//   • dead-on match  → replace the placeholder silently
//   • close-but-off  → ask before replacing, because it might be a DIFFERENT
//                      charge that merely looks similar
//
// Everything here is pure so both sides (personal `transactions` and business
// `business_bank_feed`) can share one definition of "close enough".

import { normalizePayee } from "./dedup";

/** Personal placeholders are stamped with this `created_via` / source_hash prefix. */
export const PENDING_PERSONAL_SOURCE = "user_pending";
/** Business placeholders use this `source_hash` prefix on business_transactions. */
export const PENDING_BUSINESS_SOURCE = "manual-pending";

export type MatchQuality = "exact" | "likely" | "none";

export type PendingCandidate = {
  date: string;          // YYYY-MM-DD
  amount: number;        // signed — negative is money out
  label: string | null;  // payee / description
};

/** Whole days between two ISO dates, always positive. */
export function dayGap(a: string, b: string): number {
  const da = Date.parse(`${a}T00:00:00Z`);
  const db = Date.parse(`${b}T00:00:00Z`);
  if (isNaN(da) || isNaN(db)) return Number.POSITIVE_INFINITY;
  return Math.abs(Math.round((da - db) / 86_400_000));
}

// Two descriptions "look like" the same merchant when one contains the other,
// or they share a word of 4+ characters. Deliberately loose — it only ever
// UPGRADES a near-amount match into a prompt, never into an automatic replace.
export function labelsLookAlike(a: string | null, b: string | null): boolean {
  const na = normalizePayee(a);
  const nb = normalizePayee(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const wordsA = new Set(na.split(/\s+/).filter((w) => w.length >= 4));
  return nb.split(/\s+/).some((w) => w.length >= 4 && wordsA.has(w));
}

// How confident are we that `incoming` (the real bank row) is the posted
// version of `manual` (the placeholder)?
//
//   exact  — same money, near enough in time that no human would disagree
//   likely — worth asking about: the amount drifted (tip, tax, FX, hold) or the
//            description changed, but it's the same ballpark and same window
//   none   — leave them alone
export function matchQuality(manual: PendingCandidate, incoming: PendingCandidate): MatchQuality {
  // Direction has to agree — a refund is never the posted version of a charge.
  if (manual.amount === 0 || incoming.amount === 0) return "none";
  if (manual.amount > 0 !== incoming.amount > 0) return "none";

  const gap = dayGap(manual.date, incoming.date);
  if (gap > 12) return "none";

  const absManual = Math.abs(manual.amount);
  const absIncoming = Math.abs(incoming.amount);
  const diff = Math.abs(absManual - absIncoming);
  const rel = diff / Math.max(absManual, absIncoming);

  // Same amount to the cent, posted within a week → no need to ask.
  if (diff <= 0.01 && gap <= 7) return "exact";

  // Amount barely moved — a tip line, a rounding, a pending hold settling.
  if ((rel <= 0.05 || diff <= 2) && gap <= 12) return "likely";

  // Amount moved more, but the description points at the same merchant.
  if ((rel <= 0.25 || diff <= 25) && labelsLookAlike(manual.label, incoming.label)) return "likely";

  return "none";
}

/**
 * Best match for one placeholder out of a pool of real rows. Returns the
 * highest-quality pair, tie-broken by smallest amount difference then by
 * closest date, so a cluster of similar charges picks the most plausible one.
 */
export function bestMatch<T extends PendingCandidate>(
  manual: PendingCandidate,
  pool: T[],
): { row: T; quality: Exclude<MatchQuality, "none"> } | null {
  let best: { row: T; quality: Exclude<MatchQuality, "none">; diff: number; gap: number } | null = null;
  for (const row of pool) {
    const quality = matchQuality(manual, row);
    if (quality === "none") continue;
    const diff = Math.abs(Math.abs(manual.amount) - Math.abs(row.amount));
    const gap = dayGap(manual.date, row.date);
    if (
      !best ||
      (quality === "exact" && best.quality === "likely") ||
      (quality === best.quality && (diff < best.diff || (diff === best.diff && gap < best.gap)))
    ) {
      best = { row, quality, diff, gap };
    }
  }
  return best ? { row: best.row, quality: best.quality } : null;
}
