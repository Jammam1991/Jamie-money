import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { refreshItemBalances, BALANCE_MAX_AGE_HOURS } from "@/lib/plaid-balances";
import { markPlaidItemHealthy } from "@/lib/plaid-sync";

export const runtime = "nodejs";

// POST /api/plaid/sync
// Body (optional): { itemId?: string }  — sync one item, otherwise all the user's items
// Refreshes account balances by calling /accounts/balance/get on each Item.
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let onlyItemId: string | undefined;
  try {
    const body = (await req.json().catch(() => ({}))) as { itemId?: string };
    onlyItemId = body.itemId;
  } catch {
    // ignore — sync all
  }

  let q = supabase
    .from("plaid_items")
    .select("id, access_token, is_manual")
    .eq("user_id", user.id)
    // Manual items have no access_token — Plaid can't sync them.
    .eq("is_manual", false);
  if (onlyItemId) q = q.eq("id", onlyItemId);
  const { data: items, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!items || items.length === 0) return NextResponse.json({ ok: true, synced: 0 });

  let synced = 0;
  for (const item of items) {
    if (!item.access_token) continue; // belt-and-suspenders for manual rows
    try {
      // Throttled: serves the cached balance if it was refreshed in the last
      // BALANCE_MAX_AGE_HOURS.manual hours, so reloads / double-clicks don't
      // re-bill all 16 banks at $0.10 each.
      const r = await refreshItemBalances(supabase, user.id, item, {
        maxAgeHours: BALANCE_MAX_AGE_HOURS.manual,
      });
      if (r.refreshed) {
        // Keeps a "pending_expiration" warning (see markPlaidItemHealthy).
        await markPlaidItemHealthy(supabase, item.id, {
          last_synced_at: new Date().toISOString(),
        });
        synced += r.accounts;
      }
    } catch (err) {
      const e = err as {
        response?: { data?: { error_code?: string; error_message?: string } };
        message?: string;
      };
      const ec = e.response?.data?.error_code ?? null;
      const em = e.response?.data?.error_message ?? e.message ?? "sync_failed";
      const status = ec === "ITEM_LOGIN_REQUIRED" ? "item_login_required" : "error";
      await supabase
        .from("plaid_items")
        .update({ status, error_code: ec, error_message: em })
        .eq("id", item.id);
    }
  }

  return NextResponse.json({ ok: true, synced });
}
