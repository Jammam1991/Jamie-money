import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { plaidClient } from "@/lib/plaid/server";

export const runtime = "nodejs";

// POST /api/plaid/remove
// Body: { itemId: string }  — the row id in plaid_items (uuid)
// Calls /item/remove on Plaid's side, then deletes the row (cascades to accounts).
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let itemId: string;
  try {
    const body = (await req.json()) as { itemId?: string };
    if (!body?.itemId) return NextResponse.json({ error: "missing_item_id" }, { status: 400 });
    itemId = body.itemId;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const { data: item } = await supabase
    .from("plaid_items")
    .select("access_token, is_manual")
    .eq("id", itemId)
    .single();
  if (!item) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Best-effort remove from Plaid's side. If it fails (already removed, etc.) we
  // still proceed to clear the local row so the user can move on. Manual items
  // have no access_token — skip the Plaid call entirely.
  if (!item.is_manual && item.access_token) {
    try {
      await plaidClient().itemRemove({ access_token: item.access_token });
    } catch {
      // ignore
    }
  }

  const { error } = await supabase.from("plaid_items").delete().eq("id", itemId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
