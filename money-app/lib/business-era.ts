import type { SupabaseClient } from "@supabase/supabase-js";
import type { BusinessEra } from "./preference-keys";
import { BOXINGRX_ERA_START } from "./period";

export type { BusinessEra };

// The date Boxing RX was acquired — all history before this is the Montier
// Martial Arts era. Re-exported from lib/period rather than written out again:
// period.ts warns that two copies of this date in two places is how the two
// drift apart, and it was right — they had both been "2024-11-27" by hand.
// (Imported this way round, not the reverse: period.ts is pure date logic that
// client components pull in, while this module talks to Supabase.)
export const ACQUISITION_DATE = BOXINGRX_ERA_START;

// Account trees whose pre-acquisition lines belong to the Boxing RX story
// rather than to Jamie-era Montier operations, so the Boxing RX era reaches
// back past ACQUISITION_DATE to include them:
//
//  • "Due to Chris / Chris Advances" — what Chris fronted to buy and launch the
//    gym: the Stambler Law acquisition work, the large transfers into ••••4192,
//    the DBA fee, and the pre-open marketing.
//  • "Contributions Pre BoxingRX" — capital put in ahead of the purchase.
//
// Deliberately NOT here: "Shareholders' equity:Pre BoxingRX Activity (Jamie
// era)". Despite the name, that bucket is Jamie running Montier Martial Arts —
// 115 transactions from March 2023 to Nov 2024, every one of them a transfer
// out of ••••4192 to Jamie's CHK 6138 / CHK 7459 or a Zelle, none of it tied to
// the Boxing RX purchase. Including it dragged $103,645.06 of Jamie-era spend
// into the Boxing RX view and understated the ••••4192 balance by the same
// amount. Those transactions only ever touch that bucket and ••••4192 (no
// overlap with the two trees above), so leaving them out removes whole balanced
// entries and the view still foots.
//
// Neither of these contains a LIKE wildcard (% or _), so they're safe to use as
// raw prefix patterns.
export const ACQUISITION_FUNDING_PATH_PREFIXES = [
  "Due to Chris / Chris Advances",
  "Shareholders' equity:Contributions Pre BoxingRX",
] as const;

// Sub-trees that sit UNDER an included prefix but are Jamie's own money, so they
// don't qualify a pre-acquisition transaction for the Boxing RX era.
//
// Deliberately not a blanket /jamie/i match on the path: "Due to Chris / Chris
// Advances:Chris Advance for Jamie Distribution" also names Jamie, but it is
// Chris's cash going in (earmarked for a Jamie distribution) and belongs in the
// era.
export const ACQUISITION_FUNDING_PATH_EXCLUSIONS = [
  "Shareholders' equity:Contributions Pre BoxingRX:Contributions - Jamie",
] as const;

// Individual pre-acquisition transactions Chris has ruled into the Boxing RX
// era, named one at a time.
//
// The prefix list above works by account tree. That's the right tool when a
// whole tree belongs to the purchase, and the wrong one here: these sit in
// ordinary operating trees ("Sales:Jamie PT") that are otherwise full of
// genuine Montier-era activity, so pulling the tree in would drag all of it
// along with them.
//
// Keep the list short and keep the reason on the line — every entry is a
// deliberate departure from ACQUISITION_DATE, and a bare uuid is unauditable
// six months from now.
export const ACQUISITION_ERA_TX_IDS = [
  // 2024-11-04 · $2,000 · Zelle from Shan Potts Attorney at Law Inc, booked to
  // Sales:Jamie PT. Three weeks before the acquisition by date, but it is Jamie
  // PT revenue and belongs to the Boxing RX story — Chris's call, 08/30/2026.
  "ea65fabb-f509-4881-bd2e-e11758f6d21f",
] as const;

/** True if a line's account_path is an excluded (Jamie-owned) sub-tree. */
function isExcludedFundingPath(path: string): boolean {
  return ACQUISITION_FUNDING_PATH_EXCLUSIONS.some(
    (ex) => path === ex || path.startsWith(`${ex}:`),
  );
}

/**
 * Transaction ids for pre-acquisition activity tied to the Boxing RX purchase.
 * Returns whole transactions (matched on any line touching one of the funding
 * trees) so callers can pull in BOTH legs — pulling only the equity/liability
 * side would leave the books out of balance in that view.
 *
 * Exclusions are applied per LINE, not per transaction: a transaction still
 * qualifies if some OTHER line of it lands in a funding tree. Only entries whose
 * sole claim to the era is an excluded path drop out — and those drop out whole,
 * so the view still foots.
 *
 * One query per prefix, unioned here: PostgREST has no "starts with any of"
 * operator, and a single `.or()` of like filters would need the commas and
 * parentheses in these account names escaped.
 *
 * ACQUISITION_ERA_TX_IDS are seeded in as well, so the Chart of Accounts and
 * the General Ledger reach back for the same pre-acquisition transactions the
 * P&L does. Every Boxing RX surface answers to one list or the era means one
 * thing on the P&L and another two clicks away.
 */
export async function fetchAcquisitionFundingTxIds(
  supabase: SupabaseClient,
  userId: string,
): Promise<string[]> {
  const ids = new Set<string>(ACQUISITION_ERA_TX_IDS);
  for (const prefix of ACQUISITION_FUNDING_PATH_PREFIXES) {
    const { data, error } = await supabase
      .from("business_transaction_lines")
      .select("transaction_id, account_path, business_transactions!inner(date)")
      .eq("user_id", userId)
      .lt("business_transactions.date", ACQUISITION_DATE)
      .like("account_path", `${prefix}%`);
    if (error || !data) continue;
    for (const r of data as Array<{ transaction_id: string; account_path: string }>) {
      if (isExcludedFundingPath(r.account_path)) continue;
      ids.add(r.transaction_id);
    }
  }
  return [...ids];
}

/**
 * Returns the earliest date to include for P&L / transaction queries.
 * Balance sheet (asset/liability/equity) accounts are always cumulative from
 * the beginning of time — use this only for income/expense filtering.
 */
export function getEraStartDate(era: BusinessEra): string | null {
  return era === "boxing_rx" ? ACQUISITION_DATE : null;
}

/** True if a transaction date falls within the selected era. */
export function isInEra(date: string, era: BusinessEra): boolean {
  if (era === "montier") return true;
  return date >= ACQUISITION_DATE;
}

export const ERA_LABELS: Record<BusinessEra, { name: string; description: string }> = {
  boxing_rx: {
    name: "Boxing RX",
    description: "Post-acquisition (from November 27, 2024)",
  },
  montier: {
    name: "Montier Martial Arts",
    description: "Full history including pre-acquisition",
  },
};
