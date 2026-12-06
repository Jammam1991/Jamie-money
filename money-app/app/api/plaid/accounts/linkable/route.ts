import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode") ?? "personal";

  const { data: plaidAccounts } = await supabase
    .from("plaid_accounts")
    .select("id, name, official_name, mask, type, subtype, current_balance, plaid_account_id, scope, plaid_items(scope, institution_name)")
    .eq("user_id", user.id)
    .eq("is_hidden", false)
    .in("type", ["credit", "loan"])
    .order("name");

  const { data: linked } = await supabase
    .from("debt_accounts")
    .select("plaid_account_id")
    .eq("user_id", user.id)
    .not("plaid_account_id", "is", null);

  const linkedIds = new Set((linked ?? []).map((r) => r.plaid_account_id));

  const seen = new Set<string>();
  const accounts = (plaidAccounts ?? [])
    .filter((a) => !linkedIds.has(a.plaid_account_id))
    .filter((a) => {
      // Supabase returns the joined table as an array even for many-to-one
      const itemRow = Array.isArray(a.plaid_items) ? a.plaid_items[0] : a.plaid_items;
      const itemScope = (itemRow as { scope?: string | null } | null)?.scope ?? null;
      const effectiveScope = a.scope ?? itemScope ?? "personal";
      if (mode === "business") return effectiveScope === "business";
      return effectiveScope !== "business";
    })
    .filter((a) => {
      // Dedup by plaid_account_id first, then by display key (name+mask) to
      // catch the same real-world account re-appearing after a bank reconnection
      const displayKey = `${(a.official_name || a.name).toLowerCase()}|${a.mask ?? ""}`;
      if (seen.has(a.plaid_account_id) || seen.has(displayKey)) return false;
      seen.add(a.plaid_account_id);
      seen.add(displayKey);
      return true;
    })
    .map((a) => {
      const itemRow = Array.isArray(a.plaid_items) ? a.plaid_items[0] : a.plaid_items;
      const institutionName = (itemRow as { scope?: string | null; institution_name?: string | null } | null)?.institution_name ?? null;
      const { scope: _scope, plaid_items: _pi, ...rest } = a;
      return { ...rest, institution_name: institutionName };
    });

  return NextResponse.json({ accounts });
}
