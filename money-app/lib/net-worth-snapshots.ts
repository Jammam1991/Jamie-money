// Write down each profile's net worth once a day, from the cron.
//
// The Overview hero saved a net_worth_snapshots row only when its tab was
// VIEWED, so the history had whatever cadence Chris's browsing had: by
// 10/09/2026 the Joint tab's last row was 40 days old, Chris's 4, and the
// "change since" badge compared against whichever day someone last looked.
// This records every profile from the same recipe the hero renders from
// (app/personal/PersonalSummary.tsx — keep the two in step), on a schedule.
//
// Snapshots are saved WITHOUT the HELOC view switch, exactly as the hero does,
// and never when a read failed: a failed read would land in history as a real
// $0 (Jamie's 08/15/2026 row saved $0 of debt).

import type { SupabaseClient } from "@supabase/supabase-js";
import { BASE_PERSONS } from "@/lib/person";
import {
  isInterestTracking,
  netWorthOwnersForPerson,
  plaidAssetOwner,
  debtOwner,
  propertyAssetRows,
  vehicleAssetRows,
} from "@/lib/net-worth";
import { todayLocalISO } from "@/lib/date-utils";

type Row = { owner: string; kind: "asset" | "debt"; amount: number; name: string };

export type NetWorthSnapshotResult = { written: number; persons: string[] };

export async function recordNetWorthSnapshots(
  supabase: SupabaseClient,
  userId: string,
): Promise<NetWorthSnapshotResult> {
  const [manualRes, plaidRes, debtRes, realEstateRes, vehicleRes] = await Promise.all([
    supabase.from("personal_balances").select("owner,kind,amount,label").eq("user_id", userId),
    // Same filter as the hero with the default "hide hidden accounts"
    // preference: no excluded, no hidden, assets only (debts come from
    // debt_accounts), personal sections only.
    supabase
      .from("plaid_accounts")
      .select("name, custom_name, type, subtype, current_balance, owner, section")
      .eq("user_id", userId)
      .eq("is_excluded", false)
      .eq("is_hidden", false)
      .not("type", "in", "(credit,loan)")
      .in("section", ["PERSONAL", "LENNON COURT"]),
    supabase.from("debt_accounts").select("id, name, balance, scope, section").eq("user_id", userId),
    supabase
      .from("real_estate")
      .select("id, person, current_value, nickname, address")
      .eq("user_id", userId),
    supabase.from("vehicles").select("id, person, name, model, current_value").eq("user_id", userId),
  ]);
  if ([manualRes, plaidRes, debtRes, realEstateRes, vehicleRes].some((r) => r.error)) {
    return { written: 0, persons: [] };
  }

  const manualRows: Row[] = (manualRes.data ?? []).map((r) => ({
    owner: String(r.owner),
    kind: r.kind as "asset" | "debt",
    amount: Number(r.amount),
    name: (r as { label?: string | null }).label ?? "Manual entry",
  }));
  const plaidAssets = (plaidRes.data ?? []).filter((a) => !isInterestTracking(a));
  const plaidRows: Row[] = plaidAssets.map((a) => ({
    owner: plaidAssetOwner(a),
    kind: "asset",
    amount: Number(a.current_balance ?? 0),
    name: a.name ?? "Account",
  }));
  // Every debt, open or closed, at the balance the Debt page shows — the hero
  // reads the same set (a closed debt carries $0, so it adds nothing).
  const debtRows: Row[] = (debtRes.data ?? []).map((d) => ({
    owner: debtOwner(d),
    kind: "debt",
    amount: Number(d.balance ?? 0),
    name: String(d.name ?? "Debt account"),
  }));
  const realEstateRows: Row[] = propertyAssetRows(
    (realEstateRes.data ?? []) as Array<{ id: string; person: string | null; current_value: number | null; nickname: string | null; address: string | null }>,
    plaidAssets,
  ).map((r) => ({ owner: r.owner, kind: "asset", amount: r.amount, name: r.name }));
  const vehicleRows: Row[] = vehicleAssetRows(
    (vehicleRes.data ?? []) as Array<{ id: string; person: string | null; name: string | null; model: string | null; current_value: number | null }>,
    manualRows.filter((r) => r.kind === "asset").map((r) => ({ owner: r.owner, label: r.name })),
  ).map((r) => ({ owner: r.owner, kind: "asset", amount: r.amount, name: r.name }));

  const allRows = [...manualRows, ...plaidRows, ...debtRows, ...realEstateRows, ...vehicleRows];
  const today = todayLocalISO();
  let written = 0;
  const persons: string[] = [];
  for (const person of BASE_PERSONS) {
    const owners = netWorthOwnersForPerson(person);
    const rows = owners ? allRows.filter((r) => owners.has(r.owner)) : allRows;
    const assets = rows.filter((r) => r.kind === "asset").reduce((s, r) => s + r.amount, 0);
    const debts = rows.filter((r) => r.kind === "debt").reduce((s, r) => s + r.amount, 0);
    const { error } = await supabase.from("net_worth_snapshots").upsert(
      { user_id: userId, person, snapshot_date: today, net_worth: assets - debts, assets, debts },
      { onConflict: "user_id,person,snapshot_date" },
    );
    if (!error) {
      written++;
      persons.push(person);
    }
  }
  return { written, persons };
}
