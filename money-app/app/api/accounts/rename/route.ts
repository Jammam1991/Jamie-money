import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buildAccountLabel, normalizeAccountRow } from "@/lib/account-classify";

export const runtime = "nodejs";

// PATCH /api/accounts/rename
// Sets a custom display name for any account (Plaid or manual).
// Updates the custom_name column — Plaid syncs never touch it, so
// the edit survives re-syncs.
//
// The rename CASCADES to `transactions.category`. Transfers store the
// counterparty's display label by value ("Transfer:<label>"), not by id, so a
// rename used to strand every previously-categorized row under the old
// spelling — which then reappeared in the category picker as a second,
// duplicate entry alongside the new name.
export async function PATCH(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { account_id?: string; name?: string };
  try {
    body = (await req.json()) as { account_id?: string; name?: string };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (!body.account_id) {
    return NextResponse.json({ error: "missing_account_id" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  // Empty string clears the custom name (reverts to bank name).
  const custom_name = name === "" ? null : name;

  // Read the row BEFORE the update so we know the label transfers were filed
  // under. Without the old label there's nothing to search for afterwards.
  const { data: before } = await supabase
    .from("plaid_accounts")
    .select("name, custom_name, plaid_items(institution_name)")
    .eq("id", body.account_id)
    .eq("user_id", user.id)
    .maybeSingle();

  const { error } = await supabase
    .from("plaid_accounts")
    .update({ custom_name, last_updated: new Date().toISOString() })
    .eq("id", body.account_id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let recategorized = 0;
  if (before) {
    const row = normalizeAccountRow(before);
    const oldLabel = buildAccountLabel(row);
    const newLabel = buildAccountLabel({ ...row, custom_name });
    if (oldLabel && newLabel && oldLabel !== newLabel) {
      // Both spellings are in play: "Transfer:<label>" is what the picker
      // writes, and a few older sync paths stored the bare label. Rewrite each
      // to the same form it was stored in.
      for (const [from, to] of [
        [`Transfer:${oldLabel}`, `Transfer:${newLabel}`],
        [oldLabel, newLabel],
      ]) {
        const { data: touched } = await supabase
          .from("transactions")
          .update({ category: to })
          .eq("user_id", user.id)
          .eq("category", from)
          .select("id");
        recategorized += touched?.length ?? 0;
      }
      // Best-effort: the old label may also exist as a saved custom category.
      // Deleting rather than renaming avoids colliding with an existing row
      // for the new label (custom_categories is unique per user+name).
      await supabase
        .from("custom_categories")
        .delete()
        .eq("user_id", user.id)
        .in("name", [`Transfer:${oldLabel}`, oldLabel]);
    }
  }

  return NextResponse.json({ ok: true, recategorized });
}
