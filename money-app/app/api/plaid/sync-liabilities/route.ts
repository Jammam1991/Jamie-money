import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncLiabilities } from "@/lib/plaid-liabilities";

export const runtime = "nodejs";
export const maxDuration = 120;

// GET /api/plaid/sync-liabilities
// Manually triggers liabilities sync for all non-manual items (personal and business).
// Useful for seeding debt_accounts after the feature was first deployed.
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("unauthorized", { status: 401 });

  const { data: items } = await supabase
    .from("plaid_items")
    .select("id, access_token, scope")
    .eq("user_id", user.id)
    .eq("is_manual", false);

  const results: { institution?: string; synced: number; skipped: boolean; error?: string }[] = [];
  let totalSynced = 0;

  for (const item of items ?? []) {
    const r = await syncLiabilities(supabase, user.id, item);
    results.push({ synced: r.synced, skipped: r.skipped, ...(r.error ? { error: r.error } : {}) });
    totalSynced += r.synced;
  }

  return NextResponse.json({ ok: true, total_synced: totalSynced, items: results });
}
