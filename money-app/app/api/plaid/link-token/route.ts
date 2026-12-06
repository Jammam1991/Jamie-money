import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  PLAID_COUNTRY_CODES,
  PLAID_PRODUCTS,
  PLAID_OPTIONAL_PRODUCTS,
  plaidClient,
} from "@/lib/plaid/server";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

// POST /api/plaid/link-token
// Body (optional): { itemId?: string }  // when present, returns an update-mode token for reconnect
export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  let accessToken: string | undefined;
  try {
    const body = (await req.json().catch(() => ({}))) as { itemId?: string };
    if (body.itemId) {
      const { data: item } = await supabase
        .from("plaid_items")
        .select("access_token")
        .eq("id", body.itemId)
        .single();
      accessToken = item?.access_token;
    }
  } catch {
    // ignore — treat as create mode
  }

  try {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    const resp = await plaidClient().linkTokenCreate({
      user: {
        client_user_id: user.id,
        ...(user.email ? { email_address: user.email } : {}),
        ...(user.phone ? { phone_number: user.phone } : {}),
      },
      client_name: "MoneyApp",
      language: "en",
      country_codes: PLAID_COUNTRY_CODES,
      // Required for OAuth institutions (e.g. Amex) — must be registered in Plaid dashboard.
      ...(appUrl ? { redirect_uri: `${appUrl}/plaid-oauth` } : {}),
      // Register webhook so Plaid pushes transaction updates in real time.
      ...(appUrl ? { webhook: `${appUrl}/api/plaid/webhook` } : {}),
      // In update mode (reconnect) we omit `products` and pass access_token.
      // account_selection_enabled lets the user tick accounts the bank added
      // since the first link — above all a REISSUED card. Without it Link just
      // re-auths the old account list: Citi moved the Double Cash balance to a
      // new card number (••4861 → ••5426, Oct 2026) and the app kept reading
      // the dead ••4861 at $0, with no way to pick up the new card.
      ...(accessToken
        ? { access_token: accessToken, update: { account_selection_enabled: true } }
        : { products: PLAID_PRODUCTS, optional_products: PLAID_OPTIONAL_PRODUCTS }),
    });
    return NextResponse.json({ link_token: resp.data.link_token, _debug_redirect_uri: appUrl ? `${appUrl}/plaid-oauth` : null });
  } catch (err) {
    const e = err as { response?: { data?: unknown }; message?: string };
    console.error("[plaid/link-token] failed:", JSON.stringify(e.response?.data ?? e.message ?? String(err)));
    return NextResponse.json(
      { error: "plaid_link_token_failed", details: e.response?.data ?? e.message ?? String(err) },
      { status: 500 },
    );
  }
}
