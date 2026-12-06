import type { SupabaseClient } from "@supabase/supabase-js";

// Chris's 401k loans (Fidelity, Comerica plan 87865). Until November 2026 they
// were repaid by payroll deduction. After his job ended he set up a monthly
// bank payment instead: $661.68 from BofA Personal 5788 on the 5th, covering
// both open loans (LOAN04 Nov 2025 + LOAN05 Sep 2026). Chris, 12/04/2026:
// "Each payment should shrink what I owe."
//
// The loans are hand-kept debt rows (no Plaid feed), so nothing else lowers
// them. This module spots the bank-side payment and walks both loans down.
//
// The WHOLE payment comes off what's owed. The loans' interest_rate is held at
// 0 on purpose: the interest goes back into Chris's own 401k, so it is not a
// cost (see the debt rows' notes). Fidelity's own balance keeps the interest
// part on the loan, so it reads a little higher than this until a Fidelity
// statement is entered.
//
// How the payment is shared between the loans: by each loan's monthly payment
// (min_monthly_payment), falling back to what's owed on each. A loan is never
// taken below $0 — anything over spills to the other loan.
//
// The 401k "loan receivable" asset (personal_balances) must always equal the
// open 401k loan debt, or net worth counts the same money twice. It is reset
// to the new total after every payment.
//
// Payments dated before PAYMENTS_SINCE are skipped: before then the loans were
// repaid out of paychecks (already recorded), and the 09/01/2026 KeyBank
// payoff of the Jun-2024 loan was applied by hand.

/** Category for a bank payment to the 401k loans. A transfer, never spending. */
export const RETIREMENT_LOAN_CATEGORY = "Transfer:401k Loans";

const PAYMENTS_SINCE = "2026-11-07"; // first day after the last paycheck (severance, 11/06/2026)

const round2 = (n: number) => Math.round(n * 100) / 100;
const fmtMoney = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The monthly 401k loan payment's own label. The Budget counts it in its
 * Loans section: it is real cash going out every month, and unlike a card
 * payment nothing else in the budget already counts the money behind it.
 * Exact match on purpose — "Transfer:401k Loan (Jun 2024)" is the one-off
 * 09/01/2026 payoff, paid with a KeyBank line-of-credit draw, not a bill.
 */
export function isRetirementLoanPaymentCategory(category: string | null | undefined): boolean {
  return (category ?? "").trim().toLowerCase() === RETIREMENT_LOAN_CATEGORY.toLowerCase();
}

/** Any category naming a 401k loan, whatever its prefix. */
function namesRetirementLoan(category: string | null | undefined): boolean {
  return /\b401\s*\(?k\)?\s*loans?\b/i.test(category ?? "");
}

/** Plaid / blank labels that say nothing about where the money went. */
const GENERIC_CATEGORIES = new Set([
  "", "na", "transfer", "transfer out", "uncategorized", "other", "investment", "investments",
]);

/** The marker on each debt_history row, so a payment is only ever applied once. */
const txMarker = (txId: string) => `[tx:${txId}]`;

type Loan = { id: string; name: string; balance: number; monthly: number };

type Candidate = {
  id: string;
  date: string;
  payee: string | null;
  statement_name: string | null;
  amount: number;
  category: string | null;
  usage: string | null;
  status: string | null;
  reviewed: boolean | null;
  notes: string | null;
  created_via: string | null;
};

/**
 * Share one payment between the loans by their monthly payments (or balances),
 * never taking a loan below zero. Shares add back to the payment to the cent,
 * unless every loan is paid off first.
 */
