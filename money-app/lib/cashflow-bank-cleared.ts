/**
 * Spot "Not cleared yet" rows that the bank balance already includes.
 *
 * Plaid's balance gets ahead of its transaction list. Bank of America takes a
 * card payment out of the balance in the morning, but the transaction doesn't
 * reach us until about noon. In that gap the payment was counted twice: once
 * in today's balance and again as a late row subtracted from it.
 *
 * The check: take the posted balance from the last sync that delivered
 * transactions (the list and the balance agreed then). If the posted balance
 * has moved since by EXACTLY the total of some of the late rows, to the cent,
 * those rows have left the bank. Anything else in the gap (a coffee, a deposit)
 * makes the totals miss and nothing is marked, so the page falls back to the
 * old behaviour rather than guessing. Two different sets of rows that both fit
 * also count as a miss.
 *
 * Marked rows get `alreadyOut` + `bankCleared`: every running balance already
 * skips `alreadyOut` rows, and unlike a user's "already came out" mark this one
 * is NOT added to today's balance, because the bank number already holds it.
 * When the transaction finally arrives, the normal history match drops the row.
 */

import type { CfTxItem } from "@/components/cashflow/types";

/** Above this many candidate rows, skip the check (2^n subsets). */
const MAX_ROWS = 14;

export function markBankCleared(
  pastDueByDate: Map<string, CfTxItem[]>,
  baselinePosted: number | null | undefined,
  currentPosted: number | null | undefined,
): void {
  if (baselinePosted == null || currentPosted == null) return;
  const moved = Math.round((currentPosted - baselinePosted) * 100);
  if (moved === 0) return;

  const candidates: CfTxItem[] = [];
  for (const items of pastDueByDate.values()) {
    for (const item of items) {
      if (item.alreadyOut || item.amount === 0) continue;
      candidates.push(item);
    }
  }
  if (candidates.length === 0 || candidates.length > MAX_ROWS) return;

  const cents = candidates.map((c) => Math.round(c.amount * 100));
  let match = -1;
  for (let mask = 1; mask < 1 << cents.length; mask++) {
    let sum = 0;
    for (let i = 0; i < cents.length; i++) if (mask & (1 << i)) sum += cents[i];
    if (sum !== moved) continue;
    if (match !== -1) return; // two different answers: don't guess
    match = mask;
  }
  if (match === -1) return;

  candidates.forEach((item, i) => {
    if (!(match & (1 << i))) return;
    item.alreadyOut = true;
    item.bankCleared = true;
  });
}
