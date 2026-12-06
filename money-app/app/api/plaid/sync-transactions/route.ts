import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncPlaidItem } from "@/lib/plaid-sync";
import { syncLiabilities } from "@/lib/plaid-liabilities";
import { itemRefreshHoursMap, BALANCE_MAX_AGE_HOURS } from "@/lib/plaid-balances";
import { forceRefreshTransactions } from "@/lib/plaid-refresh";

export const runtime = "nodejs";
export const maxDuration = 300;

// POST /api/plaid/sync-transactions
// Body (optional): { itemId?: string, force?: boolean }
// Pulls transactions from Plaid for one item (or all the user's items).
// `force` = the user clicked Sync themselves: ask Plaid to re-pull from the
// bank first (billed, throttled — see lib/plaid-refresh.ts). Automatic
// page-load syncs must NOT set it.
export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let onlyItemId: string | undefined;
  let force = false;
  try {
    const body = (await req.json().catch(() => ({}))) as { itemId?: string; force?: boolean };
    onlyItemId = body.itemId;
    force = body.force === true;
  } catch {
    // ignore
  }

  let q = supabase
    .from("plaid_items")
    .select("id, access_token, cursor, scope, is_manual, institution_name, liabilities_synced_at, status, transactions_refreshed_at")
    .eq("user_id", user.id)
    .eq("is_manual", false);
  if (onlyItemId) q = q.eq("id", onlyItemId);

  const { data: items, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!items?.length) {
    return NextResponse.json({ ok: true, added: 0, modified: 0, removed: 0 });
  }

  // We used to call /transactions/refresh + sleep 45s here to force-pull fresh
  // data from each institution. That's a paid Plaid call AND a 45s user wait.
  // With webhooks live, Plaid pushes SYNC_UPDATES_AVAILABLE when new data lands,
  // so /transactions/sync below already returns the freshest cached state.
  // This route fires on page loads and every "Sync" button, so throttle the
  // billed /liabilities/get the same way the cron does — debt balances still
  // refresh for free via /transactions/sync; only the billed pull is gated.
  const refreshHours = await itemRefreshHoursMap(supabase);

  // On an explicit Sync click, make Plaid go pull from the bank BEFORE the sync
  // loop below. Without this the sync just re-reads Plaid's cached snapshot,
  // which for most banks is refreshed only once a day — so an evening click
  // could never surface that afternoon's pending charges.
  const forced = force ? await forceRefreshTransactions(supabase, items) : null;

  let totalAdded = 0;
  let totalModified = 0;
  let totalRemoved = 0;
  const itemResults: Record<string, unknown>[] = [];

  for (const item of items) {
    const result = await syncPlaidItem(supabase, user.id, item);
    totalAdded += result.added;
    totalModified += result.modified;
    totalRemoved += result.removed;

    const liab = await syncLiabilities(supabase, user.id, item, {
      maxAgeHours: refreshHours.get(item.id) ?? BALANCE_MAX_AGE_HOURS.cron,
    });

    itemResults.push({
      institution: (item as { institution_name?: string }).institution_name ?? item.id,
      added: result.added,
      upserted: result.upserted,
      deduped: result.deduped,
      liabilities_synced: liab.synced,
      ...(result.error ? { error: result.error } : {}),
      ...(result.upsertError ? { upsertError: result.upsertError } : {}),
      ...(liab.error ? { liabilities_error: liab.error } : {}),
    });
  }

  const errors = itemResults.filter((r) => r.error || r.upsertError);
  return NextResponse.json({
    ok: errors.length === 0,
    added: totalAdded,
    modified: totalModified,
    removed: totalRemoved,
    items: itemResults,
    ...(forced
      ? {
          refreshed: forced.refreshed.length,
          refreshSkipped: forced.skipped,
          refreshCapped: forced.capped,
          ...(forced.errors.length ? { refreshErrors: forced.errors } : {}),
        }
      : {}),
    ...(errors.length ? { errors } : {}),
  });
}
