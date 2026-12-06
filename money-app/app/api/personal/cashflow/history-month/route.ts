import { NextResponse } from "next/server";

import { loadAccountNames, makeClassifier } from "@/lib/funding-history";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE = 1000;

// GET /api/personal/cashflow/history-month?month=YYYY-MM
//
// Every personal transaction behind ONE month of the Cash Flow → History tab,
// already bucketed the same way the totals were.
//
// Fetched when a month row is opened rather than shipped with the page: a
// three-year range holds tens of thousands of rows, and sending them all on the
// chance someone expands one month would dwarf the rest of the payload. One
// call per month, and every category inside it then opens with no further wait.
//
// The bucketing comes from `makeClassifier`, the same function the totals use.
// A second copy of those rules here would drift, and a detail list that doesn't
// add up to the row above it is worse than no detail list at all.
export async function GET(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const month = new URL(req.url).searchParams.get("month") ?? "";
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return NextResponse.json({ error: "month must be YYYY-MM" }, { status: 400 });
  }
  const start = `${month}-01`;
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const end = `${month}-${String(lastDay).padStart(2, "0")}`;

  const accountNames = await loadAccountNames(supabase, user.id);

  type Row = {
    id: string;
    source_hash: string | null;
    date: string;
    payee: string | null;
    account: string | null;
    category: string | null;
    amount: number | string;
    is_split: boolean | null;
    is_split_parent: boolean | null;
    exclusion: boolean | null;
  };

  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, source_hash, date, payee, account, category, amount, is_split, is_split_parent, exclusion")
      .eq("user_id", user.id)
      .gte("date", start)
      .lte("date", end)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < PAGE) break;
  }

  const classify = makeClassifier(accountNames, rows);
  const income: Array<{ id: string; date: string; payee: string; account: string; category: string; amount: number }> = [];
  const expenses: typeof income = [];
  for (const r of rows) {
    const kind = classify(r);
    if (kind !== "income" && kind !== "expense") continue;
    const shaped = {
      id: r.id,
      date: r.date,
      // Blank payees are common on manual rows; say so rather than render a gap.
      payee: (r.payee ?? "").trim() || "(no description)",
      account: r.account ?? "",
      category: r.category ?? "",
      // Spending shows as a positive amount; a refund in a spending category
      // shows with a minus, since it takes that category's total down.
      amount: kind === "income" ? Math.abs(Number(r.amount)) : -Number(r.amount),
    };
    (kind === "income" ? income : expenses).push(shaped);
  }
  // Biggest first inside each category — the reason someone opened the row is
  // almost always the largest line in it.
  income.sort((a, b) => b.amount - a.amount);
  expenses.sort((a, b) => b.amount - a.amount);

  return NextResponse.json({ month, income, expenses });
}
