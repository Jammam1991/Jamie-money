/**
 * "Already came out" marks for the cash-flow forecast.
 *
 * A waiting-to-clear row marked already-out is money that HAS left the account
 * in real life but hasn't reached us through Plaid yet. The page then counts it
 * in TODAY'S balance instead of ahead of it, so the header number matches the
 * bank app. The forward forecast is untouched — the money is counted exactly
 * once either way.
 *
 * Storage: a row in `cashflow_instance_overrides` under a prefixed item_key
 * (`out|<itemKey>` + the same occ_date). Its own key namespace, so it can never
 * collide with — or be wiped by — the amount/date override on the same
 * occurrence, and no DDL was needed to add it. Existing readers key off the
 * real item keys and never see these rows.
 *
 * The mark expires by itself: once the bank feed matches the occurrence, or it
 * ages past the 12-day past-due window, the row stops being projected and the
 * mark has nothing to apply to.
 */

import type { CfTxItem } from "@/components/cashflow/types";

export const ALREADY_OUT_PREFIX = "out|";

/** The `item_key` an already-out mark is stored under. */
export function alreadyOutItemKey(itemKey: string): string {
  return `${ALREADY_OUT_PREFIX}${itemKey}`;
}

/** True for override rows that are marks rather than amount/date edits. */
export function isAlreadyOutKey(itemKey: string): boolean {
  return itemKey.startsWith(ALREADY_OUT_PREFIX);
}

/** Lookup key inside the set built by {@link alreadyOutSet}. */
export function alreadyOutRowKey(itemKey: string, occDate: string): string {
  return `${itemKey}|${occDate}`;
}

/**
 * Collapse raw `cashflow_instance_overrides` rows into the set of marked
 * occurrences, as `${itemKey}|${occDate}`.
 */
export function alreadyOutSet(
  rows: { item_key: string; occ_date: string }[] | null | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const r of rows ?? []) {
    if (!isAlreadyOutKey(r.item_key)) continue;
    out.add(alreadyOutRowKey(r.item_key.slice(ALREADY_OUT_PREFIX.length), r.occ_date));
  }
  return out;
}

/**
 * Stamp `alreadyOut` on every marked waiting-to-clear row of one account, and
 * return their net — the amount to move OUT of the forecast and INTO today's
 * balance. Both Cash Flow engines call this on their past-due map before the
 * running balance is walked, so the two sides can't drift.
 *
 * Only rows the row sheet can actually mark (an item key + an occurrence date)
 * can carry a mark, which is the same pair the action writes.
 */
export function markAlreadyOut(
  pastDueByDate: Map<string, CfTxItem[]>,
  marked: Set<string>,
): number {
  if (marked.size === 0) return 0;
  let net = 0;
  for (const items of pastDueByDate.values()) {
    for (const item of items) {
      const key = item.overrideKey ?? item.recurringKey;
      if (!key || !item.occDate) continue;
      if (!marked.has(alreadyOutRowKey(key, item.occDate))) continue;
      item.alreadyOut = true;
      net += item.amount;
    }
  }
  return net;
}
