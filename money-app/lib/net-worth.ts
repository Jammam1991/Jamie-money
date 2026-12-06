// ── Net worth: the rules every screen shares ──────────────────────────────
//
// Three screens show a personal "Net Worth": the Overview hero
// (app/personal/PersonalSummary.tsx), the Accounts page tile
// (app/personal/accounts/page.tsx) and /global. Each used to gather its own
// sources, so the same label showed different numbers (the Accounts page
// never read the hand-entered balances; nothing read the Vehicles page).
// The source rules live here so they can't drift apart again:
//
//   personal_balances  hand-entered assets and debts (Rolex, pension, …)
//   plaid_accounts     live bank / investment balances (assets only — debts
//                      come from debt_accounts)
//   debt_accounts      every debt, at the balance the Debt page shows
//   real_estate        a property's value, unless a hand-entered real-estate
//                      account already carries it   → propertyAssetRows()
//   vehicles           each car's current value      → vehicleAssetRows()

import { isRealEstateDebt, type DebtScope, type DebtType } from "@/lib/debt";

export type NetWorthAssetRow = {
  id: string;
  owner: string;
  amount: number;
  name: string;
};

type PlaidAssetLike = {
  type?: string | null;
  subtype?: string | null;
  owner?: string | null;
  section?: string | null;
  current_balance?: number | string | null;
  name?: string | null;
  custom_name?: string | null;
};

type PropertyLike = {
  id: string;
  person: string | null;
  nickname?: string | null;
  address?: string | null;
  current_value?: number | string | null;
  loan_balance?: number | string | null;
};

type VehicleLike = {
  id: string;
  person: string | null;
  name?: string | null;
  model?: string | null;
  current_value?: number | string | null;
};

type DebtLike = {
  id: string;
  name?: string | null;
  type?: string | null;
  scope?: string | null;
  section?: string | null;
  balance?: number | string | null;
  closed_at?: string | null;
};

/**
 * Which owners' rows count on a profile tab — the Overview hierarchy, where
 * joint (shared household) money shows on both Chris's and Jamie's tabs.
 * "chrisonly" is the Global switcher's Chris-only view: Chris + the rental,
 * no joint, no Jamie. `null` = every owner (Total).
 */
export function netWorthOwnersForPerson(person: string): Set<string> | null {
  if (person === "lennon") return new Set(["lennon"]);
  if (person === "chris") return new Set(["chris", "joint"]);
  if (person === "jamie") return new Set(["jamie", "joint"]);
  if (person === "combined") return new Set(["chris", "joint", "lennon"]);
  if (person === "joint") return new Set(["chris", "jamie", "joint"]);
  if (person === "chrisonly") return new Set(["chris", "lennon"]);
  return null;
}

/** Plaid account owner: the explicit tag, else Lennon Court section → lennon, else joint. */
export function plaidAssetOwner(a: Pick<PlaidAssetLike, "owner" | "section">): string {
  return a.owner ?? (a.section === "LENNON COURT" ? "lennon" : "joint");
}

/** Debt owner: section 'Lennon Court' marks a rental debt whatever its scope. */
export function debtOwner(d: Pick<DebtLike, "scope" | "section">): string {
  return d.section === "Lennon Court" ? "lennon" : (d.scope ?? "joint");
}

/**
 * Running "interest paid" totals on a loan held elsewhere — a record, not
 * money anyone has.
 */
export function isInterestTracking(a: Pick<PlaidAssetLike, "type" | "subtype">): boolean {
  return a.type === "other" && a.subtype === "interest_tracking";
}

function isRealEstateAsset(a: PlaidAssetLike): boolean {
  return a.type === "asset" && a.subtype === "real_estate";
}

/**
 * The value and the loans the app counts for each property.
 *
 * The Lennon Court value lives in a hand-entered "Rental Property" account and
 * its loans live on the Debt page, while its real_estate row holds neither.
 * When an owner has exactly one property, that owner's real-estate account and
 * property loans ARE that property, so the Real Estate page shows the same
 * figures net worth counts. With several properties per owner the split is
 * unknowable, so each keeps its own typed-in figures.
 */
