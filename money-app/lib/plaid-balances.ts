import type { SupabaseClient } from "@supabase/supabase-js";
import { recordBalanceSnapshots } from "./balance-snapshots";
import { plaidClient } from "./plaid/server";

// --- Why this file exists -------------------------------------------------
// Plaid bills $0.10 for every /accounts/balance/get call, charged PER Item
// (per connected bank login), not per account. With ~16 connected banks, a
// single "refresh every bank" sweep = 16 billed calls. The app used to refresh
// all 16 daily (cron) AND on every manual "Sync" click with no throttle, which
// is how a month racked up 578 calls / $57.80.
//
// This helper is the single source of truth for balance refreshes. It serves
// the cached balance already sitting in `plaid_accounts.last_updated` unless it
// is older than `maxAgeHours`, so repeated clicks and overlapping cron/manual
// syncs never re-bill a bank that was just refreshed.
//
// Tune the windows below to trade freshness for cost (16 banks):
//   refresh every bank daily    ≈ 16 × 30 = 480 calls/mo
//   ... every 3 days            ≈ 160/mo
//   ... weekly                  ≈ 70/mo   ← current default
export const BALANCE_MAX_AGE_HOURS = {
  // Daily fallback cron: only re-bill a bank whose balance is older than
  // ~6.5 days, i.e. refresh each bank about weekly. This is the DEFAULT for
  // accounts with no per-account override (plaid_accounts.balance_refresh_hours).
  cron: 156,
  // Manual "Sync" clicks: serve cache if the balance was refreshed within the
  // last 12h so a reload / double-click doesn't re-bill all 16 banks.
  manual: 12,
  // High-use accounts opted into daily refresh via the Settings toggle. 20h
  // (not 24h) so a slightly-late daily cron run never skips the refresh.
  daily: 20,
};

// Hard ceiling on billed balance calls per calendar month (UTC), enforced
// atomically by the claim_balance_call() RPC. At $0.10/call this guarantees the
// monthly balance bill can never exceed $12.50 no matter how often Sync is
// clicked — once the cap is hit, every path serves cached balances until the
// 1st. See supabase/plaid_balance_usage.sql.
export const BALANCE_CALL_CAP = 125;

// Per-item effective refresh cadence (hours), derived from the per-account
// balance_refresh_hours override — the "Daily balance" toggle in Settings.
// A bank is billed per Item, so an item refreshes at the SOONEST cadence any of
// its accounts asks for: effective = MIN(account balance_refresh_hours). This
// single map governs ALL THREE billed products (balance, liabilities,
// investments) so one toggle makes an account's whole bank daily instead of
// weekly. Items with no override fall back to the weekly default at the call
// site. Wrapped in try/catch so a not-yet-migrated column can't break callers.
export async function itemRefreshHoursMap(
  supabase: SupabaseClient
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  try {
    const { data } = await supabase
      .from("plaid_accounts")
      .select("item_id, balance_refresh_hours")
      .not("balance_refresh_hours", "is", null);
    for (const row of data ?? []) {
      const h = Number(row.balance_refresh_hours);
      if (!row.item_id || !Number.isFinite(h)) continue;
      const cur = map.get(row.item_id);
      if (cur === undefined || h < cur) map.set(row.item_id, h);
    }
  } catch {
    // column not migrated yet — every item falls back to the weekly default
  }
  return map;
}

// Statuses where a Plaid call would just fail (and waste an attempt) — skip them.
const UNSYNCABLE_STATUSES = new Set([
  "item_login_required",
  "pending_expiration",
  "removed",
]);

type PlaidItemLike = {
  id: string;
  access_token: string | null;
  is_manual?: boolean | null;
  status?: string | null;
};

export type BalanceRefreshResult = {
  itemId: string;
  refreshed: boolean; // a Plaid call was made and balances were written
  cached: boolean; // skipped because the cached balance is still fresh
  skipped: boolean; // skipped because the item can't be synced (manual / bad status)
  accounts: number;
};

// Newest balance timestamp we have for an item, in epoch ms, or null if never.
async function newestBalanceTs(
  supabase: SupabaseClient,
  itemId: string
): Promise<number | null> {
  const { data } = await supabase
    .from("plaid_accounts")
    .select("last_updated")
    .eq("item_id", itemId)
    .order("last_updated", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  return data?.last_updated ? new Date(data.last_updated).getTime() : null;
}

// Refresh one Item's balances, but only if the cached copy is stale.
// Throws on a Plaid API error so callers can mark the item's status (matching
// the previous inline behavior). Returns what it did so callers can tally.
export async function refreshItemBalances(
  supabase: SupabaseClient,
  userId: string,
  item: PlaidItemLike,
  opts: { maxAgeHours: number; force?: boolean }
): Promise<BalanceRefreshResult> {
  const base = { itemId: item.id, refreshed: false, cached: false, skipped: false, accounts: 0 };

  // Manual items have no Plaid token; bad-status items would just error.
  if (!item.access_token || item.is_manual) return { ...base, skipped: true };
  if (item.status && UNSYNCABLE_STATUSES.has(item.status)) return { ...base, skipped: true };

  if (!opts.force) {
    const last = await newestBalanceTs(supabase, item.id);
    if (last !== null && Date.now() - last < opts.maxAgeHours * 60 * 60 * 1000) {
      return { ...base, cached: true };
    }
  }

  // Hard monthly spend cap. Claim a slot atomically; if the month is maxed out
  // (or the counter is unreachable), fail closed and serve cache rather than
  // risk billing past the guarantee.
  const { data: allowed, error: capErr } = await supabase.rpc("claim_balance_call", {
    p_cap: BALANCE_CALL_CAP,
  });
  if (capErr || allowed === false) {
    return { ...base, cached: true };
  }

  const resp = await plaidClient().accountsBalanceGet({ access_token: item.access_token });
  const updates = resp.data.accounts.map((a) => ({
    user_id: userId,
    item_id: item.id,
    plaid_account_id: a.account_id,
    name: a.name,
    official_name: a.official_name ?? null,
    mask: a.mask ?? null,
    type: a.type,
    subtype: a.subtype ?? null,
    current_balance: a.balances.current ?? null,
    available_balance: a.balances.available ?? null,
    credit_limit: a.balances.limit ?? null,
    iso_currency_code: a.balances.iso_currency_code ?? "USD",
    last_updated: new Date().toISOString(),
  }));
  if (updates.length > 0) {
    await supabase.from("plaid_accounts").upsert(updates, { onConflict: "plaid_account_id" });
    await recordBalanceSnapshots(
      supabase,
      userId,
      resp.data.accounts.map((a) => ({
        plaidAccountId: a.account_id,
        current: a.balances.current ?? null,
        available: a.balances.available ?? null,
        feedRows: 0,
      })),
      "live",
    );
  }
  return { ...base, refreshed: true, accounts: updates.length };
}
