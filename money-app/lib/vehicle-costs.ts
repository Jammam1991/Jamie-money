/**
 * Total cost of owning one car, for the car page's "Total cost" tab.
 *
 *   lost value  = what we paid − the sale price we'd expect (Selling tab "Middle")
 *   + loan interest (from the linked Debt loan — the same statement history
 *     and math as the Debt page, plus an estimate for the months since the
 *     last statement on file)
 *   + every cost counted on the car (vehicle_costs: insurance, service, tires,
 *     charging, registration, parking, loan fees, other)
 *   + service-history costs (vehicle_service.cost)
 *
 * Car payments are never added on their own — their principal is already in
 * the lost value and their interest in the interest line.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { accountInterestTiles, YTD_SNAPSHOT_NOTE, type DebtAccount, type DebtHistoryEntry } from "@/lib/debt";
import { loadCsvDebtInterest } from "@/lib/debt-csv-interest";
import { nowPacific } from "@/lib/date-utils";
import { isCostKind, type Vehicle, type VehicleCost } from "@/lib/vehicles";

export interface LoanInterest {
  loanName: string;
  /** On record (statements / interest transactions). */
  recorded: number;
  /** balance × APR for the days since the last record. */
  estimated: number;
  /** Last date covered by a record. */
  recordedThrough: string | null;
}

export interface CostSummary {
  /** false until supabase/vehicle_costs.sql is pasted. */
  ready: boolean;
  costs: VehicleCost[];
  interest: LoanInterest | null;
}

/** Interest paid on the car's linked Debt loan since it opened. */
async function loanInterest(supabase: SupabaseClient, userId: string, debtAccountId: string): Promise<LoanInterest | null> {
  const { data: a } = await supabase
    .from("debt_accounts")
    .select("id, name, balance, interest_rate, intro_rate, intro_rate_expires, plaid_account_id, closed_at")
    .eq("id", debtAccountId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!a) return null;
  const account = {
    id: String(a.id),
    name: String(a.name ?? ""),
    balance: Number(a.balance ?? 0),
    interest_rate: Number(a.interest_rate ?? 0),
    intro_rate: a.intro_rate != null ? Number(a.intro_rate) : null,
    intro_rate_expires: (a.intro_rate_expires as string | null) ?? null,
    plaid_account_id: (a.plaid_account_id as string | null) ?? null,
  } satisfies Pick<DebtAccount, "id" | "name" | "balance" | "interest_rate" | "intro_rate" | "intro_rate_expires" | "plaid_account_id">;

  const [{ data: hist }, txnInterest] = await Promise.all([
    supabase
      .from("debt_history")
      .select("date, interest_charged, note, created_at")
      .eq("account_id", debtAccountId)
      .eq("user_id", userId),
    loadCsvDebtInterest(supabase, userId, [account]),
  ]);
  const history = ((hist ?? []) as Array<Record<string, unknown>>).map((r) => ({
    date: String(r.date),
    interest_charged: Number(r.interest_charged ?? 0),
    note: (r.note as string | null) ?? null,
    created_at: (r.created_at as string | null) ?? null,
  })) satisfies Array<Pick<DebtHistoryEntry, "date" | "interest_charged" | "note" | "created_at">>;

  const now = nowPacific();
  const tiles = accountInterestTiles(account, history, txnInterest, now);
  const recorded = tiles.lifetime?.value ?? 0;
  const alreadyEstimated = !!tiles.lifetime?.sub?.includes("estimate");

  // The Debt page's lifetime figure stops at the last statement on file; add
  // the days since at today's balance and rate so the total isn't months short.
  const lastDates = [
    ...history.filter((h) => h.interest_charged > 0 && h.note !== YTD_SNAPSHOT_NOTE).map((h) => h.date),
    ...txnInterest.filter((t) => t.interest_charged !== 0).map((t) => t.date),
  ].sort();
  const recordedThrough = lastDates.pop() ?? null;
  let estimated = 0;
  if (!alreadyEstimated && !a.closed_at && recordedThrough && account.balance > 0 && account.interest_rate > 0) {
    const days = (now.getTime() - Date.parse(`${recordedThrough}T12:00:00`)) / 86_400_000;
    if (days > 0) estimated = account.balance * (account.interest_rate / 100) * (days / 365);
  }
  return { loanName: account.name, recorded, estimated, recordedThrough };
}

export async function loadCostSummary(supabase: SupabaseClient, userId: string, vehicle: Vehicle): Promise<CostSummary> {
  const [costsRes, interest] = await Promise.all([
    supabase
      .from("vehicle_costs")
      .select("id, kind, date, amount, note, transaction_id")
      .eq("user_id", userId)
      .eq("vehicle_id", vehicle.id)
      .order("date", { ascending: false, nullsFirst: false }),
    vehicle.debt_account_id ? loanInterest(supabase, userId, vehicle.debt_account_id) : Promise.resolve(null),
  ]);
  const ready = !costsRes.error;
  const costs: VehicleCost[] = ((costsRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    kind: isCostKind(String(r.kind)) ? (String(r.kind) as VehicleCost["kind"]) : "other",
    date: (r.date as string | null) ?? null,
    amount: Number(r.amount ?? 0),
    note: (r.note as string | null) ?? null,
    transaction_id: (r.transaction_id as string | null) ?? null,
  }));
  return { ready, costs, interest };
}
