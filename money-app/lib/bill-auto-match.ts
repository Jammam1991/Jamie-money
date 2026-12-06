/**
 * Ticking Bill Pay off against the real ledger.
 *
 * Every Bill Pay page calls this once per render, before it reads the month's
 * `bill_payments` rows. It finds the posting behind each bill (see
 * `lib/bill-ledger-match.ts` for the matching rules), marks the ones it is sure
 * about as paid on the day the money actually moved, and hands the page the
 * full set of matches so it can show where each one came from.
 *
 * When it ticks a bill (or finds the posting behind one already ticked by
 * hand), it saves what actually posted as `paid_amount`, so the row shows the
 * real charge instead of the price typed in when the bill was set up. A $85.54
 * charge against an $86.41 bill is close enough to count as the bill, but the
 * row should still say $85.54.
 *
 * Two rules keep the user in charge:
 *
 *  • A month marked "skipped" is never overruled.
 *  • Un-ticking an auto-matched bill records an ignore for that month, so the
 *    next page load doesn't argue. `setBillMatchIgnored` writes it.
 *
 * Bills flagged "affects credit report" tick off like any other (Chris,
 * 11/28/2026). They used to wait for a hand-click, which left a paid card
 * reading "Overdue" in red until someone noticed.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysISO } from "@/lib/cashflow";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  billMatchIgnoreKey,
  billMatchIgnoredSet,
  matchBillsToLedger,
  MATCH_DAYS_EARLY,
  MATCH_DAYS_LATE,
  normalizeAccountName,
  type BillCandidate,
  type BillMatchInfo,
  type LedgerRow,
} from "@/lib/bill-ledger-match";

export type { BillMatchInfo };

/** Nothing matched, nothing written. */
const none = (): Map<string, BillMatchInfo> => new Map();

/**
 * Matching looks backwards from the due date, so a month is worth re-checking
 * for a while after it ends. Past that, a month is history: opening it should
 * not start rewriting rows.
 */
const STALE_AFTER_DAYS = 75;

function isMissingColumn(err: unknown): boolean {
  return (err as { code?: string })?.code === "42703";
}

