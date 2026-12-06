import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncInvestmentHoldings } from "@/lib/plaid-investments";

export const runtime = "nodejs";

// POST /api/plaid/sync-investments
// Body (optional): { itemId?: string }  — omit to sync all items for the user
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({})) as { itemId?: string };

  const query = supabase
    .from("plaid_items")
    .select("id, access_token")
    .eq("user_id", user.id)
    .eq("is_manual", false)
    .neq("status", "removed");

  if (body.itemId) query.eq("id", body.itemId);

  const { data: items, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!items?.length) return NextResponse.json({ ok: true, synced: 0 });

  let totalHoldings = 0;
  const results: Record<string, unknown> = {};

  for (const item of items) {
    const result = await syncInvestmentHoldings(supabase, user.id, item);
    totalHoldings += result.holdings;
    results[item.id] = result;
  }

  return NextResponse.json({ ok: true, synced: items.length, holdings: totalHoldings, results });
}
