import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { BALANCE_MAX_AGE_HOURS } from "@/lib/plaid-balances";
import { ALLOWED_REFRESH_HOURS } from "@/lib/refresh-frequency";

export const runtime = "nodejs";

// PATCH /api/accounts/balance-refresh
// Sets a per-account billed-refresh cadence. This one setting governs all three
// billed Plaid products for the account's bank (balance, liabilities,
// investments), since Plaid bills per bank — see supabase/add_balance_refresh_hours.sql.
//   { account_id, hours: 20 | 72 | 336 | 720 }  → that explicit cadence
//   { account_id, hours: null }                 → weekly default
//   { account_id, daily: boolean }              → legacy: true=daily, false=weekly
export async function PATCH(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { account_id?: string; hours?: number | null; daily?: boolean };
  try {
    body = (await req.json()) as { account_id?: string; hours?: number | null; daily?: boolean };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (!body.account_id) {
    return NextResponse.json({ error: "missing_account_id" }, { status: 400 });
  }

  // Resolve the target cadence. Prefer the new `hours` field; fall back to the
  // legacy `daily` boolean so any older client keeps working.
  let nextHours: number | null;
  if ("hours" in body && body.hours !== undefined) {
    if (body.hours === null) {
      nextHours = null;
    } else if (typeof body.hours === "number" && ALLOWED_REFRESH_HOURS.has(body.hours)) {
      nextHours = body.hours;
    } else {
      return NextResponse.json({ error: "invalid_hours" }, { status: 400 });
    }
  } else if (typeof body.daily === "boolean") {
    nextHours = body.daily ? BALANCE_MAX_AGE_HOURS.daily : null;
  } else {
    return NextResponse.json({ error: "missing_hours" }, { status: 400 });
  }

  // Verify the account belongs to this user.
  const { data: acct, error: acctErr } = await supabase
    .from("plaid_accounts")
    .select("id")
    .eq("id", body.account_id)
    .eq("user_id", user.id)
    .single();
  if (acctErr || !acct) {
    return NextResponse.json({ error: "account_not_found" }, { status: 404 });
  }

  const { error: updateErr } = await supabase
    .from("plaid_accounts")
    .update({ balance_refresh_hours: nextHours })
    .eq("id", body.account_id)
    .eq("user_id", user.id);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
