// A manual account's balance (Cash, a hand-entered loan) is the sum of its
// transactions: every add, edit and delete recomputes it from them.
//
// "Edit balance" used to write the number straight onto the account, so the
// very next change to one of its transactions recomputed it from the rows and
// threw the typed number away (and a loan's balance on the Debt page with it).
// It now posts a "Balance adjustment" row for the difference, so the rows add
// up to the number typed and stay that way.

import { randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { todayLocalISO } from "@/lib/date-utils";

export async function recomputeManualAccountBalance(
  supabase: SupabaseClient,
  userId: string,
  plaidAccountId: string,
): Promise<void> {
  const { data: row } = await supabase
    .from("plaid_accounts")
    .select("id, type, item_id, plaid_account_id, plaid_items!inner(is_manual)")
    .eq("id", plaidAccountId)
    .eq("user_id", userId)
    .single();
  if (!row) return;
  const item = Array.isArray(row.plaid_items) ? row.plaid_items[0] : row.plaid_items;
  if (!item?.is_manual) return;

  // Page through to avoid PostgREST's implicit 1000-row cap for users with
  // long histories on a manual account.
  const PAGE = 1000;
  let off = 0;
  let sumCents = 0;
  while (true) {
    const { data: rows } = await supabase
      .from("transactions")
      .select("amount")
      .eq("user_id", userId)
      .eq("plaid_account_id", plaidAccountId)
      // A split stores the parent AND its children, so counting both double-counts
      // every split against the stored balance.
      .eq("is_split_parent", false)
      .order("id")
      .range(off, off + PAGE - 1);
    if (!rows || rows.length === 0) break;
    for (const r of rows) sumCents += Math.round(Number(r.amount) * 100);
    if (rows.length < PAGE) break;
    off += PAGE;
  }

  const type = (row.type as string) ?? "";
  const signed = (type === "credit" || type === "loan" ? -sumCents : sumCents) / 100;
  await supabase
    .from("plaid_accounts")
    .update({ current_balance: signed, last_updated: new Date().toISOString() })
    .eq("id", plaidAccountId)
    .eq("user_id", userId);

  // Manual accounts are invisible to syncLiabilities() (every caller filters
  // `is_manual = false`), so a manual debt's `debt_accounts.balance` would
  // freeze forever while its ledger moves — see
  // [[project_debt_balance_sync_gaps]]. Carry the recomputed figure across
  // ourselves. `debt_accounts.plaid_account_id` stores the SYNTHETIC id
  // ("manual:<uuid>"), not the plaid_accounts row UUID we were passed.
  const syntheticId = (row.plaid_account_id as string | null) ?? null;
  if (syntheticId && (type === "credit" || type === "loan")) {
    await supabase
      .from("debt_accounts")
      .update({ balance: Math.abs(signed), updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("plaid_account_id", syntheticId);
  }
}

/** True when this plaid_accounts row belongs to a hand-made (manual) account. */
export async function isManualAccount(
  supabase: SupabaseClient,
  userId: string,
  plaidAccountId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("plaid_accounts")
    .select("id, plaid_items!inner(is_manual)")
    .eq("id", plaidAccountId)
    .eq("user_id", userId)
    .maybeSingle();
  const item = data ? (Array.isArray(data.plaid_items) ? data.plaid_items[0] : data.plaid_items) : null;
  return !!item?.is_manual;
}

/**
 * Set a manual account's balance to `desired` (as the account shows it: what's
 * in it, or what's owed on a card/loan) by adding one excluded "Balance
 * adjustment" row for the difference, then recomputing. Returns an error
 * message, or null.
 */
export async function setManualAccountBalance(
  supabase: SupabaseClient,
  userId: string,
  plaidAccountId: string,
  desired: number,
): Promise<string | null> {
  const { data: acct, error: acctErr } = await supabase
    .from("plaid_accounts")
    .select("id, name, type")
    .eq("id", plaidAccountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (acctErr) return acctErr.message;
  if (!acct) return "Account not found.";

  let sumCents = 0;
  for (let off = 0; ; off += 1000) {
    const { data: rows, error } = await supabase
      .from("transactions")
      .select("amount")
      .eq("user_id", userId)
      .eq("plaid_account_id", plaidAccountId)
      .eq("is_split_parent", false)
      .order("id")
      .range(off, off + 999);
    if (error) return error.message;
    for (const r of rows ?? []) sumCents += Math.round(Number(r.amount) * 100);
    if (!rows || rows.length < 1000) break;
  }

  // Same sign rule as the recompute: a card or loan shows the rows' sum
  // flipped (money owed is positive).
  const type = (acct.type as string) ?? "";
  const owed = type === "credit" || type === "loan";
  const wantCents = Math.round(desired * 100) * (owed ? -1 : 1);
  const diffCents = wantCents - sumCents;
  if (diffCents !== 0) {
    const { error } = await supabase.from("transactions").insert({
      user_id: userId,
      date: todayLocalISO(),
      account: acct.name,
      plaid_account_id: plaidAccountId,
      payee: "Balance adjustment",
      category: null,
      amount: diffCents / 100,
      // Kept out of spending and income; it only moves the balance.
      exclusion: true,
      reviewed: true,
      reviewed_at: new Date().toISOString(),
      usage: "Personal",
      notes: `Balance set to ${desired.toFixed(2)} with "Edit balance".`,
      source_hash: `balance-adjust:${randomUUID()}`,
      created_via: "balance_adjustment",
    });
    if (error) return error.message;
  }
  await recomputeManualAccountBalance(supabase, userId, plaidAccountId);
  return null;
}