export function shareRetirementLoanPayment(
  loans: { balance: number; monthly: number }[],
  payment: number,
): number[] {
  const shares = loans.map(() => 0);
  let left = round2(payment);
  // Up to one pass per loan: each pass fills the loans that still owe money.
  for (let pass = 0; pass < loans.length && left > 0.004; pass++) {
    const open = loans
      .map((l, i) => ({ i, room: round2(l.balance - shares[i]), weight: l.monthly > 0 ? l.monthly : l.balance }))
      .filter((x) => x.room > 0.004);
    if (!open.length) break;
    const anyMonthly = open.some((x) => loans[x.i].monthly > 0);
    const weights = open.map((x) => (anyMonthly ? Math.max(loans[x.i].monthly, 0) : x.room));
    const total = weights.reduce((s, w) => s + w, 0);
    if (!(total > 0)) break;
    let given = 0;
    open.forEach((x, k) => {
      const want = k === open.length - 1 ? round2(left - given) : round2((left * weights[k]) / total);
      const take = Math.min(want, x.room);
      shares[x.i] = round2(shares[x.i] + take);
      given = round2(given + want);
    });
    left = round2(payment - shares.reduce((s, v) => s + v, 0));
  }
  return shares;
}

/**
 * Apply new 401k loan payments: lower each open loan, log it in debt_history,
 * label the payment as a transfer, and keep the 401k receivable in step.
 * Safe to run repeatedly: a payment is applied once.
 *
 * `ids` limits it to those transactions (a category was just changed);
 * otherwise it sweeps the last `lookbackDays` days.
 */
