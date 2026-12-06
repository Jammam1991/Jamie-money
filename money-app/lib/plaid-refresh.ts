import type { SupabaseClient } from "@supabase/supabase-js";
import { plaidClient } from "./plaid/server";

// --- Why this file exists -------------------------------------------------
// /transactions/sync returns Plaid's CACHED copy of a bank's data. Plaid only
// re-pulls from most institutions about once a day (Bank of America lands at
// ~noon PT, drifting a few minutes later each day), so clicking "Sync" at 8pm
// re-read the same noon snapshot: the badge said "Synced 7m ago" while the
// account was missing that afternoon's pending holds, and the balance was the
// noon balance.
//
// /transactions/refresh is the escape hatch — it makes Plaid go pull from the
// bank right now. It is BILLED (~$0.12 per bank), so it only ever runs on an
// explicit "Sync" click (never the automatic page-load sync) and is bounded by
// three guards below.

// Hard monthly ceiling on billed refresh calls, enforced atomically by
// claim_plaid_product_call(). 150 × $0.12 ≈ $18/mo worst case. Once hit, the
// app quietly serves Plaid's cached snapshot until the 1st, exactly like the
// balance cap does. Tallied under `transactions_refresh` in plaid_api_usage so
// it shows up in the Settings → Accounts usage panel.
export const REFRESH_CALL_CAP = 150;
export const REFRESH_PRODUCT = "transactions_refresh";

// Per-bank throttle: a second click inside this window re-reads what we already
// pulled instead of re-billing that bank.
export const REFRESH_THROTTLE_HOURS = 3;

// Only refresh a bank whose data actually looks stale. `plaid_accounts.
// last_updated` is written every time a sync brings data back, so it doubles as
// "when did this bank last tell us anything".
export const REFRESH_DATA_STALE_HOURS = 3;

// Ceiling per click. /transactions/refresh blocks until the extraction finishes
// (10–30s per bank), so this also keeps the request inside the 300s route
// budget — and stops one click from billing every connected bank at once.
export const REFRESH_MAX_PER_CALL = 6;

// Statuses where a Plaid call would just fail — don't waste a billed slot.
const UNSYNCABLE_STATUSES = new Set([
  "item_login_required",
  "pending_expiration",
  "removed",
]);

export type RefreshableItem = {
  id: string;
  access_token: string | null;
  is_manual?: boolean | null;
  status?: string | null;
  institution_name?: string | null;
  transactions_refreshed_at?: string | null;
};

export type RefreshResult = {
  /** Item ids Plaid was actually asked to re-pull. */
  refreshed: string[];
  /** Institutions skipped because their data is recent or they were just refreshed. */
  skipped: number;
  /** True if the monthly cap stopped at least one refresh. */
  capped: boolean;
  errors: { item: string; error: string }[];
};

const hoursAgo = (h: number) => Date.now() - h * 60 * 60 * 1000;

// Newest "we heard from this bank" timestamp per item, in epoch ms.
async function newestDataTs(
  supabase: SupabaseClient,
  itemIds: string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (itemIds.length === 0) return out;
  const { data } = await supabase
    .from("plaid_accounts")
    .select("item_id, last_updated")
    .in("item_id", itemIds);
  for (const row of data ?? []) {
    const id = row.item_id as string | null;
    if (!id || !row.last_updated) continue;
    const ts = new Date(row.last_updated as string).getTime();
    const cur = out.get(id);
    if (cur === undefined || ts > cur) out.set(id, ts);
  }
  return out;
}

// Ask Plaid to re-pull from each stale bank NOW. Call this before the normal
// /transactions/sync loop: by the time refresh returns, the fresh transactions
// are in Plaid's cache and the sync that follows picks them up in the same
// request. Never throws — a bank that can't refresh just doesn't.
export async function forceRefreshTransactions(
  supabase: SupabaseClient,
  items: RefreshableItem[],
): Promise<RefreshResult> {
  const result: RefreshResult = { refreshed: [], skipped: 0, capped: false, errors: [] };

  const syncable = items.filter(
    (i) => i.access_token && !i.is_manual && !(i.status && UNSYNCABLE_STATUSES.has(i.status)),
  );
  if (syncable.length === 0) return result;

  const dataTs = await newestDataTs(supabase, syncable.map((i) => i.id));
  const staleBefore = hoursAgo(REFRESH_DATA_STALE_HOURS);
  const throttleBefore = hoursAgo(REFRESH_THROTTLE_HOURS);

  const eligible = syncable.filter((i) => {
    const lastRefresh = i.transactions_refreshed_at
      ? new Date(i.transactions_refreshed_at).getTime()
      : 0;
    if (lastRefresh > throttleBefore) return false;
    const seen = dataTs.get(i.id);
    // Never heard from it → definitely stale.
    return seen === undefined || seen < staleBefore;
  });
  result.skipped = syncable.length - eligible.length;

  // Stalest bank first, so a capped/truncated run spends its slots where the
  // data is worst rather than on whichever item the DB happened to return first.
  eligible.sort((a, b) => (dataTs.get(a.id) ?? 0) - (dataTs.get(b.id) ?? 0));

  const claimed: RefreshableItem[] = [];
  for (const item of eligible.slice(0, REFRESH_MAX_PER_CALL)) {
    const { data: allowed, error } = await supabase.rpc("claim_plaid_product_call", {
      p_product: REFRESH_PRODUCT,
      p_cap: REFRESH_CALL_CAP,
    });
    // Fail closed: a cap hit or an unreachable counter means serve the cache.
    if (error || allowed === false) {
      result.capped = true;
      break;
    }
    claimed.push(item);
  }
  if (claimed.length === 0) return result;

  // Stamp BEFORE the call so a bank that errors (or a request that times out
  // mid-refresh) still burns its throttle window instead of being retried on
  // every click.
  const stampedAt = new Date().toISOString();
  await supabase
    .from("plaid_items")
    .update({ transactions_refreshed_at: stampedAt })
    .in("id", claimed.map((i) => i.id));

  // Different institutions, so run them together — sequential would blow the
  // route budget at ~30s each.
  const settled = await Promise.allSettled(
    claimed.map((item) =>
      plaidClient().transactionsRefresh({ access_token: item.access_token as string }),
    ),
  );

  settled.forEach((r, idx) => {
    const item = claimed[idx];
    if (r.status === "fulfilled") {
      result.refreshed.push(item.id);
      return;
    }
    const e = r.reason as {
      response?: { data?: { error_code?: string; error_message?: string } };
      message?: string;
    };
    result.errors.push({
      item: item.institution_name ?? item.id,
      error: e?.response?.data?.error_code ?? e?.message ?? "refresh_failed",
    });
  });

  return result;
}
