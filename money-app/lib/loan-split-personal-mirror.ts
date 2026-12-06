// A personal loan the BUSINESS pays (SoFi — see lib/loan-split-config.ts) shows
// up twice:
//   • Business: "SoFi Bank PL" leaves Montier ••4192 and is booked as principal
//     (Due to Chris) + interest (business share / distribution).
//   • Personal: Plaid feeds the loan account's side, "Scheduled Payment"
//     +$1,709.58, which it calls a "Transfer". A transfer whose other leg is in
//     no personal account — the money came from the business.
//
// This copies the business split onto that personal row:
//   • principal → the business↔personal clearing category (the config's
//     personalPrincipalCategory), the same bucket the hand-booked Apr–Jun 2026
//     "Principal Reduction" rows use. It moves the personal Boxing RX loan
//     balance by exactly what the business took off "Due to Chris".
//   • interest  → kept as an excluded row. Personal already reads this
//     interest from the business books (lib/business-paid-loan-interest), so
//     counting it here too would double it.
//
// Runs after bookConfiguredLoanSplits. Re-running is safe: an unsplit row is
// split once, and a row it split before is re-synced to the business entry —
// so when an estimate is corrected from the lender's statement, the personal
// side follows on the next sync. A row Chris split or categorized by hand is
// never touched.

import type { SupabaseClient } from "@supabase/supabase-js";
import { CONFIGURED_LOAN_SPLITS, matchConfiguredLoan, type ConfiguredLoanSplit } from "./loan-split-config";

export const LOAN_MIRROR_VIA = "loan-split-mirror";
const INTEREST_CAT = "Debt & Interest:Loan Interest";
// Personal (loan side) and business (bank side) post a day or two apart:
// 10/06 vs 10/07, 11/05 vs 11/06/2026.
const WINDOW_DAYS = 5;

const round2 = (n: number) => Math.round(n * 100) / 100;
const cents = (n: number) => Math.round(n * 100);
const fmt = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayGap = (a: string, b: string) =>
  Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / 86400000));

type Booking = {
  txId: string;
  date: string;
  amount: number;
  principal: number;
  shares: number[]; // one per cfg.interest slice
  interest: number;
  estimated: boolean;
};

/** Every booked business payment for this loan, with its principal/interest lines. */
async function loadBookings(
  supabase: SupabaseClient,
  userId: string,
  cfg: ConfiguredLoanSplit,
): Promise<Booking[]> {
  const { data: feed } = await supabase
    .from("business_bank_feed")
    .select("date, name, merchant_name, amount, business_transaction_id")
    .eq("user_id", userId)
    .gte("date", cfg.paymentsSince)
    .lt("amount", 0)
    .not("business_transaction_id", "is", null);
  const rows = (feed ?? []).filter(
    (r) => matchConfiguredLoan(r.name as string | null, r.merchant_name as string | null)?.key === cfg.key,
  );
  if (!rows.length) return [];

  const txIds = rows.map((r) => r.business_transaction_id as string);
  const [{ data: lines }, { data: txs }] = await Promise.all([
    supabase
      .from("business_transaction_lines")
      .select("transaction_id, account_id, debit")
      .eq("user_id", userId)
      .in("transaction_id", txIds),
    supabase.from("business_transactions").select("id, memo").eq("user_id", userId).in("id", txIds),
  ]);
  const memoById = new Map((txs ?? []).map((t) => [t.id as string, (t.memo as string | null) ?? ""]));

  const out: Booking[] = [];
  for (const r of rows) {
    const txId = r.business_transaction_id as string;
    const mine = (lines ?? []).filter((l) => l.transaction_id === txId);
    const debitOn = (acct: string) =>
      round2(mine.filter((l) => l.account_id === acct).reduce((s, l) => s + Number(l.debit || 0), 0));
    const amount = round2(Math.abs(Number(r.amount)));
    const principal = debitOn(cfg.principalAccountId);
    const shares = cfg.interest.map((s) => debitOn(s.accountId));
    const interest = round2(shares.reduce((s, x) => s + x, 0));
    // Only an entry that is exactly principal + interest can be mirrored —
    // anything else was booked some other way and is left for a person.
    if (principal < 0 || interest < 0 || cents(principal + interest) !== cents(amount)) continue;
    out.push({
      txId,
      date: r.date as string,
      amount,
      principal,
      shares,
      interest,
      estimated: /^estimated/i.test(memoById.get(txId) ?? ""),
    });
  }
  return out;
}

function childNotes(cfg: ConfiguredLoanSplit, b: Booking) {
  const tail = b.estimated
    ? " The business figures are an ESTIMATE until the lender's statement is applied; this row follows when they change."
    : "";
  return {
    principal:
      `${cfg.principalMemo}. Paid from the business account and booked on the Business side; ` +
      `mirrored here so the personal Boxing RX loan balance matches.${tail}`,
    interest:
      `Interest paid from the business account: ` +
      cfg.interest.map((s, i) => `${fmt(b.shares[i])} ${s.memo}`).join("; ") +
      `. Excluded here because Personal already reads this interest from the business books.${tail}`,
  };
}

