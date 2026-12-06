import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

// PATCH /api/accounts/exclude-transactions
// Toggles default_exclude_transactions on a plaid account.
// When enabling, bulk-sets exclusion=true on all existing transactions for that account
// (both personal transactions table and business_bank_feed).
// Individual transactions can still be manually un-excluded afterward.
export async function PATCH(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { account_id?: string; default_exclude_transactions?: boolean };
  try {
    body = (await req.json()) as { account_id?: string; default_exclude_transactions?: boolean };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (!body.account_id) {
    return NextResponse.json({ error: "missing_account_id" }, { status: 400 });
  }
  if (typeof body.default_exclude_transactions !== "boolean") {
    return NextResponse.json({ error: "missing_default_exclude_transactions" }, { status: 400 });
  }

  // Verify the account belongs to this user
  const { data: acct, error: acctErr } = await supabase
    .from("plaid_accounts")
    .select("id")
    .eq("id", body.account_id)
    .eq("user_id", user.id)
    .single();

  if (acctErr || !acct) {
    return NextResponse.json({ error: "account_not_found" }, { status: 404 });
  }

  // Update the account flag
  const { error: updateErr } = await supabase
    .from("plaid_accounts")
    .update({ default_exclude_transactions: body.default_exclude_transactions, last_updated: new Date().toISOString() })
    .eq("id", body.account_id)
    .eq("user_id", user.id);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  // When turning on, bulk-exclude all existing transactions for this account.
  // Either bulk update failing must surface — returning { ok: true } anyway
  // would leave the flag on while the existing rows stay un-excluded.
  if (body.default_exclude_transactions) {
    const { error: txErr } = await supabase
      .from("transactions")
      .update({ exclusion: true })
      .eq("plaid_account_id", body.account_id)
      .eq("user_id", user.id)
      .eq("exclusion", false);
    if (txErr) {
      return NextResponse.json({ error: `bulk-exclude transactions: ${txErr.message}` }, { status: 500 });
    }

    const { error: feedErr } = await supabase
      .from("business_bank_feed")
      .update({ exclusion: true })
      .eq("plaid_account_id", body.account_id)
      .eq("user_id", user.id)
      .eq("exclusion", false);
    if (feedErr) {
      return NextResponse.json({ error: `bulk-exclude bank feed: ${feedErr.message}` }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true });
}
