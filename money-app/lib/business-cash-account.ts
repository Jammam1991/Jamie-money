import type { SupabaseClient } from "@supabase/supabase-js";

export type AcctRef = { id: string; path: string; classification: string };

// Resolve each Plaid account to the chart-of-accounts row that represents it,
// so the bank side of a rule-created entry posts to the right card.
//
// Matching is tried in order of confidence:
//   1. the user-set custom_name, then the raw "Name ••••mask" label, then name
//   2. failing that, the card's mask — a CoA path ending in "••••<mask>". Plaid
//      account names and CoA paths drift apart constantly (0860 is Plaid
//      "Business Credit Card - 0860" but CoA "US Bank Credit Card (JM) ••••0860"),
//      and without this fallback rules silently never fire on those accounts.
//      Only used when exactly one cash account carries that mask.
export async function buildCashAccountMap(
  supabase: SupabaseClient,
  userId: string,
  plaidAccountIds: string[],
): Promise<Map<string, AcctRef>> {
  const map = new Map<string, AcctRef>();
  if (plaidAccountIds.length === 0) return map;

  const { data: plaidAccts } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, mask")
    .in("id", plaidAccountIds);
  if (!plaidAccts?.length) return map;

  const { data: bizAccts } = await supabase
    .from("business_accounts")
    .select("id, path, classification, type")
    .eq("user_id", userId);
  if (!bizAccts?.length) return map;

  const byPath = new Map<string, AcctRef>(
    (bizAccts as Array<AcctRef & { type: string | null }>).map((a) => [a.path, a]),
  );
  const cashAccts = (bizAccts as Array<AcctRef & { type: string | null }>).filter(
    (a) => a.type === "bank" || a.type === "credit_card",
  );

  for (const pa of plaidAccts as Array<{
    id: string;
    name: string;
    custom_name: string | null;
    mask: string | null;
  }>) {
    const candidates = [
      pa.custom_name,
      `${pa.name}${pa.mask ? ` ••••${pa.mask}` : ""}`,
      pa.name,
    ].filter((c): c is string => Boolean(c));

    let hit = candidates.map((c) => byPath.get(c)).find(Boolean) ?? null;

    if (!hit && pa.mask) {
      const suffix = `••••${pa.mask}`;
      const masked = cashAccts.filter((a) => a.path.endsWith(suffix));
      // Ambiguous mask → leave unresolved rather than guess at the wrong card.
      if (masked.length === 1) hit = masked[0];
    }

    if (hit) map.set(pa.id, { id: hit.id, path: hit.path, classification: hit.classification });
  }

  return map;
}
