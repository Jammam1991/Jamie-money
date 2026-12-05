// The waves in Money App's Refinance & Payoff plan — the pay-downs and
// refinances Chris has lined up (a settlement, a sale, a landlord payment…) —
// for Future Plan, where Jamie switches each one on and off and sees what it
// does to the debt (Chris, 2026-12-05: "the current plan should not have the
// Future toggles… on the future plans, that is where we would see the waves…
// he can toggle each one to reflect what the changes will be").
//
// Money App runs its own planner and sends the result from
// /api/refinance/export: every wave still to come, and what each pays, debt by
// debt, keyed by the same Money App ids the debt export uses. Nothing is
// stored here, so it can't drift from what the Refinance & Payoff page shows.
//
// Needs:
//   MONEYAPP_API_URL / MONEYAPP_API_KEY — the same pair the debt sync uses.

export type WavePayment = {
  /** Money App debt id. */
  debtId: string;
  amount: number;
  /** Pays the debt off, whatever it stands at by then. */
  full: boolean;
  /** Set: a balance transfer onto this debt rather than a cash payment. */
  toDebtId: string | null;
};

export type PlanWave = {
  id: string;
  label: string;
  date: string;
  amount: number;
  /** "income", "asset" (a sale) or "loan" (a refinance). */
  kind: string;
  /** What the money is, as Money App files it ("medical", "asset_sale"…). */
  source: string | null;
  payments: WavePayment[];
  /** A refinance's new loan and the size it starts at. Money App books it as Chris's. */
  loan: { id: string; name: string; amount: number; type: string; scope: string; securedBy: string | null } | null;
};

export type RefinanceFuture = {
  /** The last wave's date (YYYY-MM-DD). */
  date: string;
  /** Oldest first. */
  waves: PlanWave[];
  /** False on a Money App too old to send what each wave pays. */
  detailed: boolean;
};

type ExportBody = {
  date?: string | null;
  waves?: {
    id?: string;
    label?: string;
    date?: string;
    amount?: number;
    kind?: string;
    source?: string | null;
    payments?: { debtId?: string; amount?: number; full?: boolean; toDebtId?: string | null }[];
    loan?: { id?: string; name?: string; amount?: number } | null;
  }[];
  newLoans?: { id?: string; type?: string; scope?: string; securedBy?: string | null }[];
};

/**
 * Null when there's nothing to show: Money App not connected or down, an older
 * Money App without the endpoint, or a plan with no waves still to come.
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
    if (!body?.date || !Array.isArray(body.waves) || body.waves.length === 0) return null;
    const loanInfo = new Map((body.newLoans ?? []).filter((l) => l.id).map((l) => [String(l.id), l]));
    const waves = body.waves.map((w, i): PlanWave => {
      const loanId = w.loan?.id ? String(w.loan.id) : null;
      const info = loanId ? loanInfo.get(loanId) : undefined;
      return {
        id: String(w.id ?? `wave-${i}`),
        label: String(w.label ?? "") || "A wave",
        date: String(w.date ?? ""),
        amount: Number(w.amount) || 0,
        kind: String(w.kind ?? "income"),
        source: w.source ?? null,
        payments: (w.payments ?? [])
          .filter((p) => p.debtId && (Number(p.amount) || 0) > 0)
          .map((p) => ({
            debtId: String(p.debtId),
            amount: Number(p.amount) || 0,
            full: Boolean(p.full),
            toDebtId: p.toDebtId ? String(p.toDebtId) : null,
          })),
        loan:
          loanId && w.loan
            ? {
                id: loanId,
                name: String(w.loan.name ?? "New loan"),
                amount: Math.max(0, Number(w.loan.amount) || 0),
                type: String(info?.type ?? "personal_loan"),
                scope: String(info?.scope ?? "chris"),
                securedBy: info?.securedBy ?? null,
              }
            : null,
      };
    });
    return {
      date: body.date,
      waves,
      detailed: body.waves.some((w) => Array.isArray(w.payments)),
    };
  } catch {
    return null;
  }
}
