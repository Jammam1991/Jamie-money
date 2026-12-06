import type { SupabaseClient } from "@supabase/supabase-js";

// Server-side companion to lib/data-freshness.ts: "how old is the oldest thing
// on this page", for the sync badges.
//
// `plaid_accounts.last_updated` is stamped every time a sync brings data back
// from a bank, so it tracks the DATA. `plaid_items.last_synced_at` only tracks
// when we last asked — it bumps on every page load even when Plaid replays the
// same day-old snapshot, which is how a header could read "Synced 7m ago" while
// the account was missing that afternoon's pending charges.
//
// Only spending accounts count: term loans and investment accounts genuinely
// change once a month, and letting them set the floor would leave the badge
// permanently amber.

type AcctRow = {
  last_updated: string | null;
  scope: string | null;
  plaid_items: { scope: string | null; is_manual: boolean | null } | null;
};

export async function getDataAsOf(
  supabase: SupabaseClient,
  side: "personal" | "business" | "all",
): Promise<string | null> {
  const { data } = await supabase
    .from("plaid_accounts")
    .select("last_updated, scope, plaid_items(scope, is_manual)")
    .eq("is_hidden", false)
    .in("type", ["depository", "credit"]);

  let oldest: string | null = null;
  for (const raw of (data ?? []) as unknown as AcctRow[]) {
    const item = raw.plaid_items;
    // Manual accounts are hand-maintained — they have no bank to be stale from.
    if (!raw.last_updated || !item || item.is_manual) continue;
    if (side !== "all") {
      // Same precedence as the sync writer: the account's own scope wins over
      // its bank's, so a personal card living under a business login is judged
      // on the side it actually shows up on.
      const effective = raw.scope ?? item.scope ?? "personal";
      const acctSide = effective === "business" ? "business" : "personal";
      if (acctSide !== side) continue;
    }
    if (!oldest || raw.last_updated < oldest) oldest = raw.last_updated;
  }
  return oldest;
}
