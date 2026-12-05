// The "Future" side of the Debt card: where every debt stands once the waves
// in Money App's Refinance & Payoff plan have landed — the pay-downs and
// refinances Chris has lined up (a settlement, a sale, a landlord payment…).
//
// Money App runs its own planner and sends the result from
// /api/refinance/export, read on the last wave's date: one balance per debt,
// keyed by the same Money App ids the debt export uses, plus any loan a wave
// takes on. Nothing is worked out here and nothing is stored, so it can't
// drift from what the Refinance & Payoff page shows.
//
// Needs:
//   MONEYAPP_API_URL / MONEYAPP_API_KEY — the same pair the debt sync uses.

import type { HouseholdAccount, Scope } from "./householdPicture";
import type { Debt } from "./data";

export type RefinanceFuture = {
  /** The last wave's date (YYYY-MM-DD), when the balances are read. */
  date: string;
  waves: { label: string; date: string; amount: number }[];
  /** Money App debt id → balance on `date`. */
  balances: Map<string, number>;
  /** Debts a wave takes on. Money App books these as Chris's. */
  newLoans: { id: string; name: string; type: string; scope: string; securedBy: string | null; balance: number }[];
};

type ExportBody = {
  date?: string | null;
  waves?: { label?: string; date?: string; amount?: number }[];
  debts?: { id?: string; balance?: number }[];
  newLoans?: { id?: string; name?: string; type?: string; scope?: string; securedBy?: string | null; balance?: number }[];
};

/**
 * Null when there's nothing to show: Money App not connected or down, an older
 * Money App without the endpoint, or a plan with no waves still to come. The
 * card then simply has no Future side.
 */
export async function getRefinanceFuture(): Promise<RefinanceFuture | null> {
  const baseUrl = process.env.MONEYAPP_API_URL || process.env.MONEYAPP_URL;
  const apiKey = process.env.MONEYAPP_API_KEY;
  if (!baseUrl || !apiKey) return null;
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/refinance/export`, {
      headers: { "x-api-key": apiKey },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as ExportBody;
    if (!body?.date || !Array.isArray(body.debts)) return null;
    return {
      date: body.date,
      waves: (body.waves ?? []).map((w) => ({
        label: String(w.label ?? ""),
        date: String(w.date ?? ""),
        amount: Number(w.amount) || 0,
      })),
      balances: new Map(
        body.debts.filter((d) => d.id).map((d) => [String(d.id), Math.max(0, Number(d.balance) || 0)]),
      ),
      newLoans: (body.newLoans ?? [])
        .filter((l) => l.id && (Number(l.balance) || 0) > 0)
        .map((l) => ({
          id: String(l.id),
          name: String(l.name ?? "New loan"),
          type: String(l.type ?? "personal_loan"),
          scope: String(l.scope ?? "chris"),
          securedBy: l.securedBy ?? null,
          balance: Number(l.balance) || 0,
        })),
    };
  } catch {
    return null;
  }
}

const SCOPES: Scope[] = ["chris", "jamie", "joint", "lennon", "business"];

/**
 * The household's accounts as they'd stand after the waves. An account Money
 * App didn't send a future balance for keeps today's — a debt opened since the
 * plan ran, say — rather than vanishing from the total. A wave's new loan is
 * added as an account of its own.
 */
export function householdAfterWaves(accounts: HouseholdAccount[], future: RefinanceFuture): HouseholdAccount[] {
  const moved = accounts.map((a) => {
    const after = future.balances.get(a.id);
    return after === undefined ? a : { ...a, balance: after };
  });
  const loans: HouseholdAccount[] = future.newLoans.map((l) => ({
    id: l.id,
    name: l.name,
    type: l.type,
    scope: SCOPES.includes(l.scope as Scope) ? (l.scope as Scope) : "chris",
    securedBy: l.securedBy,
    balance: l.balance,
    apr: 0,
    minPayment: 0,
    creditLimit: null,
    availableCredit: null,
  }));
  return [...moved, ...loans];
}

/** Jamie's own debts with the after-the-waves balance, matched on Money App's id. */
export function debtsAfterWaves(debts: Debt[], future: RefinanceFuture): Debt[] {
  return debts.map((d) => {
    const after = d.moneyappId ? future.balances.get(d.moneyappId) : undefined;
    return after === undefined ? d : { ...d, balance: after };
  });
}
