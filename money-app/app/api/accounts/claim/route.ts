import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export const runtime = "nodejs";

// GET /api/accounts/claim?account_id=<uuid>
// Returns the unclaimed transaction `account` strings for this user, with
// row counts. The modal uses this to render checkboxes.
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // We need distinct account names + counts for transactions where
  // plaid_account_id IS NULL. Supabase doesn't have a clean group-by for the
  // anon client, so pull every row (paged past PostgREST's 1k cap) and
  // aggregate in JS.
  const { data, error } = await fetchAllRows((from, to) =>
    supabase
      .from("transactions")
      .select("account")
      .eq("user_id", user.id)
      .is("plaid_account_id", null)
      .order("id", { ascending: true })
      .range(from, to),
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const counts = new Map<string, number>();
  for (const r of data ?? []) {
    if (!r.account) continue;
    counts.set(r.account, (counts.get(r.account) ?? 0) + 1);
  }
  const entries = [...counts.entries()]
    .map(([account, count]) => ({ account, count }))
    .sort((a, b) => b.count - a.count);

  return NextResponse.json({ unclaimed: entries });
}

// POST /api/accounts/claim
// Body: { account_id: string, account_strings: string[] }
// Sets plaid_account_id on every transaction belonging to this user whose
// `account` text is in the provided list and which is currently unclaimed.
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { account_id?: string; account_strings?: string[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (!body.account_id || !Array.isArray(body.account_strings) || body.account_strings.length === 0) {
    return NextResponse.json({ error: "missing_fields" }, { status: 400 });
  }

  // Confirm the account belongs to this user.
  const { data: acct, error: lookupErr } = await supabase
    .from("plaid_accounts")
    .select("id")
    .eq("id", body.account_id)
    .eq("user_id", user.id)
    .single();
  if (lookupErr || !acct) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const { error: updateErr, count } = await supabase
    .from("transactions")
    .update({ plaid_account_id: body.account_id }, { count: "exact" })
    .eq("user_id", user.id)
    .is("plaid_account_id", null)
    .in("account", body.account_strings);
  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, updated: count ?? 0 });
}

// DELETE /api/accounts/claim
// Body: { account_id: string }
// Releases all transactions currently claimed by this account back to
// "unclaimed" (sets plaid_account_id back to NULL).
export async function DELETE(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { account_id?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  if (!body.account_id) {
    return NextResponse.json({ error: "missing_account_id" }, { status: 400 });
  }

  const { error, count } = await supabase
    .from("transactions")
    .update({ plaid_account_id: null }, { count: "exact" })
    .eq("user_id", user.id)
    .eq("plaid_account_id", body.account_id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, released: count ?? 0 });
}
