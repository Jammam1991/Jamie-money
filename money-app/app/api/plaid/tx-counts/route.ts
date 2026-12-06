import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

// GET /api/plaid/tx-counts
// Returns a plain-text table: institution | account name | type | tx count in DB
export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("unauthorized", { status: 401 });

  const { data: accounts } = await supabase
    .from("plaid_accounts")
    .select("id, name, type, subtype, item_id")
    .eq("user_id", user.id)
    .order("type");

  const { data: items } = await supabase
    .from("plaid_items")
    .select("id, institution_name, scope")
    .eq("user_id", user.id);

  const itemMap = new Map((items ?? []).map((i) => [i.id, i.institution_name ?? i.id]));

  const acctIds = (accounts ?? []).map((a) => a.id as string);
  const txCounts = new Map<string, number>();
  if (acctIds.length) {
    const { data: txRows } = await supabase
      .from("transactions")
      .select("plaid_account_id")
      .eq("user_id", user.id)
      .in("plaid_account_id", acctIds);
    for (const row of txRows ?? []) {
      const id = row.plaid_account_id as string;
      txCounts.set(id, (txCounts.get(id) ?? 0) + 1);
    }
  }

  const lines = [
    "INSTITUTION                    | ACCOUNT                        | TYPE    | TX IN DB",
    "-------------------------------+--------------------------------+---------+---------",
    ...(accounts ?? []).map((a) => {
      const inst = (itemMap.get(a.item_id) ?? "?").padEnd(30);
      const name = (a.name ?? "?").padEnd(30);
      const type = (a.type ?? "?").padEnd(7);
      const count = String(txCounts.get(a.id) ?? 0).padStart(8);
      return `${inst} | ${name} | ${type} | ${count}`;
    }),
  ];

  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/plain" },
  });
}
