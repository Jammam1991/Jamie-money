import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { followAccountTagsOnDebt } from "@/lib/debt-scope-follow";

export const runtime = "nodejs";

// PATCH /api/accounts/owner
// Assigns an account to a person (chris / jamie / joint / lennon).
// Pass null to clear the assignment. Plaid syncs never touch this column.
export async function PATCH(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { account_id?: string; owner?: string | null };
  try {
    body = (await req.json()) as { account_id?: string; owner?: string | null };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (!body.account_id) {
    return NextResponse.json({ error: "missing_account_id" }, { status: 400 });
  }

  const VALID_OWNERS = new Set(["chris", "jamie", "joint", "lennon"]);
  const owner =
    body.owner == null || body.owner === ""
      ? null
      : VALID_OWNERS.has(body.owner)
      ? body.owner
      : null;

  const { error } = await supabase
    .from("plaid_accounts")
    .update({ owner })
    .eq("id", body.account_id)
    .eq("user_id", user.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Move a linked debt to the new owner's tab now — the bank sync no longer
  // rewrites a debt's owner from the account tags.
  const debtErr = await followAccountTagsOnDebt(supabase, user.id, body.account_id);
  if (debtErr) console.error("[accounts/owner] debt scope follow failed", debtErr);

  return NextResponse.json({ ok: true });
}
