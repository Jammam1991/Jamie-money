import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { autoMatchAccounts } from "@/app/personal/upload/actions";
import { setManualAccountBalance } from "@/lib/manual-account-balance";

export const runtime = "nodejs";

// Plaid's account "type" taxonomy — we accept the same values for manual
// accounts so the existing UI grouping (Banking / Credit / Loans / ...) just
// works.
const ALLOWED_TYPES = new Set(["depository", "credit", "loan", "investment", "asset", "other"]);

type CreateBody = {
  institution_name?: string;
  account_name?: string;
  type?: string;
  subtype?: string | null;
  mask?: string | null;
  current_balance?: number | string | null;
  iso_currency_code?: string | null;
  scope?: "personal" | "business";
};

type UpdateBody = {
  account_id?: string;
  name?: string;
  current_balance?: number | string | null;
  is_hidden?: boolean;
};

// POST /api/accounts/manual
// Creates a manual plaid_items row + a manual plaid_accounts row.
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  const institutionName = (body.institution_name ?? "").trim();
  const accountName = (body.account_name ?? "").trim();
  const type = (body.type ?? "").trim().toLowerCase();
  const subtype = body.subtype ? body.subtype.trim().toLowerCase() : null;
  const mask = body.mask ? body.mask.replace(/\D/g, "").slice(-4) || null : null;
  const currency = (body.iso_currency_code ?? "USD").trim().toUpperCase() || "USD";
  const scope = body.scope === "business" ? "business" : "personal";

  if (!accountName) {
    return NextResponse.json({ error: "missing_account_name" }, { status: 400 });
  }
  if (!ALLOWED_TYPES.has(type)) {
    return NextResponse.json({ error: "invalid_type" }, { status: 400 });
  }

  const balance =
    body.current_balance == null || body.current_balance === ""
      ? null
      : Number(body.current_balance);
  if (balance != null && !Number.isFinite(balance)) {
    return NextResponse.json({ error: "invalid_balance" }, { status: 400 });
  }

  const itemSyntheticId = `manual:${randomUUID()}`;
  const accountSyntheticId = `manual:${randomUUID()}`;
  const now = new Date().toISOString();

  // 1. Create the synthetic Plaid item
  const { data: item, error: itemErr } = await supabase
    .from("plaid_items")
    .insert({
      user_id: user.id,
      item_id: itemSyntheticId,
      access_token: null,
      institution_id: null,
      institution_name: institutionName || "Manual",
      status: "good",
      is_manual: true,
      scope,
      last_synced_at: now,
    })
    .select("id")
    .single();
  if (itemErr || !item) {
    return NextResponse.json(
      { error: "db_item_insert_failed", details: itemErr?.message },
      { status: 500 },
    );
  }

  // 2. Create the account
  const { data: account, error: acctErr } = await supabase
    .from("plaid_accounts")
    .insert({
      user_id: user.id,
      item_id: item.id,
      plaid_account_id: accountSyntheticId,
      name: accountName,
      official_name: null,
      mask,
      type,
      subtype,
      current_balance: balance,
      available_balance: null,
      iso_currency_code: currency,
      scope,
      last_updated: now,
    })
    .select("id")
    .single();
  if (acctErr || !account) {
    // Roll back the item if account creation failed
    await supabase.from("plaid_items").delete().eq("id", item.id);
    return NextResponse.json(
      { error: "db_account_insert_failed", details: acctErr?.message },
      { status: 500 },
    );
  }

  // Claim any previously-imported CSV transactions whose `account` string
  // matches the new account name (e.g. Simplifi's "Cash"). Non-fatal.
  await autoMatchAccounts(user.id);

  // An opening balance becomes an adjustment row too, or the first
  // transaction added would recompute the balance from the rows and lose it.
  if (typeof balance === "number" && Number.isFinite(balance) && balance !== 0) {
    const balErr = await setManualAccountBalance(supabase, user.id, account.id as string, balance);
    if (balErr) console.error("[manual account] opening balance row failed", balErr);
  }

  return NextResponse.json({ ok: true, item_id: item.id, account_id: account.id });
}

// PATCH /api/accounts/manual
// Updates the balance / name / hidden flag for a manual account.
export async function PATCH(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: UpdateBody;
  try {
    body = (await req.json()) as UpdateBody;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (!body.account_id) {
    return NextResponse.json({ error: "missing_account_id" }, { status: 400 });
  }

  // Confirm the account belongs to a manual item owned by this user.
  const { data: existing, error: lookupErr } = await supabase
    .from("plaid_accounts")
    .select("id, item_id, plaid_items!inner(is_manual, user_id)")
    .eq("id", body.account_id)
    .eq("user_id", user.id)
    .single();
  if (lookupErr || !existing) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  // Supabase typed the joined relation as an array | object depending on the
  // codegen — handle both shapes.
  const joined = Array.isArray(existing.plaid_items)
    ? existing.plaid_items[0]
    : existing.plaid_items;
  if (!joined?.is_manual) {
    return NextResponse.json({ error: "not_manual" }, { status: 400 });
  }

  const updates: Record<string, unknown> = { last_updated: new Date().toISOString() };
  if (typeof body.name === "string" && body.name.trim()) {
    updates.name = body.name.trim();
  }
  // A typed balance becomes an adjustment row (see lib/manual-account-balance.ts):
  // written straight onto the account it was lost at the next transaction edit.
  let balanceToSet: number | null = null;
  if (body.current_balance !== undefined) {
    if (body.current_balance === null || body.current_balance === "") {
      updates.current_balance = null;
    } else {
      const n = Number(body.current_balance);
      if (!Number.isFinite(n)) {
        return NextResponse.json({ error: "invalid_balance" }, { status: 400 });
      }
      balanceToSet = n;
    }
  }
  if (typeof body.is_hidden === "boolean") {
    updates.is_hidden = body.is_hidden;
  }

  const { error } = await supabase
    .from("plaid_accounts")
    .update(updates)
    .eq("id", body.account_id)
    .eq("user_id", user.id);
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (balanceToSet !== null) {
    const balErr = await setManualAccountBalance(supabase, user.id, body.account_id, balanceToSet);
    if (balErr) return NextResponse.json({ error: balErr }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
