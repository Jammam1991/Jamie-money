import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Old-car debt that was rolled into a newer car's loan at trade-in
 * (negative equity). The Taycan's US Bank loan carries $17,531 left over from
 * the 2021 Tesla Model 3 — the payoff was higher than the trade-in value, and
 * the dealer folded the gap into the new loan.
 *
 * Chris counts that slice as spending debt, not car debt, because it pays for
 * a car he no longer has. The "Include Neg Equity" switch on the Total
 * Spending Debt card adds it back in.
 *
 * Read from `vehicles.purchase_details.rolled_in_debt` (filled from the
 * dealer contract) so the debt page and the vehicles page share one figure.
 */
export type RolledInCarDebt = {
  /** The car loan (debt_accounts.id) that carries the rolled-in amount. */
  debtAccountId: string;
  amount: number;
  /** The newer car, e.g. "Porsche Taycan". */
  vehicle: string;
  /** The traded-in car the debt came from, e.g. "2021 Tesla Model 3". */
  from: string | null;
};

export async function loadRolledInCarDebt(
  supabase: SupabaseClient,
  userId: string,
): Promise<RolledInCarDebt[]> {
  const { data, error } = await supabase
    .from("vehicles")
    .select("name, make, model, debt_account_id, purchase_details")
    .eq("user_id", userId)
    .not("debt_account_id", "is", null);
  // Optional extra — a failed read just leaves the switch off the card.
  if (error || !data) return [];

  return (data as Array<Record<string, unknown>>).flatMap((r) => {
    const details = (r.purchase_details ?? {}) as Record<string, unknown>;
    const amount = Number(details.rolled_in_debt ?? 0);
    if (!r.debt_account_id || !Number.isFinite(amount) || amount <= 0) return [];
    const vehicle =
      [r.make, r.model].filter((x) => typeof x === "string" && x.trim()).join(" ") ||
      String(r.name ?? "car");
    return [
      {
        debtAccountId: String(r.debt_account_id),
        amount,
        vehicle,
        from: typeof details.rolled_in_from === "string" ? details.rolled_in_from : null,
      },
    ];
  });
}
