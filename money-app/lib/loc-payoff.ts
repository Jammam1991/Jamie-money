import type { SupabaseClient } from "@supabase/supabase-js";
import { derivedLocOwed, paidSinceLastDraw, type PlaidAccountLike } from "./account-balance";

// How far back to read a line's feed. Long enough to cover the weeks a bank
// can hold the available credit after a payoff; the walk stops at the last
// draw anyway, so a longer window can't pull in a payoff that a draw undid.
const LOOKBACK_DAYS = 90;

/**
 * For every line of credit whose reported zero effectiveOwedBalance would
 * override, the money paid into it since its last draw, keyed by
 * plaid_accounts.id (what transactions.plaid_account_id points at).
 *
 * Reads nothing when no line is in that state, which is almost every call.
 * On a failed read the map is empty and the override behaves as before.
 */
export async function loadLocPaidSinceLastDraw(
  supabase: SupabaseClient,
  userId: string | null,
  accounts: Array<PlaidAccountLike & { id?: string | null }>,
  now: Date = new Date(),
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = accounts
    .filter((a) => a.id && (derivedLocOwed(a) ?? 0) > 0)
    .map((a) => String(a.id));
  if (ids.length === 0) return out;

  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
  let q = supabase
    .from("transactions")
    .select("plaid_account_id, amount, category, date, created_at")
    .in("plaid_account_id", ids)
    .gte("date", since)
    // A split parent's children carry its money; counting both doubles it.
    .not("is_split_parent", "is", true)
    .order("date", { ascending: false })
    .order("created_at", { ascending: false });
  if (userId) q = q.eq("user_id", userId);
  const { data, error } = await q;
  if (error || !data) return out;

  const byAcct = new Map<string, { amount: number | string | null; category: string | null }[]>();
  for (const r of data as Array<{ plaid_account_id: string; amount: number | string | null; category: string | null }>) {
    const list = byAcct.get(r.plaid_account_id) ?? [];
    list.push(r);
    byAcct.set(r.plaid_account_id, list);
  }
  for (const id of ids) out.set(id, paidSinceLastDraw(byAcct.get(id) ?? []));
  return out;
}
