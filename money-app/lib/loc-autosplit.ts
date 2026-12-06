import type { SupabaseClient } from "@supabase/supabase-js";
import { splitFromBalance } from "./amortization";
import { bookedInterestPieces, capMonthInterest } from "./autosplit-month-interest";
import { buildAccountLabel } from "./account-classify";

// Plaid's /transactions/sync NEVER returns transactions for loan / line-of-
// credit accounts — only depository (checking/savings) and credit cards. So a
// personal LOC (e.g. the Kinecta "Personal LOC") can't be auto-fed or auto-
// categorized the way every other account is. The one place a LOC payment IS
// visible through Plaid is the DEPOSITORY-side leg: paying the LOC from Kinecta
// Savings shows up there as "To Loan 01" (money out), and a draw from the LOC
// shows up as "From Loan 01" (money in). This module hooks onto those legs to:
//   1. auto-split a LOC payment into its Interest + Principal parts, and
//   2. label a LOC draw as a transfer to the LOC.
//
// The split uses splitFromBalance(currentBalance, rate, actualPayment) so the
// two children always sum back to the exact bank amount (no reconcile drift).
// Everything it creates or relabels is left reviewed=false so Chris audits it.

type ItemAccount = {
  id: string;
  plaid_account_id: string;
  name?: string | null;
  custom_name?: string | null;
  type?: string | null;
  subtype?: string | null;
  scope?: string | null;
};

// A loan / line-of-credit account — the kind Plaid won't feed transactions for.
function isLoanAccount(a: ItemAccount): boolean {
  const t = (a.type ?? "").toLowerCase();
  const s = (a.subtype ?? "").toLowerCase();
  return t === "loan" || s === "line of credit" || s === "line_of_credit";
}

// A real bank account (checking/savings) — where the LOC payment/draw legs land.
function isDepositoryAccount(a: ItemAccount): boolean {
  const t = (a.type ?? "").toLowerCase();
  const s = (a.subtype ?? "").toLowerCase();
  return t === "depository" || s === "checking" || s === "savings";
}

// Payee looks like a PAYMENT into the line of credit — money leaving the bank
// account to pay the LOC down. Kinecta Savings labels this "To Loan 01".
const LOC_PAYMENT_RE = /\b(?:to\s+loan|loan\s+(?:payment|pmt|pymt)|payment\s+to\s+loan)\b/i;
// Payee looks like a DRAW from the line of credit — borrowed money arriving in
// the bank account. Kinecta Savings labels this "From Loan 01" / "Loan Advance".
const LOC_DRAW_RE = /\b(?:from\s+loan|loan\s+advance|advance\s+from\s+loan)\b/i;

// Categories we're willing to overwrite when labeling a draw — only generic /
// unresolved ones, never a real category the user already set.
function isGenericCategory(c: string | null | undefined): boolean {
  return !c || c === "Transfer" || c === "Loan Disbursements";
}

