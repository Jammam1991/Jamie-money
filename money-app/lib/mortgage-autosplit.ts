import type { SupabaseClient } from "@supabase/supabase-js";
import { splitFromBalance } from "./amortization";
import { bookedInterestPieces, capMonthInterest } from "./autosplit-month-interest";
import { isPrincipalCategory, isInterestChargeTxn } from "./period-interest";

// A mortgage loan account — like a LOC — is never fed transactions by Plaid
// (loan-type accounts don't sync). The payment only shows up as the bank-side
// leg: "Td Bank Mortgage Bill Payment" or "BEACON BANK & TR DES:MTGPAYMENT"
// leaving Lennon Court checking. This module hooks that leg and splits the
// payment into its Interest + Principal parts using the loan's current
// balance, so the register records how much of each payment actually paid the
// loan down vs. went to interest.
//
// It is deliberately conservative — it only fires for a well-defined mortgage
// (fixed term + known balance + known rate) whose distinctive name tokens
// uniquely identify the payee, and it leaves everything reviewed=false so Chris
// audits it. Escrow-inflated payments (property tax/insurance bundled in) can't
// be auto-separated here, so they'd over-book principal — that's why this only
// runs for loans with a set term (clean P&I schedules), and Chris reviews.
//
// A hand-kept loan (plaid_account_id "manual:…", e.g. the Beacon HELOC) has no
// feed moving its balance, so after each split the balance is walked down by
// the principal here. Without that, every later payment would be split off the
// same stale balance and over-book interest month after month.

const INTEREST_CAT = "Debt & Interest:Loan Interest";
const PRINCIPAL_CAT = "Debt & Interest:Loan Principal";

// Words in a loan name that don't help match a bank-statement payee. "Beacon
// HELOC" must key on "beacon" alone: the bank line reads "BEACON BANK & TR
// DES:MTGPAYMENT" and never says HELOC — requiring it is why the Oct and Nov
// 2026 Beacon payments sat unsplit.
const NAME_STOPWORDS = new Set([
  "bank", "the", "loan", "and", "for", "of", "to", "heloc", "home", "equity",
]);

// Distinctive lowercase tokens (len ≥ 3) from a loan name, e.g. "TD Bank
// Mortgage" → ["mortgage"], "Beacon HELOC" → ["beacon"]. Used to recognize the
// payment payee.
function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !NAME_STOPWORDS.has(w));
}

