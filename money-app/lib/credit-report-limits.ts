// Credit limits read off the monthly credit-report import.
//
// The only ceiling the app ever had was `plaid_accounts.credit_limit` —
// `debt_accounts` has no limit column at all. So every card that arrived by
// credit report rather than by bank feed carried a balance and no ceiling, and
// Available Credit read $0 for it. On the Jamie Only tab that was the whole
// card: all five of her revolving accounts are report imports, so the tile
// showed $0 available out of a $0 limit while her report plainly printed
// $41,300 of limits across the three cards she still uses.
//
// Nothing new has to be typed in to fix that. The import already parses each
// account's "Credit limit" line and stores it on the snapshot
// (`fico_history.accounts_snapshot[].creditLimit`), so this reads the newest
// report per person and hands its limits to the accounts that report is
// talking about — refreshed for free every month Chris imports one.
//
// Plaid still wins wherever it reports a limit: it's live, while the bureau
// lags by weeks. This only fills the holes Plaid leaves.

import type { SupabaseClient } from "@supabase/supabase-js";
import { findMatch } from "@/lib/credit-account-match";
import type { ReportAccount } from "@/lib/credit-score-factors";

/** A ceiling the bureau reported, and the report date it came off. */
export type ReportLimit = { limit: number; asOf: string };

/** The little a debt row needs for the report to be matched against it. */
export type LimitDebtRow = {
  id: string;
  name: string | null;
  type: string | null;
  balance: number | null;
  scope?: string | null;
};

/**
 * Which debt scopes a person's own report is allowed to speak for.
 *
 * A report only lists accounts in that person's name, so Jamie's can never set
 * a limit on one of Chris's cards even when both banks are called "CAPITAL
 * ONE". Joint accounts appear on both reports; Lennon Court and the business
 * are Chris's, and their cards show up on his.
 */
function scopesCoveredByReport(person: string): Set<string> {
  return person === "chris"
    ? new Set(["chris", "joint", "lennon", "business"])
    : new Set([person, "joint"]);
}

/** Only a revolving account has a ceiling worth borrowing against. A report's
 *  "credit limit" on a loan line is the original amount, not headroom. */
const REVOLVING = new Set(["credit_card", "line_of_credit"]);

/**
 * Limits from the newest credit report per person, keyed by `debt_accounts.id`.
 * Returns an empty map when there are no reports — never throws.
 */
export async function getReportCreditLimits(
  supabase: SupabaseClient,
  userId: string,
  debts: LimitDebtRow[],
): Promise<Map<string, ReportLimit>> {
  const out = new Map<string, ReportLimit>();
  const revolving = debts.filter((d) => REVOLVING.has(d.type ?? ""));
  if (revolving.length === 0) return out;

  // Two passes so the big `accounts_snapshot` jsonb is only fetched for the
  // one report per person that still matters — an older report's limits are
  // strictly worse information about the same card.
  const { data: dates } = await supabase
    .from("fico_history")
    .select("person, date")
    .eq("user_id", userId)
    .not("accounts_snapshot", "is", null)
    .order("date", { ascending: false });
  if (!dates?.length) return out;

  const newest = new Map<string, string>();
  for (const r of dates) {
    const person = String(r.person ?? "").toLowerCase();
    // Both values go into a PostgREST filter string below, so anything with
    // punctuation in it is skipped rather than escaped.
    if (!/^[a-z]+$/.test(person) || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date))) continue;
    if (newest.has(person)) continue;
    newest.set(person, String(r.date));
  }
  if (newest.size === 0) return out;

  const { data: snaps } = await supabase
    .from("fico_history")
    .select("person, date, accounts_snapshot")
    .eq("user_id", userId)
    .or([...newest].map(([p, d]) => `and(person.eq.${p},date.eq.${d})`).join(","));
  if (!snaps?.length) return out;

  // Best line per debt account: the one whose own balance sits closest to what
  // the app holds. Two "CAPITAL ONE" lines on one report is normal — the card
  // in her name and one she's an authorized user on — and the balance is the
  // only thing that tells them apart.
  const best = new Map<string, ReportLimit & { gap: number }>();

  for (const snap of snaps) {
    const person = String(snap.person ?? "").toLowerCase();
    // The OR above can only match the pairs we asked for, but a duplicate row
    // on the same date would sneak a second snapshot in; keep the first.
    if (newest.get(person) !== String(snap.date)) continue;

    const covered = scopesCoveredByReport(person);
    const pool = revolving
      .filter((d) => covered.has(d.scope ?? ""))
      .map((d) => ({
        id: String(d.id),
        name: d.name ?? "",
        type: d.type ?? "",
        balance: Number(d.balance ?? 0),
        scope: d.scope ?? "",
      }));
    if (pool.length === 0) continue;

    for (const a of ((snap.accounts_snapshot as ReportAccount[] | null) ?? [])) {
      const limit = Number(a.creditLimit ?? 0);
      if (!(limit > 0)) continue;
      // A closed card has no room left to draw, whatever its old ceiling was.
      if (a.open === false) continue;
      if (!a.name) continue;

      // Same matcher the monthly import uses to decide which account receives
      // this line's balance and APR, so the limit lands on the same row the
      // balance did rather than drifting to a differently-named twin.
      const hit = findMatch(
        pool,
        a.name,
        a.balance ?? undefined,
        a.group === "credit_card" ? "credit_card" : undefined,
        [person],
      );
      if (!hit) continue;

      const gap =
        a.balance == null ? Number.MAX_SAFE_INTEGER : Math.abs(Number(a.balance) - hit.balance);
      const prior = best.get(hit.id);
      if (prior && prior.gap <= gap) continue;
      best.set(hit.id, { limit, asOf: String(snap.date), gap });
    }
  }

  for (const [id, v] of best) out.set(id, { limit: v.limit, asOf: v.asOf });
  return out;
}
