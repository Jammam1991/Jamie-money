import type { SupabaseClient } from "@supabase/supabase-js";
import { plaidClient } from "./plaid/server";
import { bumpPlaidUsage } from "./plaid-usage";

export type SyncHoldingsResult = {
  holdings: number;
  skipped?: boolean; // true when the item doesn't have the Investments product
  error?: string;
};

// Syncs investment holdings for one Plaid item.
// Upserts into investment_holdings by (user_id, plaid_account_id, security_id).
// Returns { skipped: true } if the item lacks the Investments product — not an error.
//
// opts.maxAgeHours (optional): throttle the BILLED /investments/holdings/get
// call. If holdings were refreshed within this window, skip the call and keep
// the last-synced holdings. Passed by the cron; omitted by the HOLDINGS webhook,
// which fires only on real changes and should always pull fresh.
export async function syncInvestmentHoldings(
  supabase: SupabaseClient,
  userId: string,
  item: { id: string; access_token: string | null; investments_synced_at?: string | null },
  opts: { maxAgeHours?: number; force?: boolean } = {},
): Promise<SyncHoldingsResult> {
  if (!item.access_token) return { holdings: 0, skipped: true };

  // Throttle: unlike liabilities there's no free fallback (holdings come only
  // from this call), so a fresh window simply serves the last-synced holdings.
  if (
    !opts.force &&
    opts.maxAgeHours != null &&
    item.investments_synced_at != null &&
    Date.now() - new Date(item.investments_synced_at).getTime() <
      opts.maxAgeHours * 60 * 60 * 1000
  ) {
    return { holdings: 0, skipped: true };
  }

  try {
    const resp = await plaidClient().investmentsHoldingsGet({
      access_token: item.access_token,
    });

    // Stamp the successful billed call so the throttle window opens, and count
    // it for the usage panel.
    await supabase
      .from("plaid_items")
      .update({ investments_synced_at: new Date().toISOString() })
      .eq("id", item.id);
    await bumpPlaidUsage(supabase, "investments");

    const { holdings, securities } = resp.data;
    if (!holdings.length) return { holdings: 0 };

    const secMap = new Map(securities.map((s) => [s.security_id, s]));

    const rows = holdings.map((h) => {
      const sec = secMap.get(h.security_id);
      return {
        user_id: userId,
        plaid_account_id: h.account_id,
        security_id: h.security_id,
        security_name: sec?.name ?? null,
        ticker_symbol: sec?.ticker_symbol ?? null,
        security_type: sec?.type ?? null,
        quantity: h.quantity,
        institution_price: h.institution_price,
        institution_value: h.institution_value,
        cost_basis: h.cost_basis ?? null,
        iso_currency_code: h.iso_currency_code ?? "USD",
        institution_price_as_of: h.institution_price_as_of ?? null,
        updated_at: new Date().toISOString(),
      };
    });

    const { error } = await supabase
      .from("investment_holdings")
      .upsert(rows, { onConflict: "user_id,plaid_account_id,security_id" });

    if (error) return { holdings: 0, error: error.message };

    // Remove stale holdings that Plaid no longer returns for this item's accounts
    const accountIds = [...new Set(rows.map((r) => r.plaid_account_id))];
    const currentSecurityKeys = new Set(rows.map((r) => `${r.plaid_account_id}::${r.security_id}`));

    const { data: existing } = await supabase
      .from("investment_holdings")
      .select("id, plaid_account_id, security_id")
      .eq("user_id", userId)
      .in("plaid_account_id", accountIds);

    const staleIds = (existing ?? [])
      .filter((e) => !currentSecurityKeys.has(`${e.plaid_account_id}::${e.security_id}`))
      .map((e) => e.id);

    if (staleIds.length) {
      await supabase.from("investment_holdings").delete().in("id", staleIds);
    }

    return { holdings: rows.length };
  } catch (err) {
    const e = err as { response?: { data?: { error_code?: string; error_message?: string } }; message?: string };
    const code = e.response?.data?.error_code ?? "";

    // These codes mean the item simply doesn't have the Investments product — not a real error.
    if (code === "UNAUTHORIZED_PRODUCT" || code === "PRODUCT_NOT_READY") {
      return { holdings: 0, skipped: true };
    }

    const message = e.response?.data?.error_message ?? e.message ?? "unknown";
    return { holdings: 0, error: message };
  }
}
