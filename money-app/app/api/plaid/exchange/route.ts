import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { plaidClient } from "@/lib/plaid/server";
import { syncInvestmentHoldings } from "@/lib/plaid-investments";
import { syncLiabilities } from "@/lib/plaid-liabilities";
import { carryDebtToReissuedCards } from "@/lib/plaid-card-reissue";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

type Body = {
  public_token: string;
  institution?: { institution_id?: string; name?: string };
  scope?: "personal" | "business";
};

// POST /api/plaid/exchange
// Body: { public_token: string, institution?: { institution_id, name } }
// Stores the resulting access_token + item, then pulls and persists accounts.
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  if (!body?.public_token) {
    return NextResponse.json({ error: "missing_public_token" }, { status: 400 });
  }

  try {
    // 1. Exchange public_token → access_token
    const exchange = await plaidClient().itemPublicTokenExchange({
      public_token: body.public_token,
    });
    const access_token = exchange.data.access_token;
    const item_id = exchange.data.item_id;

    // 2. Persist the Item (upsert by plaid item_id)
    const { data: item, error: itemErr } = await supabase
      .from("plaid_items")
      .upsert(
        {
          user_id: user.id,
          item_id,
          access_token,
          institution_id: body.institution?.institution_id ?? null,
          institution_name: body.institution?.name ?? null,
          status: "good",
          last_synced_at: new Date().toISOString(),
          scope: body.scope ?? "personal",
        },
        { onConflict: "item_id" },
      )
      .select("id")
      .single();
    if (itemErr || !item) {
      return NextResponse.json(
        { error: "db_item_upsert_failed", details: itemErr?.message },
        { status: 500 },
      );
    }

    // 3. Pull accounts and persist
    const accountsResp = await plaidClient().accountsGet({ access_token });
    const rows = accountsResp.data.accounts.map((a) => ({
      user_id: user.id,
      item_id: item.id,
      plaid_account_id: a.account_id,
      name: a.name,
      official_name: a.official_name ?? null,
      mask: a.mask ?? null,
      type: a.type,
      subtype: a.subtype ?? null,
      current_balance: a.balances.current ?? null,
      available_balance: a.balances.available ?? null,
      credit_limit: a.balances.limit ?? null,
      iso_currency_code: a.balances.iso_currency_code ?? "USD",
      last_updated: new Date().toISOString(),
      scope: body.scope ?? "personal",
    }));

    if (rows.length > 0) {
      // On relink the same plaid_account_ids come back. Preserve the existing
      // per-account scope and owner so a relink doesn't reset cards that were
      // intentionally configured differently from the item-level scope
      // (e.g. the mixed personal/business Amex item).
      const { data: existingAccts } = await supabase
        .from("plaid_accounts")
        .select("plaid_account_id, scope, owner")
        .in("plaid_account_id", rows.map((r) => r.plaid_account_id));
      const existingMap = new Map(
        (existingAccts ?? []).map((a) => [a.plaid_account_id as string, a]),
      );
      const rowsToUpsert = rows.map((r) => {
        const existing = existingMap.get(r.plaid_account_id);
        if (!existing) return r;
        return {
          ...r,
          scope: (existing.scope as typeof r.scope) ?? r.scope,
        };
      });

      const { error: acctErr } = await supabase
        .from("plaid_accounts")
        .upsert(rowsToUpsert, { onConflict: "plaid_account_id" });
      if (acctErr) {
        return NextResponse.json(
          { error: "db_accounts_upsert_failed", details: acctErr.message },
          { status: 500 },
        );
      }

      // A card the bank reissued under a new number shows up here as a brand
      // new account. Move the old card's debt row onto it BEFORE the
      // liabilities sync below runs, or that sync creates a second row for
      // the new card and the old one keeps reading $0.
      const newCreditIds = rows
        .filter((r) => r.type === "credit" && !existingMap.has(r.plaid_account_id))
        .map((r) => r.plaid_account_id);
      if (newCreditIds.length > 0) {
        await carryDebtToReissuedCards(supabase, user.id, item.id, newCreditIds).catch((e) =>
          console.error("[plaid/exchange] reissue carry-over failed:", e),
        );
      }

      // For business accounts, auto-create chart-of-accounts entries so they
      // appear in the bank-feed "Deposited to / Paid from" dropdown immediately.
      if (body.scope === "business") {
        const bizChartRows = rows.map((a) => ({
          user_id: user.id,
          name: a.name + (a.mask ? ` ••••${a.mask}` : ""),
          path: a.name + (a.mask ? ` ••••${a.mask}` : ""),
          classification: "asset",
          type: a.type === "depository" ? "bank" : a.type === "credit" ? "credit_card" : null,
          is_active: true,
        }));
        await supabase
          .from("business_accounts")
          .upsert(bizChartRows, { onConflict: "user_id,path" });
      }
    }

    // Eagerly sync investment holdings if any accounts are investment type.
    // Fire-and-forget — failure is non-fatal; cron picks it up daily.
    const hasInvestments = rows.some((a) => a.type === "investment");
    if (hasInvestments) {
      syncInvestmentHoldings(supabase, user.id, { id: item.id, access_token }).catch(() => {});
    }

    // Eagerly sync liabilities (credit cards, mortgages, student loans).
    // Fire-and-forget — skips silently if product not enabled on this item.
    const hasLiabilities = rows.some((a) => a.type === "credit" || a.type === "loan");
    if (hasLiabilities && body.scope !== "business") {
      syncLiabilities(supabase, user.id, { id: item.id, access_token, scope: body.scope }).catch(() => {});
    }

    return NextResponse.json({
      ok: true,
      item_id,
      supabase_item_id: item.id,
      accounts: rows.length,
    });
  } catch (err) {
    const e = err as { response?: { data?: unknown }; message?: string };
    return NextResponse.json(
      { error: "plaid_exchange_failed", details: e.response?.data ?? e.message ?? String(err) },
      { status: 500 },
    );
  }
}
