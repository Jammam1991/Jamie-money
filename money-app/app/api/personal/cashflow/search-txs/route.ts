import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/personal/cashflow/search-txs?q=searchTerm
// Searches personal transactions (payee field) for the add-transaction modal.
export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ txs: [] });

  // One year back from the Pacific calendar day.
  const today = todayLocalISO();
  const sinceStr = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;

  let query = supabase
    .from("transactions")
    .select("id, date, payee, amount")
    .eq("user_id", user.id)
    .eq("exclusion", false)
    .eq("is_split_parent", false)
    .gte("date", sinceStr);

  // Match by payee text, and if the term looks like a dollar amount, also
  // match by amount (positive or negative) — same behavior as the main
  // Transactions page search.
  const cleaned = q.replace(/[$,\s]/g, "");
  if (/^-?\d+(\.\d+)?$/.test(cleaned)) {
    const n = parseFloat(cleaned);
    const orParts = [`payee.ilike.%${q}%`, `amount.eq.${n}`];
    if (n !== 0) orParts.push(`amount.eq.${-n}`);
    query = query.or(orParts.join(","));
  } else {
    query = query.ilike("payee", `%${q}%`);
  }

  const { data, error } = await query
    .order("date", { ascending: false })
    .limit(20);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const txs = (data ?? []).map((r) => ({
    id: r.id as string,
    date: r.date as string,
    name: (r.payee as string) || "Transaction",
    amount: Number(r.amount),
  }));

  return NextResponse.json({ txs });
}