function monthEnd(year: number, month: number): string {
  const last = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

/**
 * Find (and where allowed, record) the payment behind every bill in one month.
 *
 * Returns `bill_id → match`. Safe to call on any month: months that ended more
 * than {@link STALE_AFTER_DAYS} ago return an empty map without touching a row.
 */
export async function autoMatchBillPayments(
  supabase: SupabaseClient,
  userId: string,
  scope: "personal" | "business",
  year: number,
  month: number,
  today: string,
): Promise<Map<string, BillMatchInfo>> {
  if (monthEnd(year, month) < addDaysISO(today, -STALE_AFTER_DAYS)) return none();

  // ── the month's bills, with the fields matching needs ────────────────────
  type BillDef = {
    id: string; payee_name: string; amount: number; affects_credit: boolean;
    pay_from_account: string | null; source_recurring_key: string | null;
  };
  let billDefs: BillDef[] = [];
  {
    const { data, error } = await supabase
      .from("recurring_bills")
      .select("id, payee_name, amount, affects_credit, pay_from_account, source_recurring_key")
      .eq("user_id", userId)
      .eq("active", true)
      .eq("scope", scope);
    // Pre-migration columns: without scope/pay_from_account there is nothing
    // reliable to match a business bill on, and personal can still try on name.
    if (error) {
      if (!isMissingColumn(error) || scope === "business") return none();
      const { data: fallback } = await supabase
        .from("recurring_bills")
        .select("id, payee_name, amount, affects_credit")
        .eq("user_id", userId)
        .eq("active", true);
      billDefs = (fallback ?? []).map((b) => ({
        ...(b as Omit<BillDef, "pay_from_account" | "source_recurring_key">),
        pay_from_account: null,
        source_recurring_key: null,
      }));
    } else {
      billDefs = (data ?? []) as BillDef[];
    }
  }
  if (billDefs.length === 0) return none();

  const billById = new Map(billDefs.map((b) => [b.id, b]));

  // ── this month's rows ────────────────────────────────────────────────────
  type PaymentRow = {
    id: string; bill_id: string; due_date: string | null; amount: number;
    paid: boolean; payment_status: string | null; paid_amount: number | null;
  };
  let payments: PaymentRow[] = [];
  {
    const { data, error } = await supabase
      .from("bill_payments")
      .select("id, bill_id, due_date, amount, paid, payment_status, paid_amount")
      .eq("user_id", userId)
      .eq("year", year)
      .eq("month", month);
    if (error && isMissingColumn(error)) {
      const { data: fallback } = await supabase
        .from("bill_payments")
        .select("id, bill_id, due_date, amount, paid")
        .eq("user_id", userId)
        .eq("year", year)
        .eq("month", month);
      payments = (fallback ?? []).map((p) => ({
        ...(p as Omit<PaymentRow, "payment_status" | "paid_amount">),
        payment_status: null,
        paid_amount: null,
      }));
    } else if (error) {
      return none();
    } else {
      payments = (data ?? []) as PaymentRow[];
    }
  }
  const mine = payments.filter((p) => billById.has(p.bill_id) && p.due_date);
  if (mine.length === 0) return none();

  // The window every bill in this month could have posted in. Nothing in the
  // future counts — a bill can't have been paid tomorrow.
  const dues = mine.map((p) => p.due_date!).sort();
  const from = addDaysISO(dues[0]!, -MATCH_DAYS_EARLY);
  const to = [addDaysISO(dues[dues.length - 1]!, MATCH_DAYS_LATE), today].sort()[0]!;
  if (from > to) return none();

  // ── accounts, so "Paid from" can be compared with where a posting landed ──
  const [{ data: acctRows }, { data: ignoreRows }] = await Promise.all([
    supabase.from("plaid_accounts").select("id, name, custom_name, is_hidden").eq("user_id", userId),
    // Read them all and filter by prefix in `billMatchIgnoredSet` rather than
    // pushing the "nomatch|" prefix into a LIKE: this table only ever holds one
    // row per hand-edited occurrence, and it keeps the prefix in one place.
    supabase
      .from("cashflow_instance_overrides")
      .select("item_key, occ_date")
      .eq("user_id", userId),
  ]);

  const { acctKeyByName, canonAccountId } = accountKeys(
    (acctRows ?? []) as AccountRow[],
  );

  const ignored = billMatchIgnoredSet(ignoreRows as { item_key: string; occ_date: string }[] | null);

  // ── the ledger ───────────────────────────────────────────────────────────
  const ledger = scope === "personal"
    ? await personalLedger(supabase, from, to, acctKeyByName, canonAccountId)
    : await businessLedger(supabase, userId, from, to, canonAccountId);
  if (ledger.length === 0) return none();

  const candidates: BillCandidate[] = mine.map((p) => {
    const b = billById.get(p.bill_id)!;
    return {
      bill_id: p.bill_id,
      payee_name: b.payee_name,
      source_recurring_key: b.source_recurring_key ?? null,
      amount: Math.abs(Number(p.amount ?? b.amount)) || 0,
      due_date: p.due_date,
      accountKey: acctKeyByName.get(normalizeAccountName(b.pay_from_account)) ?? null,
    };
  });

  const found = matchBillsToLedger(candidates, ledger, today);
  if (found.size === 0) return none();

  // ── tick off the ones we're allowed to ───────────────────────────────────
  const paymentByBillId = new Map(mine.map((p) => [p.bill_id, p]));
  const out = new Map<string, BillMatchInfo>();
  const toMark: Array<{ id: string; date: string; amount: number }> = [];
  // Ticked by hand already, but nothing saved for what it really cost.
  const toPrice: Array<{ id: string; amount: number }> = [];

  for (const [billId, match] of found) {
    const payment = paymentByBillId.get(billId)!;
    const status = payment.payment_status ?? (payment.paid ? "paid" : "unpaid");
    const isIgnored = ignored.has(`${billId}|${payment.due_date}`);
    const alreadyPaid = status === "paid";
    // "Skipped" is a deliberate statement that this month isn't being paid
    // (forbearance) — never overrule it.
    const mayAutoPay = !isIgnored && !alreadyPaid && status !== "skipped";

    if (mayAutoPay) toMark.push({ id: payment.id, date: match.date, amount: match.amount });
    else if (alreadyPaid && !isIgnored && payment.paid_amount == null) {
      toPrice.push({ id: payment.id, amount: match.amount });
    }

    out.set(billId, { ...match, ignored: isIgnored });
  }

  if (toMark.length > 0 || toPrice.length > 0) {
    // paid_at is a timestamptz; anchoring a calendar day at noon UTC is how the
    // rest of Bill Pay stores a user-chosen date, so it round-trips either way.
    await Promise.all([
      ...toMark.map(({ id, date, amount }) =>
        supabase
          .from("bill_payments")
          .update({
            payment_status: "paid",
            paid: true,
            paid_at: `${date}T12:00:00.000Z`,
            paid_amount: amount,
          })
          .eq("id", id)
          .eq("user_id", userId)
          .then(async ({ error }) => {
            if (error && isMissingColumn(error)) {
              await supabase
                .from("bill_payments")
                .update({ paid: true, paid_at: `${date}T12:00:00.000Z` })
                .eq("id", id)
                .eq("user_id", userId);
            }
          }),
      ),
      // Only fills an empty paid_amount, so a figure already saved is kept.
      ...toPrice.map(({ id, amount }) =>
        supabase
          .from("bill_payments")
          .update({ paid_amount: amount })
          .eq("id", id)
          .eq("user_id", userId)
          .is("paid_amount", null),
      ),
    ]);
  }

  return out;
}

type AccountRow = { id: string; name: string | null; custom_name: string | null; is_hidden: boolean | null };

/**
 * One key per account NAME, so "Paid from" compares with where a posting landed.
 *
 * "Paid from" is stored as a name, and a re-linked card leaves its old account
 * behind, hidden, under the same name: there are two "Business Platinum Card®"
 * rows, and postings sit on the live one. Keying by plain id made the result
 * depend on which row Postgres happened to return last, so the exact-amount
 * rule worked or didn't by luck. Here every account that shares a name shares
 * one key, the visible account's id where there is one, and postings on either
 * count as that card.
 */
function accountKeys(rows: AccountRow[]): {
  acctKeyByName: Map<string, string>;
  canonAccountId: (id: string | null | undefined) => string | null;
} {
  // Visible accounts claim their names first.
  const ordered = [...rows].sort((a, b) => Number(!!a.is_hidden) - Number(!!b.is_hidden));
  const acctKeyByName = new Map<string, string>();
  const canon = new Map<string, string>();
  for (const a of ordered) {
    const names = [a.custom_name, a.name].map(normalizeAccountName).filter(Boolean);
    const key = names.map((n) => acctKeyByName.get(n)).find(Boolean) ?? a.id;
    canon.set(a.id, key);
    for (const n of names) if (!acctKeyByName.has(n)) acctKeyByName.set(n, key);
  }
  return {
    acctKeyByName,
    canonAccountId: (id) => (id ? canon.get(id) ?? id : null),
  };
}

/** Personal postings: the `transactions` ledger, excluded rows and split parents out. */
async function personalLedger(
  supabase: SupabaseClient,
  from: string,
  to: string,
  acctKeyByName: Map<string, string>,
  canonAccountId: (id: string | null | undefined) => string | null,
): Promise<LedgerRow[]> {
  const { data } = await fetchAllRows<{
    id: string; date: string; payee: string | null; statement_name: string | null;
    amount: number; account: string | null; plaid_account_id: string | null;
    exclusion: boolean | null; is_split_parent: boolean | null;
  }>((lo, hi) =>
    supabase
      .from("transactions")
      .select("id, date, payee, statement_name, amount, account, plaid_account_id, exclusion, is_split_parent")
      // Business money lives in its own feed; a business-tagged row here must
      // never clear a personal bill. `neq` alone would drop the NULL-usage Mint
      // rows, which are personal history, so the null has to be spelled out.
      .or("usage.is.null,usage.neq.Business")
      .gte("date", from)
      .lte("date", to)
      .lt("amount", 0)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(lo, hi),
  );

  // Excluded rows are out — except split parents, which are only "excluded"
  // so their pieces aren't counted twice. A bill is paid by what left the
  // bank, and that's the parent: the $320 Venmo to Dad, once it's split into
  // $290 interest + $30 toward the loan, still has to tick the $320 bill at
  // $320. The pieces stay in too (a transfer split across two bills); the
  // matcher prefers the exact amount, so the parent wins its own bill.
  return (data ?? []).filter((t) => t.is_split_parent || !t.exclusion).map((t) => ({
    id: String(t.id),
    date: String(t.date),
    name: t.payee,
    // The payee is the cleaned-up name; the bank's wording can carry the word
    // the bill is named by (see feedNameMatches).
    description: t.statement_name,
    amount: Number(t.amount),
    accountKey: canonAccountId(t.plaid_account_id) ?? acctKeyByName.get(normalizeAccountName(t.account)) ?? null,
  }));
}

/** Business postings: the bank feed, which is where business money-out lands first. */
async function businessLedger(
  supabase: SupabaseClient,
  userId: string,
  from: string,
  to: string,
  canonAccountId: (id: string | null | undefined) => string | null,
): Promise<LedgerRow[]> {
  const { data } = await fetchAllRows<{
    id: string; date: string; name: string | null; merchant_name: string | null;
    amount: number; plaid_account_id: string | null;
  }>((lo, hi) =>
    supabase
      .from("business_bank_feed")
      .select("id, date, name, merchant_name, amount, plaid_account_id")
      .eq("user_id", userId)
      .neq("status", "excluded")
      .gte("date", from)
      .lte("date", to)
      .lt("amount", 0)
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(lo, hi),
  );

  return (data ?? []).map((r) => ({
    id: String(r.id),
    date: String(r.date),
    name: r.merchant_name ?? r.name,
    // Plaid's merchant is a cleaned-up name and drops words: "ANTHROPIC* CLAUDE
    // SUSAN FRANCISCO" is merchant "Anthropic", so a bill called "Claude" never
    // matched. Match on the bank's own wording too.
    description: r.name,
    amount: Number(r.amount),
    accountKey: canonAccountId(r.plaid_account_id),
  }));
}

/**
 * Keep the "that posting wasn't this bill" mark in step with a hand-made
 * status change, so the page and the person don't argue with each other.
 *
 * Un-ticking a bill that was paid is the one unambiguous "no" — it records the
 * mark, and nothing auto-ticks that bill again this month. Ticking it clears
 * the mark. Every other move (unpaid → submitted, say) says nothing about the
 * ledger and leaves the mark alone: "submitted" is exactly when you most want
 * the payment recognised the moment it lands.
 *
 * `before` is the row as it stood BEFORE the update.
 */
export async function syncBillMatchIgnore(
  supabase: SupabaseClient,
  userId: string,
  before: { bill_id: string; due_date: string | null; payment_status: string | null; paid: boolean } | null,
  nextStatus: string,
): Promise<void> {
  if (!before?.bill_id || !before.due_date) return;
  const wasPaid = (before.payment_status ?? (before.paid ? "paid" : "unpaid")) === "paid";
  const itemKey = billMatchIgnoreKey(before.bill_id);

  if (nextStatus === "paid") {
    await supabase
      .from("cashflow_instance_overrides")
      .delete()
      .eq("user_id", userId)
      .eq("item_key", itemKey)
      .eq("occ_date", before.due_date);
    return;
  }

  if (!wasPaid) return;
  await supabase
    .from("cashflow_instance_overrides")
    .upsert(
      { user_id: userId, item_key: itemKey, occ_date: before.due_date },
      { onConflict: "user_id,item_key,occ_date" },
    );
}