export function propertyFigures(
  properties: PropertyLike[],
  plaidAssets: PlaidAssetLike[],
  debts: DebtLike[],
): Map<string, { value: number | null; loans: number; valueFrom: string | null; loansFrom: string[] }> {
  const count = new Map<string, number>();
  for (const p of properties) count.set(p.person ?? "", (count.get(p.person ?? "") ?? 0) + 1);

  const out = new Map<string, { value: number | null; loans: number; valueFrom: string | null; loansFrom: string[] }>();
  for (const p of properties) {
    const owner = p.person ?? "";
    const own = p.current_value != null ? Number(p.current_value) : null;
    const typedLoans = Number(p.loan_balance ?? 0);
    if (count.get(owner) !== 1) {
      out.set(p.id, { value: own, loans: typedLoans, valueFrom: null, loansFrom: [] });
      continue;
    }
    const accts = plaidAssets.filter((a) => isRealEstateAsset(a) && plaidAssetOwner(a) === owner);
    const loans = debts.filter(
      (d) =>
        d.closed_at == null &&
        debtOwner(d) === owner &&
        isRealEstateDebt({ scope: (d.scope ?? "joint") as DebtScope, section: d.section ?? null, type: (d.type ?? "other") as DebtType }),
    );
    out.set(p.id, {
      value: accts.length ? accts.reduce((s, a) => s + Number(a.current_balance ?? 0), 0) : own,
      loans: loans.length ? loans.reduce((s, d) => s + Math.abs(Number(d.balance ?? 0)), 0) : typedLoans,
      valueFrom: accts.length ? accts.map((a) => a.custom_name ?? a.name ?? "Account").join(", ") : null,
      loansFrom: loans.map((d) => String(d.name ?? "Loan")),
    });
  }
  return out;
}

/**
 * Properties as net-worth assets. A property whose owner already has a
 * hand-entered real-estate account (the $600k "Rental Property") is that same
 * property — counting its real_estate value too would add the building twice,
 * which is what the Real Estate page's "Get Estimate" button used to set up.
 * `plaidAssets` must be the asset accounts the caller counts.
 */
export function propertyAssetRows(
  properties: PropertyLike[],
  plaidAssets: PlaidAssetLike[],
): NetWorthAssetRow[] {
  const covered = new Set(plaidAssets.filter(isRealEstateAsset).map(plaidAssetOwner));
  return properties
    .filter((p) => p.person && !covered.has(p.person) && p.current_value != null && Number(p.current_value) > 0)
    .map((p) => ({
      id: p.id,
      owner: p.person as string,
      amount: Number(p.current_value),
      name: p.nickname || p.address || "Property",
    }));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Cars on the Vehicles page as net-worth assets (their loans are already
 * debts). Cars with no current value on file — sold, paid off, or never
 * priced — add nothing.
 *
 * Before the Vehicles page fed net worth, a car could only get in as a
 * hand-entered balance (the "Taycan" row). A car one of those rows already
 * names is left to that row, so it is never counted twice; delete the
 * hand-entered row and the Vehicles page value takes over. Only rows of the
 * same owner match — or where either side is joint, since a jointly titled
 * car is also its co-owner's (the Taycan: car joint, hand-entered row Jamie's).
 * `manualAssets` must be every hand-entered asset, all owners.
 */
export function vehicleAssetRows(
  vehicles: VehicleLike[],
  manualAssets: Array<{ owner: string; label: string }>,
): NetWorthAssetRow[] {
  const sameCarOwner = (a: string, b: string) => a === b || a === "joint" || b === "joint";
  const namedByManualRow = (v: VehicleLike) =>
    [v.model, v.name]
      .map((s) => (s ?? "").trim().toLowerCase())
      .filter((s) => s.length >= 3)
      .some((s) => {
        const word = new RegExp(`\\b${escapeRegExp(s)}\\b`);
        return manualAssets.some((m) => sameCarOwner(m.owner, v.person ?? "") && word.test(m.label.toLowerCase()));
      });
  return vehicles
    .filter((v) => v.person && v.current_value != null && Number(v.current_value) > 0 && !namedByManualRow(v))
    .map((v) => ({
      id: v.id,
      owner: v.person as string,
      amount: Number(v.current_value),
      name: v.name || v.model || "Vehicle",
    }));
}