export async function autoSplitLocPayments(
  supabase: SupabaseClient,
  userId: string,
  sourceHashes: string[],
  itemAccounts: ItemAccount[],
): Promise<void> {
  if (!sourceHashes.length) return;

  const locAccounts = itemAccounts.filter(isLoanAccount);
  // Only auto-route when the item has exactly ONE LOC — with two, which loan a
  // generic "To Loan" payment belongs to is ambiguous, so leave it manual.
  if (locAccounts.length !== 1) return;
  const loc = locAccounts[0];
  const locLabel = buildAccountLabel(loc);
  const depIds = new Set(
    itemAccounts.filter(isDepositoryAccount).map((a) => a.id),
  );
  if (!depIds.size) return;

  // Rate + running balance for the split come from the debt_accounts row linked
  // to this LOC. Without a known balance we can't compute interest, so we skip
  // the split (and just label) rather than mis-book the whole payment.
  const { data: debt } = await supabase
    .from("debt_accounts")
    .select("interest_rate, balance")
    .eq("user_id", userId)
    .eq("plaid_account_id", loc.plaid_account_id)
    .maybeSingle();
  const annualRate =
    debt?.interest_rate != null ? Number(debt.interest_rate) / 100 : 0;
  const locBalance =
    debt?.balance != null ? Math.abs(Number(debt.balance)) : 0;

  // Reuse the exact Interest / Principal categories Chris last used, so the
  // auto-split lands in the same chart buckets he reconciles against. The
  // split children live on the DEPOSITORY account (the LOC itself never gets
  // fed transactions — that's this module's whole premise), so look there and
  // narrow to LOC-payment payees. Fall back to generics only with no history.
  const { data: priorSplitRows } = await supabase
    .from("transactions")
    .select("payee, category, date")
    .eq("user_id", userId)
    .in("plaid_account_id", [...depIds])
    .eq("is_split", true)
    .order("date", { ascending: false })
    .limit(200);
  const priorSplits = (priorSplitRows ?? []).filter((r) =>
    LOC_PAYMENT_RE.test((r.payee ?? "") as string),
  );
  const findCat = (re: RegExp, fallback: string): string =>
    priorSplits.find((r) =>
      re.test(`${r.payee ?? ""} ${r.category ?? ""}`),
    )?.category ?? fallback;
  const interestCat = findCat(/interest/i, "Debt & Interest");
  const principalCat = findCat(/principal/i, `Transfer:${locLabel}`);

  // Only the rows we just synced this batch.
  const { data: rows } = await supabase
    .from("transactions")
    .select(
      "id, date, account, payee, amount, category, usage, plaid_account_id, is_split, is_split_parent",
    )
    .eq("user_id", userId)
    .in("source_hash", sourceHashes);
  if (!rows?.length) return;

  // Interest this line has already been charged per month — by an earlier
  // sync's split, or earlier in this batch. A month is charged once.
  const bookedByMonth = new Map<string, number>();
  const bookedIn = async (month: string): Promise<number> => {
    const cached = bookedByMonth.get(month);
    if (cached !== undefined) return cached;
    const pieces = await bookedInterestPieces(supabase, userId, "loc-autosplit", month, [...depIds]);
    const total = pieces.reduce((s, p) => s + p.amount, 0);
    bookedByMonth.set(month, total);
    return total;
  };

  for (const row of rows) {
    if (!depIds.has(row.plaid_account_id as string)) continue; // bank-side legs only
    if (row.is_split || row.is_split_parent) continue; // already handled
    const payee = (row.payee ?? "") as string;
    const amount = Number(row.amount);

    // ── Payment INTO the LOC → auto-split into Principal + Interest ──────────
    if (amount < 0 && LOC_PAYMENT_RE.test(payee)) {
      const payment = Math.round(Math.abs(amount) * 100) / 100;
      if (payment <= 0 || locBalance <= 0) continue; // can't split safely — leave it
      const month = String(row.date).slice(0, 7);
      let booked: number;
      try {
        booked = await bookedIn(month);
      } catch {
        continue; // can't tell what the month was charged — leave it whole
      }
      const { interest, principal } = capMonthInterest(
        splitFromBalance(locBalance, annualRate, payment),
        payment,
        booked,
      );
      const children = [
        { category: principalCat, amount: -principal, tag: "principal" },
        { category: interestCat, amount: -interest, tag: "interest" },
      ].filter((c) => Math.abs(c.amount) > 0);
      if (!children.length) continue;

      // Children carry the same source_hash scheme the UI split uses
      // (`split:<parentId>:…`) so a later manual re-split cleans them up too.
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
          created_via: "loc-autosplit",
        })),
      );
      if (insErr) continue; // don't flip the parent if children failed to land

      const { error: flipErr } = await supabase
        .from("transactions")
        .update({
          exclusion: true,
          is_split_parent: true,
          category: principalCat,
          category_source: "auto-split",
        })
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
      bookedByMonth.set(month, booked + interest);
      continue;
    }

    // ── Draw FROM the LOC (borrowed money) → label as a transfer ─────────────
    if (amount > 0 && LOC_DRAW_RE.test(payee) && isGenericCategory(row.category as string | null)) {
      await supabase
        .from("transactions")
        .update({ category: `Transfer:${locLabel}`, category_source: "auto-split" })
        .eq("id", row.id as string)
        .eq("user_id", userId);
    }
  }
}
