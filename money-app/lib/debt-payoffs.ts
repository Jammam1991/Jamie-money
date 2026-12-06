// Refinance links — "this debt was paid off with money from that debt."
//
// Reading them is deliberately failure-tolerant: supabase/debt_payoffs.sql is
// applied by hand, so a deploy can land before the table exists. A missing
// table means "no links recorded yet", never a 500 on the Overview page.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DebtAddedPayoffRow } from "@/lib/debt-added";

export type DebtPayoff = DebtAddedPayoffRow & {
  id: string;
  note: string | null;
};

export async function loadDebtPayoffs(
  supabase: SupabaseClient,
  userId: string,
): Promise<DebtPayoff[]> {
  try {
    const { data, error } = await supabase
      .from("debt_payoffs")
      .select("id, from_debt_id, to_debt_id, amount, date, note")
      .eq("user_id", userId)
      .order("date", { ascending: false });
    if (error || !data) return [];
    return (data as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id ?? ""),
      from_debt_id: String(r.from_debt_id ?? ""),
      to_debt_id: r.to_debt_id == null ? null : String(r.to_debt_id),
      amount: Number(r.amount ?? 0),
      date: String(r.date ?? ""),
      note: r.note == null ? null : String(r.note),
    }));
  } catch {
    return [];
  }
}
