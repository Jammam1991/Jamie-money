import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { plaidClient } from "@/lib/plaid/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST /api/plaid/refresh-business
// Calls Plaid /transactions/refresh on every non-manual business-scoped item,
// then resets their cursor to null so the next sync re-fetches all history.
// After this returns, Plaid fires SYNC_UPDATES_AVAILABLE webhooks which
// trigger a full re-sync automatically (or hit sync-transactions manually).
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { data: items, error } = await supabase
    .from("plaid_items")
    .select("id, access_token, institution_name, scope")
    .eq("user_id", user.id)
    .eq("scope", "business")
    .eq("is_manual", false);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!items?.length) return NextResponse.json({ ok: true, refreshed: 0 });

  const results = await Promise.allSettled(
    items
      .filter((item) => item.access_token)
      .map(async (item) => {
        try {
          await plaidClient().transactionsRefresh({ access_token: item.access_token });
          await supabase.from("plaid_items").update({ cursor: null }).eq("id", item.id);
          return { institution: item.institution_name ?? item.id, ok: true };
        } catch (err) {
          const e = err as { response?: { data?: { error_code?: string; error_message?: string } }; message?: string };
          return {
            institution: item.institution_name ?? item.id,
            ok: false,
            error_code: e.response?.data?.error_code ?? "UNKNOWN",
            error_message: e.response?.data?.error_message ?? e.message ?? String(err),
          };
        }
      })
  );

  const allResults = results
    .filter((r) => r.status === "fulfilled")
    .map((r) => (r as PromiseFulfilledResult<{ institution: string; ok: boolean; error_code?: string; error_message?: string }>).value);

  return NextResponse.json({
    ok: allResults.every((r) => r.ok),
    results: allResults,
  });
}
