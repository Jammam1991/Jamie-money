import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

// PATCH /api/accounts/exclude
// Toggles is_excluded on a plaid/manual account.
// Excluded accounts still exist and are visible but are separated into an
// "Excluded Accounts" section in the sidebar (useful for business accounts
// that shouldn't count toward personal totals).
export async function PATCH(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { account_id?: string; is_excluded?: boolean };
  try {
    body = (await req.json()) as { account_id?: string; is_excluded?: boolean };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (!body.account_id) {
    return NextResponse.json({ error: "missing_account_id" }, { status: 400 });
  }
  if (typeof body.is_excluded !== "boolean") {
    return NextResponse.json({ error: "missing_is_excluded" }, { status: 400 });
  }

  const { error } = await supabase
    .from("plaid_accounts")
    .update({ is_excluded: body.is_excluded, last_updated: new Date().toISOString() })
    .eq("id", body.account_id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
