import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { refreshPlaidItem, syncPlaidItem } from "@/lib/plaid-sync";
import { requireCronAuth } from "@/lib/api-auth";

export const runtime = "nodejs";
export const maxDuration = 300;

// POST /api/plaid/refresh
// Body: { itemId: string } — the plaid_items.id (UUID) to refresh.
//
// Calls Plaid's /transactions/refresh to force the institution to push fresh
// data, waits a short window for Plaid to fetch and surface it, then runs a
// /transactions/sync against the item to pull whatever just landed. Returns
// before/after transaction counts so the caller can confirm new data arrived.
//
// Use when a transaction is known to exist at the bank but isn't yet showing
// in MoneyApp — usually because Plaid's cached snapshot is older than the
// bank's most-recent posting.
//
// Auth: same as cron routes — Bearer CRON_SECRET only.
export async function POST(req: Request) {
  const denied = await requireCronAuth(req);
  if (denied) return denied;

  let itemId: string | undefined;
  try {
    const body = (await req.json()) as { itemId?: string };
    itemId = body.itemId;
  } catch {
    // ignore
  }
  if (!itemId) {
    return NextResponse.json({ error: "itemId required" }, { status: 400 });
  }

  const supabase = createServiceClient();
  const { data: item, error } = await supabase
    .from("plaid_items")
    .select("id, user_id, access_token, cursor, scope, institution_name, status")
    .eq("id", itemId)
    .single();
  if (error || !item) {
    return NextResponse.json({ error: "item not found" }, { status: 404 });
  }
  if (!item.access_token) {
    return NextResponse.json({ error: "no access_token on item" }, { status: 400 });
  }

  // Ask Plaid to repull from the institution.
  await refreshPlaidItem(item.access_token);

  // Give Plaid time to fetch & surface — institution fetches typically take
  // 10-30s. 45s covers most cases without overrunning the function timeout.
  const waitMs = 45000;
  await new Promise((r) => setTimeout(r, waitMs));

  // Now pull whatever just landed.
  const result = await syncPlaidItem(supabase, item.user_id!, item);

  return NextResponse.json({
    ok: true,
    institution: item.institution_name,
    waitedMs: waitMs,
    ...result,
  });
}
