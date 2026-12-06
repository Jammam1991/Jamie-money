import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseLocalDate, todayLocalISO } from "@/lib/date-utils";
import { MATCH_ALL_LIMIT, MATCH_NEAR_LIMIT, NEARBY_TOLERANCE } from "@/lib/cashflow-match";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/personal/cashflow/nearby-txs?amount=-1250&days=120[&all=1]
//
// Returns recent personal transactions whose direction matches the requested
// amount. By default the list is narrowed to amounts within ±NEARBY_TOLERANCE
// of the projection; `all=1` drops the amount filter entirely so the user can
// scroll the full recent history (a $350 transfer is a perfectly reasonable
// match for a $250 projection — see NEARBY_TOLERANCE). Powers the cash-flow
// "Match ≈" button — the personal twin of the business route of the same name.
export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const rawAmount = parseFloat(url.searchParams.get("amount") ?? "");
  const days = Math.min(parseInt(url.searchParams.get("days") ?? "120", 10), 365);
  const showAll = url.searchParams.get("all") === "1";

  if (isNaN(rawAmount) || rawAmount === 0) {
    return NextResponse.json({ error: "invalid amount" }, { status: 400 });
  }

  const absAmount = Math.abs(rawAmount);
  const low = absAmount * (1 - NEARBY_TOLERANCE);
  const high = absAmount * (1 + NEARBY_TOLERANCE);

  // Count back from the Pacific calendar day, not the server's UTC day.
  const since = parseLocalDate(todayLocalISO());
  since.setDate(since.getDate() - days);
  const sinceStr = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, "0")}-${String(since.getDate()).padStart(2, "0")}`;

  const { data: rows, error } = await supabase
    .from("transactions")
    .select("id, date, payee, amount")
    .eq("user_id", user.id)
    .eq("exclusion", false)
    .eq("is_split_parent", false)
    .gte("date", sinceStr)
    .order("date", { ascending: false })
    .limit(400);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const candidates = (rows ?? [])
    .filter((r) => {
      const a = Number(r.amount);
      // `all=1` is the escape hatch — no amount window, and no direction
      // filter either. The picker re-signs whatever is chosen to match the
      // projection, so offering the opposite leg of a transfer is harmless.
      if (showAll) return true;
      // Otherwise keep the list to same-direction rows near the projection.
      if (rawAmount > 0 && a <= 0) return false;
      if (rawAmount < 0 && a >= 0) return false;
      const abs = Math.abs(a);
      return abs >= low && abs <= high;
    })
    .slice(0, showAll ? MATCH_ALL_LIMIT : MATCH_NEAR_LIMIT)
    .map((r) => ({
      id: r.id as string,
      date: r.date as string,
      name: (r.payee as string) || "Transaction",
      amount: Math.abs(Number(r.amount)),
      outflow: Number(r.amount) < 0,
    }));

  return NextResponse.json({ candidates });
}
