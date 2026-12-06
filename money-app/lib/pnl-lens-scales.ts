// "No Mistakes" for the public /api/business/* endpoints.
//
// The in-app P&L (Budget) screen applies the lens itself, over transaction rows
// it already has in hand (see app/business/budget/page.tsx). The API routes
// aggregate lines instead, so they need the per-transaction scale up front —
// that's what this helper returns.
//
// Only the marks the caller asks for are read. `exclusion` ("Move to Personal")
// is deliberately left alone: each route already has its own rules for it, and
// this must not change what any caller sees unless it explicitly asks.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  pnlLensScale,
  resolvePnlLensExclusivity,
  FED_TAG_NAME,
  SELLER_ONLY_TAG_NAME,
  sellerLensRevealsHidden,
  type PnlLens,
} from "./pnl-lens";
import { fetchAllRows } from "./supabase/fetch-all";

const PL_CLASSES = new Set(["income", "expense", "cogs", "other_expense"]);

type MistakeTxRow = {
  id: string;
  mistake_full: boolean | null;
  mistake_amount: number | string | null;
  pnl_hidden: boolean | null;
  business_transaction_lines: Array<{
    classification: string;
    debit: number | string | null;
    credit: number | string | null;
  }> | null;
};

/** The lens the caller asked for. Param names match the in-app P&L screen:
 *  ?mistakes=none (drop tagged mistakes) and ?trim=slim (drop transactions
 *  marked "Remove from P&L"). Both off = the raw ledger. */
export function readLensParams(url: URL): PnlLens {
  // Same FED-beats-Seller invariant the screens apply, so a lensed API answer
  // and a lensed screen can't disagree about a both-set URL.
  return resolvePnlLensExclusivity({
    noMistakes: url.searchParams.get("mistakes") === "none",
    slim: url.searchParams.get("trim") === "slim",
    noFed: url.searchParams.get("fed") === "hide",
  });
}

/**
 * Whether scales need fetching at all.
 *
 * **Always true**, and deliberately so. It used to mean "did the caller turn a
 * toggle on", because every mark was subtractive: with no lens there was
 * nothing to take away, so the lookup could be skipped. The Seller Only tag
 * broke that assumption — it hides by DEFAULT and only the Seller lens brings
 * it back, so the un-lensed view is precisely the one that has to apply it.
 *
 * Kept as a function, called from the same ~8 places as before, so the rule
 * lives in one spot instead of every caller growing its own `|| true`. The
 * un-lensed cost is two small tag queries; `fetchMistakeScales` returns early
 * before touching the ledger when no subtractive mark is asked for.
 */
export function lensIsActive(_lens: PnlLens): boolean {
  return true;
}

/**
 * Every business transaction carrying the "FED" tag.
 *
 * The tag lives in `business_transaction_tags`, not on the transaction row, so
 * both the P&L screen and the API resolve it here and feed the answer into the
 * lens as `fedTagged`. Matched on NAME (case-insensitive) rather than a stored
 * id so the filter starts working the moment the tag is created — and keeps
 * working if it's ever deleted and remade.
 *
 * Returns an empty set when no such tag exists.
 */
export async function fetchFedTaggedTxIds(
  supabase: SupabaseClient,
  userId: string,
): Promise<Set<string>> {
  return fetchTaggedTxIds(supabase, userId, FED_TAG_NAME);
}

/**
 * Every business transaction carrying the "Seller Only" tag.
 *
 * The inverse of the FED set: these are hidden in every view EXCEPT the Seller
 * lens, so this is resolved on every call rather than only when a toggle is on.
 * Same name-matching, same reasoning — see `SELLER_ONLY_TAG_NAME`.
 */
export async function fetchSellerOnlyTxIds(
  supabase: SupabaseClient,
  userId: string,
): Promise<Set<string>> {
  return fetchTaggedTxIds(supabase, userId, SELLER_ONLY_TAG_NAME);
}

/**
 * Shared body of the two tag lookups above. Matched on name, case-insensitively.
 *
 * Throws on a failed read rather than returning a short set: an empty answer
 * means "nothing is tagged", which puts every Seller Only row back on every
 * total at once. Same reason `fetchMistakeScales` throws.
 */
async function fetchTaggedTxIds(
  supabase: SupabaseClient,
  userId: string,
  tagName: string,
): Promise<Set<string>> {
  const ids = new Set<string>();
  const { data: tagRows, error: tagErr } = await supabase
    .from("tags")
    .select("id")
    .eq("user_id", userId)
    .ilike("name", tagName);
  if (tagErr) throw new Error(`"${tagName}" tag lookup failed: ${tagErr.message}`);
  const tagIds = ((tagRows ?? []) as { id: string }[]).map((t) => t.id);
  if (tagIds.length === 0) return ids;

  const { data, error } = await fetchAllRows<{ transaction_id: string }>((from, to) =>
    supabase
      .from("business_transaction_tags")
      .select("transaction_id")
      // Ordered because .range() without one is not a stable window: PostgREST
      // may hand back overlapping pages and silently skip rows, which here
      // would mean a FED transaction slipping into a view meant to exclude it.
      // Both halves of the primary key, because a transaction carrying two of
      // the matched tags appears twice under `transaction_id` alone.
      .order("transaction_id")
      .order("tag_id")
      .in("tag_id", tagIds)
      .range(from, to),
  );
  if (error) throw new Error(`"${tagName}" tagged-transaction lookup failed: ${error.message}`);
  for (const r of data) ids.add(r.transaction_id);
  return ids;
}