type MortgageAccount = {
  id: string;
  name: string;
  balance: number;
  rate: number; // annual decimal, e.g. 0.034
  tokens: string[];
  /** Synthetic "manual:<uuid>" when hand-kept, else the Plaid account id. */
  plaidAccountId: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

const fmtMoney = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The Principal / Interest categories this loan's last split used, so a new
 * split lands in the same buckets Chris reconciles against (the Beacon splits
 * have always used "Interest Expense", TD's "Loan Interest"). Found through the
 * most recent split parent whose payee carries the loan's tokens — the
 * children's own payees are often relabeled ("[Interest] Berkshire Bank HELOC").
 */
async function priorSplitCategories(
  supabase: SupabaseClient,
  userId: string,
  loan: MortgageAccount,
): Promise<{ principal: string; interest: string }> {
  const fallback = { principal: PRINCIPAL_CAT, interest: INTEREST_CAT };
  let q = supabase
    .from("transactions")
    .select("id")
    .eq("user_id", userId)
    .eq("is_split_parent", true);
  for (const t of loan.tokens) q = q.ilike("payee", `%${t}%`);
  const { data: parents } = await q.order("date", { ascending: false }).limit(1);
  const parentId = parents?.[0]?.id as string | undefined;
  if (!parentId) return fallback;

  const { data: kids } = await supabase
    .from("transactions")
    .select("category")
    .eq("user_id", userId)
    .like("source_hash", `split:${parentId}:%`);
  const cats = (kids ?? []).map((k) => (k.category as string | null) ?? null);
  const principal = cats.find((c) => isPrincipalCategory(c));
  const interest = cats.find((c) => isInterestChargeTxn({ payee: null, category: c }));
  return {
    principal: principal ?? fallback.principal,
    interest: interest ?? fallback.interest,
  };
}

export async function autoSplitMortgagePayments(
  supabase: SupabaseClient,
  userId: string,
  sourceHashes: string[],
): Promise<void> {
  if (!sourceHashes.length) return;

  // Only well-defined mortgages: a set term_months (clean P&I schedule), a known
  // positive balance and rate. This naturally excludes 0%-deferred balloons and
  // open-ended HELOCs, leaving amortizing first mortgages and closed-end home
  // equity loans.
  const { data: debts } = await supabase
    .from("debt_accounts")
    .select("id, name, balance, interest_rate, term_months, type, plaid_account_id")
    .eq("user_id", userId)
    .eq("type", "mortgage")
    .is("closed_at", null)
    .not("term_months", "is", null)
    .gt("balance", 0)
    .gt("interest_rate", 0);
  if (!debts?.length) return;

  const mortgages: MortgageAccount[] = debts
    .map((d) => ({
      id: String(d.id),
      name: String(d.name ?? ""),
      balance: Math.abs(Number(d.balance)),
      rate: Number(d.interest_rate) / 100,
      tokens: nameTokens(String(d.name ?? "")),
      plaidAccountId: (d.plaid_account_id as string | null) ?? null,
    }))
    .filter((m) => m.tokens.length > 0);
  if (!mortgages.length) return;

  const { data: rows } = await supabase
    .from("transactions")
    .select("id, date, account, payee, amount, category, usage, plaid_account_id, is_split, is_split_parent")
    .eq("user_id", userId)
    .in("source_hash", sourceHashes)
    // Oldest first, so two payments in one sync walk a hand-kept balance in order.
    .order("date", { ascending: true });
  if (!rows?.length) return;

  const catsByLoan = new Map<string, { principal: string; interest: string }>();
  // Interest each loan has already been charged per month (key loanId|month):
  // a month is charged once, however many payments it holds. The pieces carry
  // the payment's payee, which names the loan.
  const bookedByLoanMonth = new Map<string, number>();
  const bookedFor = async (loan: MortgageAccount, month: string): Promise<number> => {
    const key = `${loan.id}|${month}`;
    const cached = bookedByLoanMonth.get(key);
    if (cached !== undefined) return cached;
    const pieces = await bookedInterestPieces(supabase, userId, "mortgage-autosplit", month);
    const total = pieces
      .filter((p) => {
        const payee = (p.payee ?? "").toLowerCase();
        return loan.tokens.every((t) => payee.includes(t));
      })
      .reduce((s, p) => s + p.amount, 0);
    bookedByLoanMonth.set(key, total);
    return total;
  };

  for (const row of rows) {
    if (row.is_split || row.is_split_parent) continue; // already handled
    const amount = Number(row.amount);
    if (amount >= 0) continue; // a mortgage payment is money leaving the bank
    const payee = ((row.payee ?? "") as string).toLowerCase();

    // Match only when exactly ONE mortgage's tokens all appear in the payee —
    // with two ambiguous matches, leave it manual rather than guess the loan.
    const matches = mortgages.filter((m) => m.tokens.every((t) => payee.includes(t)));
    if (matches.length !== 1) continue;
    const loan = matches[0];
    if (loan.balance <= 0) continue; // can't compute interest safely

    const payment = round2(Math.abs(amount));
    const month = String(row.date).slice(0, 7);
    let booked: number;
    try {
      booked = await bookedFor(loan, month);
    } catch {
      continue; // can't tell what the month was charged — leave it whole
    }
    const { interest, principal } = capMonthInterest(
      splitFromBalance(loan.balance, loan.rate, payment),
      payment,
      booked,
    );

    let cats = catsByLoan.get(loan.id);
    if (!cats) {
      cats = await priorSplitCategories(supabase, userId, loan);
      catsByLoan.set(loan.id, cats);
    }
    const children = [
      { category: cats.principal, amount: -principal, tag: "principal" },
      { category: cats.interest, amount: -interest, tag: "interest" },
    ].filter((c) => Math.abs(c.amount) > 0);
    // Two pieces normally. One — all principal — only for a later payment in a
    // month whose interest is already booked (an extra principal payment).
    if (children.length < 2 && !(booked > 0 && principal > 0)) continue;

    const { error: insErr } = await supabase.from("transactions").insert(
      children.map((c) => ({
        user_id: userId,
        date: row.date,
        account: row.account,
        payee: row.payee,
        plaid_account_id: row.plaid_account_id,
        usage: row.usage ?? null,
        category: c.category,
        category_source: "auto-split",
        amount: c.amount,
        is_split: true,
        reviewed: false,
        reviewed_at: null,
        source_hash: `split:${row.id}:${c.tag}`,
        created_via: "mortgage-autosplit",
      })),
    );
    if (insErr) continue; // don't flip the parent if children failed to land

    const { error: flipErr } = await supabase
      .from("transactions")
      .update({ exclusion: true, is_split_parent: true })
      .eq("id", row.id as string)
      .eq("user_id", userId);
    if (flipErr) {
      // The parent still counts in full — take the pieces back out, or the
      // payment counts twice.
      await supabase
        .from("transactions")
        .delete()
        .eq("user_id", userId)
        .like("source_hash", `split:${row.id}:%`);
      continue;
    }
    bookedByLoanMonth.set(`${loan.id}|${month}`, booked + interest);

    // Hand-kept loan: nothing else will move its balance, so record the
    // payment and walk the balance down by the principal it just booked. A
    // Plaid-linked loan is left alone — syncLiabilities owns its balance.
    if (loan.plaidAccountId?.startsWith("manual:")) {
      const before = loan.balance;
      const after = round2(before - principal);
      const { error: balErr } = await supabase
        .from("debt_accounts")
        .update({ balance: after, updated_at: new Date().toISOString() })
        .eq("id", loan.id)
        .eq("user_id", userId);
      if (balErr) continue;
      loan.balance = after;
      // The Accounts page keeps a mirror of a manual loan's balance; keep the
      // two copies agreeing.
      await supabase
        .from("plaid_accounts")
        .update({ current_balance: after, last_updated: new Date().toISOString() })
        .eq("user_id", userId)
        .eq("plaid_account_id", loan.plaidAccountId);
      await supabase.from("debt_history").insert({
        account_id: loan.id,
        user_id: userId,
        date: row.date,
        balance: after,
        payment_made: 0,
        interest_charged: 0,
        note:
          `Auto-split payment ${row.date} $${fmtMoney(payment)} = principal $${fmtMoney(principal)}` +
          ` + interest $${fmtMoney(interest)} (computed: ${round2(loan.rate * 100)}%/12 x balance` +
          ` $${fmtMoney(before)}; no statement)`,
      });
    }
  }
}
