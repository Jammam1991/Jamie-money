import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

// POST /api/plaid/reset-cursors
// Resets the sync cursor to null for all non-manual Plaid items that have
// credit or loan accounts, so the next sync re-fetches their full history.
// Safe to run multiple times — only affects cursor, not stored transactions.
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Find item IDs that have at least one credit or loan account
  const { data: accts } = await supabase
    .from("plaid_accounts")
    .select("item_id")
    .eq("user_id", user.id)
    .in("type", ["credit", "loan"]);

  const itemIds = [...new Set((accts ?? []).map((a) => a.item_id as string))];

  if (!itemIds.length) {
    return NextResponse.json({ ok: true, reset: 0 });
  }

  const { data: updated, error } = await supabase
    .from("plaid_items")
    .update({ cursor: null })
    .eq("user_id", user.id)
    .eq("is_manual", false)
    .in("id", itemIds)
    .select("id, institution_name");

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    ok: true,
    reset: updated?.length ?? 0,
    items: (updated ?? []).map((i) => i.institution_name),
  });
}
