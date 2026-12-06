import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveMerchants } from "@/lib/merchant-ai-category";

// The merchant fallback below can reach the Anthropic SDK.
export const runtime = "nodejs";

// The "Suggested" category for one transaction: the category this payee was
// filed under most often in the past.
//
// This lives apart from ./detail because it is the slowest thing the popup
// asks for and the least urgent. `transactions` carries no index on payee, so
// `where user_id = … and payee = …` walks every row the user owns; a payee
// that appears exactly once — an overdraft-fee description with the date baked
// into it, a Zelle confirmation code — never hits the limit and never exits
// early. Fetched alongside the detail, it costs nothing the user can feel:
// the modal is already open and editable when the suggestion lands.
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: txId } = await params;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // The payee is read from the row rather than taken from the caller — the
  // client shouldn't be able to ask "what do I usually file X under" for a
  // string it made up, and a row id it doesn't own returns nothing.
  const { data: row } = await supabase
    .from("transactions")
    .select("payee")
    .eq("id", txId)
    .eq("user_id", user.id)
    .single();

  const payee = (row?.payee as string | null) ?? null;
  if (!payee) return NextResponse.json({ suggestedCategory: null });

  const { data: history } = await supabase
    .from("transactions")
    .select("category")
    .eq("user_id", user.id)
    .eq("payee", payee)
    .neq("id", txId)
    .not("category", "is", null)
    .neq("category", "NA")
    .limit(30);

  const counts = new Map<string, number>();
  for (const r of (history ?? []) as Array<{ category: string | null }>) {
    if (r.category) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top) return NextResponse.json({ suggestedCategory: top[0] });

  // Nothing in history — a payee seen for the first time. Work out what the
  // merchant actually sells.
  //
  // The model call is affordable HERE and nowhere else on this page: the user
  // opened one transaction and the modal is already painted and editable while
  // this request is in flight, so a slow answer costs nothing. It's also once
  // per merchant, not once per request — the second TUMI charge reads the
  // cache. Import-time auto-categorization means most rows never reach this
  // path at all; it's the backlog of already-imported rows that lands here.
  //
  // lib/payee-category-keywords.ts is deliberately not consulted. Whatever
  // this endpoint returns is PRE-FILLED into the modal's category box, and
  // that list is tuned to offer three chips rather than to be right first
  // time — "TICKET" claims TICKETMASTER, "MOBIL" claims T-MOBILE. It keeps
  // feeding the swipe chips on the list page, where a wrong option costs a
  // glance instead of a saved category.
  const resolved = await resolveMerchants(supabase, user.id, [payee]);
  return NextResponse.json({
    suggestedCategory: resolved.get(payee)?.personalCategory ?? null,
  });
}