export async function applyRetirementLoanPayments(
  supabase: SupabaseClient,
  userId: string,
  opts: { ids?: string[]; lookbackDays?: number } = {},
): Promise<{ applied: number }> {
  const result = { applied: 0 };
  if (opts.ids && !opts.ids.length) return result;

  const { data: debts } = await supabase
    .from("debt_accounts")
    .select("id, name, balance, min_monthly_payment")
    .eq("user_id", userId)
    .is("closed_at", null)
    .ilike("name", "401k loan%")
    .order("opened_date", { ascending: true });
  const loans: Loan[] = (debts ?? [])
    .map((d) => ({
      id: String(d.id),
      name: String(d.name ?? ""),
      balance: round2(Number(d.balance ?? 0)),
      monthly: round2(Math.abs(Number(d.min_monthly_payment ?? 0))),
    }))
    .filter((l) => l.balance > 0);
  if (!loans.length) return result;
  const scheduled = round2(loans.reduce((s, l) => s + l.monthly, 0));

  let q = supabase
    .from("transactions")
    .select("id, date, payee, statement_name, amount, category, usage, status, reviewed, notes, created_via")
    .eq("user_id", userId)
    .lt("amount", 0)
    .eq("is_split", false)
    .eq("is_split_parent", false)
    .gte("date", PAYMENTS_SINCE);
  if (opts.ids) {
    q = q.in("id", opts.ids);
  } else {
    const days = opts.lookbackDays ?? 60;
    const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    q = q.gte("date", from).or("payee.ilike.*fidelity*,statement_name.ilike.*fidelity*,category.ilike.*401*loan*");
  }
  const { data: rows } = await q.order("date", { ascending: true }).order("id").limit(500);
  if (!rows?.length) return result;

  let touched = false;
  for (const row of rows as Candidate[]) {
    if (String(row.status ?? "").toLowerCase() === "pending") continue; // Plaid replaces it when it posts
    if (row.usage === "Business") continue;
    if (row.created_via === "paycheck") continue; // payroll slices: already out of gross pay
    const payment = round2(Math.abs(Number(row.amount)));
    const category = (row.category ?? "").trim();
    const fromFidelity = /fidelity/i.test(`${row.payee ?? ""} ${row.statement_name ?? ""}`);
    const labeled = namesRetirementLoan(category);
    if (!labeled) {
      // Recognized by payee alone only when it is unlabeled and about the
      // scheduled amount — a deposit into a Fidelity brokerage account is
      // not a loan payment.
      if (!fromFidelity) continue;
      if (!GENERIC_CATEGORIES.has(category.toLowerCase())) continue;
      if (!(scheduled > 0) || Math.abs(payment - scheduled) > scheduled * 0.15) continue;
    }

    const { count: done } = await supabase
      .from("debt_history")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .like("note", `%${txMarker(row.id)}%`);
    if ((done ?? 0) > 0) continue;

    const shares = shareRetirementLoanPayment(loans, payment);
    if (!shares.some((s) => s > 0)) continue;

    const dateUs = `${row.date.slice(5, 7)}/${row.date.slice(8, 10)}/${row.date.slice(0, 4)}`;
    const parts = loans
      .map((l, i) => (shares[i] > 0 ? `$${fmtMoney(shares[i])} to ${l.name}` : null))
      .filter(Boolean)
      .join(" + ");
    const why = `$${fmtMoney(payment)} 401k loan payment on ${dateUs}: ${parts}. ` +
      "The whole payment lowers what's owed (the interest goes back into your own 401k).";

    // All or nothing. The history row's marker is what says "already
    // applied", so a half-finished payment was either applied again on the
    // next run (balance lowered, marker missing) or never finished (one loan
    // lowered and marked, the other skipped for good). On any failure, undo
    // what this payment changed and try again next run.
    const applied: { loan: (typeof loans)[number]; prev: number; historyId: string | null }[] = [];
    let failed = false;
    for (let i = 0; i < loans.length; i++) {
      const share = shares[i];
      if (!(share > 0)) continue;
      const loan = loans[i];
      const prev = loan.balance;
      const next = round2(Math.max(0, prev - share));
      const { error: upErr } = await supabase
        .from("debt_accounts")
        .update({ balance: next, updated_at: new Date().toISOString() })
        .eq("id", loan.id)
        .eq("user_id", userId);
      if (upErr) { failed = true; break; }
      const entry: (typeof applied)[number] = { loan, prev, historyId: null };
      applied.push(entry);
      loan.balance = next;
      const { data: hist, error: histErr } = await supabase
        .from("debt_history")
        .insert({
          account_id: loan.id,
          user_id: userId,
          date: row.date,
          balance: next,
          payment_made: share,
          interest_charged: 0,
          note: `401k loan payment ${txMarker(row.id)}: ${why}`,
        })
        .select("id")
        .single();
      if (histErr || !hist) { failed = true; break; }
      entry.historyId = String(hist.id);
    }
    if (failed) {
      for (const a of applied) {
        await supabase
          .from("debt_accounts")
          .update({ balance: a.prev, updated_at: new Date().toISOString() })
          .eq("id", a.loan.id)
          .eq("user_id", userId);
        if (a.historyId) {
          await supabase.from("debt_history").delete().eq("id", a.historyId).eq("user_id", userId);
        }
        a.loan.balance = a.prev;
      }
      console.error(`[401k-loan-paydown] payment ${row.id} not applied; will retry`);
      continue;
    }

    // Label it (only when Plaid's label said nothing) and leave it for Chris to
    // check, like every other automatic change.
    const update: Record<string, unknown> = {
      reviewed: false,
      reviewed_at: null,
      notes: row.notes ? `${row.notes}\n${why}` : why,
    };
    if (!labeled) {
      update.category = RETIREMENT_LOAN_CATEGORY;
      update.category_source = "auto-401k-loan";
    }
    await supabase.from("transactions").update(update).eq("id", row.id).eq("user_id", userId);

    touched = true;
    result.applied++;
  }

  if (touched) await syncRetirementLoanReceivable(supabase, userId);
  return result;
}

/** Set the 401k "loan receivable" asset to the open 401k loan debt. */
async function syncRetirementLoanReceivable(supabase: SupabaseClient, userId: string): Promise<void> {
  const { data: open } = await supabase
    .from("debt_accounts")
    .select("balance")
    .eq("user_id", userId)
    .is("closed_at", null)
    .ilike("name", "401k loan%");
  const total = round2((open ?? []).reduce((s, d) => s + Number(d.balance ?? 0), 0));
  await supabase
    .from("personal_balances")
    .update({ amount: total, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("kind", "asset")
    .ilike("label", "%401(k)%loan receivable%");
}