export async function mirrorConfiguredLoanPaymentsToPersonal(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ split: number; resynced: number }> {
  const result = { split: 0, resynced: 0 };

  for (const cfg of CONFIGURED_LOAN_SPLITS) {
    // The personal loan account: debt_accounts stores the Plaid account id,
    // transactions store the plaid_accounts row id.
    const { data: debt } = await supabase
      .from("debt_accounts")
      .select("plaid_account_id")
      .eq("id", cfg.personalDebtAccountId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!debt?.plaid_account_id) continue;
    const { data: acct } = await supabase
      .from("plaid_accounts")
      .select("id")
      .eq("user_id", userId)
      .eq("plaid_account_id", debt.plaid_account_id as string)
      .maybeSingle();
    if (!acct?.id) continue;

    const { data: rows } = await supabase
      .from("transactions")
      .select("id, date, account, payee, amount, category, category_source, usage, plaid_account_id, is_split_parent")
      .eq("user_id", userId)
      .eq("plaid_account_id", acct.id as string)
      .eq("is_split", false)
      .gte("date", cfg.paymentsSince)
      .gt("amount", 0)
      .order("date", { ascending: true });
    if (!rows?.length) continue;

    const bookings = await loadBookings(supabase, userId, cfg);
    if (!bookings.length) continue;
    const claimed = new Set<string>();

    for (const row of rows) {
      const amount = round2(Number(row.amount));
      // The business booking of this same payment: same amount to the cent,
      // closest date within the window. A tie means two candidates — guess
      // neither.
      const near = bookings
        .filter((b) => !claimed.has(b.txId) && cents(b.amount) === cents(amount))
        .map((b) => ({ b, gap: dayGap(b.date, row.date as string) }))
        .filter((x) => x.gap <= WINDOW_DAYS)
        .sort((x, y) => x.gap - y.gap);
      if (!near.length || (near.length > 1 && near[0].gap === near[1].gap)) continue;
      const b = near[0].b;
      // Spoken for even if this row is skipped below (split or categorized by
      // hand) — it is still this booking's personal side, not another row's.
      claimed.add(b.txId);
      const notes = childNotes(cfg, b);

      if (row.is_split_parent) {
        // Already split — re-sync only if WE split it (both children ours).
        const { data: kids } = await supabase
          .from("transactions")
          .select("id, amount, notes, created_via, source_hash")
          .eq("user_id", userId)
          .like("source_hash", `split:${row.id}:%`);
        const p = (kids ?? []).find((k) => k.source_hash === `split:${row.id}:principal`);
        const i = (kids ?? []).find((k) => k.source_hash === `split:${row.id}:interest`);
        if (!p || !i || (kids ?? []).length !== 2) continue;
        if (p.created_via !== LOAN_MIRROR_VIA || i.created_via !== LOAN_MIRROR_VIA) continue;
        const stale =
          cents(Number(p.amount)) !== cents(b.principal) ||
          cents(Number(i.amount)) !== cents(b.interest) ||
          p.notes !== notes.principal ||
          i.notes !== notes.interest;
        if (!stale) continue;
        await supabase
          .from("transactions")
          .update({ amount: b.principal, notes: notes.principal })
          .eq("id", p.id as string)
          .eq("user_id", userId);
        await supabase
          .from("transactions")
          .update({ amount: b.interest, notes: notes.interest })
          .eq("id", i.id as string)
          .eq("user_id", userId);
        result.resynced++;
        continue;
      }

      // Unsplit: only the generic label Plaid gave it. A category Chris chose
      // stays his.
      const cat = ((row.category as string | null) ?? "").trim().toLowerCase();
      if (cat !== "" && cat !== "transfer") continue;
      if (row.category_source === "human") continue;

      const base = {
        user_id: userId,
        date: row.date,
        account: row.account,
        payee: row.payee,
        plaid_account_id: row.plaid_account_id,
        usage: row.usage ?? null,
        category_source: "auto-split",
        is_split: true,
        reviewed: false,
        reviewed_at: null,
        created_via: LOAN_MIRROR_VIA,
      };
      const children = [
        {
          ...base,
          category: cfg.personalPrincipalCategory,
          amount: b.principal,
          exclusion: false,
          notes: notes.principal,
          source_hash: `split:${row.id}:principal`,
        },
        {
          ...base,
          category: INTEREST_CAT,
          amount: b.interest,
          exclusion: true,
          notes: notes.interest,
          source_hash: `split:${row.id}:interest`,
        },
      ].filter((c) => cents(c.amount) > 0);
      if (!children.length) continue;

      const { error: insErr } = await supabase.from("transactions").insert(children);
      if (insErr) continue; // leave the parent as it was

      await supabase
        .from("transactions")
        .update({ exclusion: true, is_split_parent: true })
        .eq("id", row.id as string)
        .eq("user_id", userId);
      result.split++;
    }
  }

  return result;
}