/**
 * transaction id → surviving fraction (0..1) under the given lens.
 *
 * Only flagged transactions are in the map; anything absent is untouched (1).
 * A whole-transaction mistake maps to 0 — callers should drop those lines.
 * A partial mistake prorates across the transaction's P&L lines, same as the
 * screen: $500 flagged on a $2,000 charge leaves 75% of every line standing.
 */
export async function fetchMistakeScales(
  supabase: SupabaseClient,
  userId: string,
  startDate: string,
  endDate: string,
  lens: PnlLens,
  /**
   * Whether seller-only rows should be shown. Defaults to the lens's own answer
   * (`sellerLensRevealsHidden`). The override exists for `loadScheduleCFor`,
   * which resolves Seller Only itself (its rows must leave before the cut lists
   * are filled) and passes `true` here so the tag isn't looked up twice.
   */
  opts?: { revealSellerOnly?: boolean },
): Promise<Map<string, number>> {
  // Only rows carrying a mark the active lens cares about — a small set next
  // to the full ledger.
  const marks = [
    ...(lens.noMistakes ? ["mistake_full.eq.true", "mistake_amount.gt.0"] : []),
    ...(lens.slim ? ["pnl_hidden.eq.true"] : []),
  ];
  const scales = new Map<string, number>();

  // Seller Only, first and unconditionally: these transactions are out of every
  // view but the Seller lens, so the check is "did the caller ask for the seller
  // cut" rather than "did the caller turn a toggle on". This is why
  // `lensIsActive` is always true — skip the fetch and a seller-only row quietly
  // lands back on the un-lensed P&L.
  const revealSellerOnly = opts?.revealSellerOnly ?? sellerLensRevealsHidden(lens);

  // All three reads go out together; the map is then filled in the same order as
  // before, because a later write must not resurrect a transaction an earlier
  // one dropped.
  const [sellerOnlyIds, fedIds, mistakeRead] = await Promise.all([
    revealSellerOnly ? Promise.resolve(null) : fetchSellerOnlyTxIds(supabase, userId),
    lens.noFed ? fetchFedTaggedTxIds(supabase, userId) : Promise.resolve(null),
    // Nothing else to look up when the tag lenses are the only ones doing work
    // (including the common un-lensed case) — the `.or()` needs at least one
    // mark or PostgREST rejects the query.
    marks.length === 0
      ? Promise.resolve(null)
      : // PostgREST caps every response at 1000 rows, so page through the
        // flagged transactions (same pattern as app/api/pl/monthly/route.ts).
        fetchAllRows((from, to) =>
          supabase
            .from("business_transactions")
            .select(
              "id, mistake_full, mistake_amount, pnl_hidden, business_transaction_lines(classification, debit, credit)",
            )
            .eq("user_id", userId)
            .gte("date", startDate)
            .lte("date", endDate)
            .or(marks.join(","))
            .order("id", { ascending: true })
            .range(from, to),
        ),
  ]);

  if (sellerOnlyIds) {
    for (const id of sellerOnlyIds) scales.set(id, 0);
  }

  // FED is a tag, not a row flag — resolve it separately and drop those
  // transactions outright (scale 0). Done first so a mistake/slim scale can
  // still overwrite nothing: a dropped transaction stays dropped either way.
  if (fedIds) {
    for (const id of fedIds) scales.set(id, 0);
  }

  if (!mistakeRead) return scales;
  if (mistakeRead.error) {
    throw new Error(`mistake lens lookup failed: ${mistakeRead.error.message}`);
  }

  for (const tx of mistakeRead.data as unknown as MistakeTxRow[]) {
    if (scales.get(tx.id) === 0) continue; // already dropped by FED / Seller Only
    const lines = tx.business_transaction_lines ?? [];
    const plTotal = lines
      .filter((l) => PL_CLASSES.has(l.classification))
      .reduce(
        (s, l) => s + Math.abs(Number(l.debit ?? 0) - Number(l.credit ?? 0)),
        0,
      );
    const scale = pnlLensScale(
      {
        mistake_full: tx.mistake_full,
        mistake_amount: tx.mistake_amount,
        pnl_hidden: tx.pnl_hidden,
      },
      lens,
      plTotal,
    );
    scales.set(tx.id, scale === null ? 0 : scale);
  }
  return scales;
}

/** Scale for one transaction — 1 when it isn't flagged. */
export function scaleFor(
  scales: Map<string, number> | null,
  txId: string | null | undefined,
): number {
  if (!scales || !txId) return 1;
  return scales.get(txId) ?? 1;
}
