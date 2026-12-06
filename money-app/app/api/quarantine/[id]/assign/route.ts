import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { accountId } = await req.json() as { accountId: string };
  if (!accountId) return NextResponse.json({ error: "accountId required" }, { status: 400 });

  // Load quarantine row
  const { data: qtx, error: qtxErr } = await supabase
    .from("quarantined_transactions")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .is("resolved_at", null)
    .single();
  if (qtxErr || !qtx) return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Load target account
  const { data: acct, error: acctErr } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, scope, owner, default_exclude_transactions")
    .eq("id", accountId)
    .eq("user_id", user.id)
    .single();
  if (acctErr || !acct) return NextResponse.json({ error: "Account not found" }, { status: 404 });

  const scope: "personal" | "business" = acct.scope === "business" ? "business" : "personal";
  const acctName = (acct.custom_name as string | null) ?? (acct.name as string);

  // Insert errors must abort BEFORE marking the quarantine row resolved —
  // resolving a row whose insert failed loses the transaction permanently.
  if (scope === "personal") {
    const isLc =
      acct.owner === "lennon" ||
      /lennon court/i.test(acctName);

    const { error: insErr } = await supabase.from("transactions").insert({
      user_id: user.id,
      date: qtx.date,
      account: acctName,
      payee: qtx.payee,
      amount: qtx.amount,
      status: qtx.status,
      category: qtx.category ?? "Uncategorized",
      source_hash: qtx.source_hash,
      plaid_account_id: acct.id,
      usage: isLc ? "Lennon Court" : "Personal",
      created_via: "plaid",
      ...(acct.default_exclude_transactions ? { exclusion: true } : {}),
    });
    if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 });
  } else {
    const { error: insErr } = await supabase.from("business_bank_feed").insert({
      user_id: user.id,
      plaid_account_id: acct.id,
      plaid_transaction_id: qtx.source_hash,
      date: qtx.date,
      name: qtx.payee,
      merchant_name: qtx.payee,
      amount: qtx.amount,
      pending: qtx.status === "Pending",
      plaid_category: qtx.category ?? "Uncategorized",
      ...(acct.default_exclude_transactions ? { exclusion: true } : {}),
    });
    if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 });
  }

  // Mark resolved
  const { error: resolveErr } = await supabase
    .from("quarantined_transactions")
    .update({ resolved_at: new Date().toISOString(), resolution: "assigned" })
    .eq("id", id)
    .eq("user_id", user.id);
  if (resolveErr) return NextResponse.json({ error: resolveErr.message }, { status: 500 });

  return NextResponse.json({ ok: true, scope });
}
