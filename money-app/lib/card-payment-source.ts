// Proof check for the "which bank paid this card / line of credit?" guess.
//
// A payment credit on a credit card ("CAPITAL ONE MOBILE PYMT", "PAYMENT THANK
// YOU") never says where the money came from. Sync fills that in by GUESSING:
// the CC-side rule in plaid-sync stamps the primary personal checking (BOA
// 5788), and resolveTransfersFromHistory copies wherever this payee went
// before. Neither looks at the bank account it names. So when the business
// (Montier ••••4192) paid Chris's personal Quicksilver, the card row still said
// "Transfer:BOA Personal 5788" — a transfer with no 5788 leg, hiding that the
// business repaid part of what it owes him. That happened 10/17, 10/26 and
// 11/12/2026.
//
// This pass checks every recent sync-labeled card payment credit against the
// money, each time new rows arrive (it sweeps all of them, not just the new
// ones, because the two legs come from different Plaid items that sync at
// different times):
//   1. Labeled to a bank, and that bank has a matching outflow (same amount,
//      ±5 days): the guess is proven — keep it.
//   2. A personal bank has a matching outflow filed to THIS card: label the
//      credit "Transfer:<that bank>". Covers a credit that was left generic, or
//      guessed the wrong bank.
//   3. Exactly one business bank-feed row sent that exact amount in the window:
//      the business paid it. File it to the business↔personal clearing account,
//      `Private Loans:Boxing RX Loans`.
//   4. A bank guess with none of the above, still inside the window: keep the
//      guess. The bank leg usually lands a day or two after the card credit
//      (Citi posts the credit 11/19; BOA shows the debit 11/20), and reverting
//      straight away showed "Credit Card Payment" until then (11/19/2026).
//   5. Window closed and still nothing: put it back to generic "Credit Card
//      Payment" so Chris picks. A blank is recoverable; a wrong account is not.
//
// Lines of credit get the same check. A LOC payment credit ("PAYMENT - THANK
// YOU" on KeyBank LOC 3503) is guessed the same way — history filed the 11/17
// $11,519.36 one "Transfer:KeyBank Checking" when BOA 5788 had paid it. For a
// LOC the generic fallback is plain "Transfer", not "Credit Card Payment".
//
// A card is matched by its label, and a reissued card keeps the old one's name
// (Citi Double Cash 4861 -> 5426, both still linked), so a bank row filed to
// "Citi Double Cash Card" counts for either. Before, a label naming two
// accounts was treated as unknown, and the waiting credit was never filled.
//
// Only rows the sync itself labeled (category_source "plaid") are touched —
// never a category Chris set by hand — and a row Chris already marked reviewed
// is only ever upgraded to a proven bank, never moved off what he saw.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildAccountLabel } from "./account-classify";

export const BUSINESS_PAID_CARD_CATEGORY = "Private Loans:Boxing RX Loans";
const GENERIC_CARD_PAYMENT = "Credit Card Payment";
const GENERIC_TRANSFER = "Transfer";
const GENERIC = new Set([GENERIC_CARD_PAYMENT, GENERIC_TRANSFER]);
const WINDOW_DAYS = 5;
// How far back the sweep looks. Past the window, so a guess whose bank leg
// never came is still seen (and reverted) on a later sync.
const LOOKBACK_DAYS = 21;
// Same tolerance resolveTransferPairs uses for a personal bank↔card pair.
const PAIR_TOLERANCE = 1.0;

type Acct = {
  id: string;
  name?: string | null;
  custom_name?: string | null;
  type?: string | null;
  subtype?: string | null;
  mask?: string | null;
  scope?: string | null;
  is_excluded?: boolean | null;
  plaid_items?: { institution_name?: string | null; scope?: string | null } | null;
};

type Row = {
  id: string;
  date: string;
  amount: number;
  category: string | null;
  category_source: string | null;
  plaid_account_id: string | null;
  reviewed: boolean | null;
};

type Leg = { id: string; plaid_account_id: string | null; category: string | null };

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function scopeOf(a: Acct): "business" | "personal" {
  const s = a.scope ?? a.plaid_items?.scope ?? "personal";
  return s === "business" ? "business" : "personal";
}

function isCard(a: Acct | undefined): boolean {
  return !!a && (a.type === "credit" || a.subtype === "credit card");
}

function isLineOfCredit(a: Acct | undefined): boolean {
  return !!a && a.type === "loan" && /line[\s_]of[\s_]credit/i.test(a.subtype ?? "");
}

function isBank(a: Acct | undefined): boolean {
  return !!a && a.type === "depository";
}

// Both spellings name the same account: "Transfer:BOA Personal 5788" and the
// bare "BOA Personal 5788" (see project notes on transfer category spellings).
function labelOf(category: string): string {
  return category.startsWith("Transfer:") ? category.slice("Transfer:".length) : category;
}

export async function verifyCardPaymentSources(
  supabase: SupabaseClient,
  userId: string,
  sourceHashes: string[],
  now: Date = new Date(),
): Promise<void> {
  // Something new arrived — either leg may be what a waiting credit needed.
  if (!sourceHashes.length) return;

  const { data: acctRows } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, type, subtype, mask, scope, is_excluded, plaid_items(institution_name, scope)")
    .eq("user_id", userId);
  const accts = (acctRows ?? []) as unknown as Acct[];
  const live = accts.filter((a) => !a.is_excluded && scopeOf(a) === "personal");
  // Accounts a bank pays down: credit cards and lines of credit.
  const owed = live.filter((a) => isCard(a) || isLineOfCredit(a));
  const banks = live.filter(isBank);
  if (!owed.length || !banks.length) return;

  const bankById = new Map(banks.map((b) => [b.id, b]));
  // Label → every live personal bank answering to it.
  const banksByLabel = new Map<string, Acct[]>();
  for (const b of banks) {
    const label = buildAccountLabel(b);
    banksByLabel.set(label, [...(banksByLabel.get(label) ?? []), b]);
  }
  const owedById = new Map(owed.map((a) => [a.id, a]));
  const owedLabelById = new Map(owed.map((a) => [a.id, buildAccountLabel(a)]));
  const genericFor = (row: Row) =>
    isLineOfCredit(owedById.get(row.plaid_account_id as string)) ? GENERIC_TRANSFER : GENERIC_CARD_PAYMENT;

  // Dates are stored as local calendar days; UTC "today" is at most a day
  // ahead, which only shortens the hold by a day.
  const today = now.toISOString().slice(0, 10);
  const { data: credits } = await supabase
    .from("transactions")
    .select("id, date, amount, category, category_source, plaid_account_id, reviewed")
    .eq("user_id", userId)
    .eq("category_source", "plaid")
    .in("plaid_account_id", owed.map((a) => a.id))
    .gt("amount", 0)
    .gte("date", addDays(today, -LOOKBACK_DAYS))
    .order("date", { ascending: true });

  // Generic payment credits, and credits whose label names a bank. Refunds,
  // LOC rows a rule filed ("From Share 01" -> Kinecta Savings) and anything
  // already filed elsewhere are not this pass's business.
  const bankLabeled: { row: Row; banks: Acct[] }[] = [];
  const generic: Row[] = [];
  for (const row of (credits ?? []) as Row[]) {
    if (!row.category) continue;
    if (GENERIC.has(row.category)) generic.push(row);
    else {
      const named = banksByLabel.get(labelOf(row.category));
      if (named?.length) bankLabeled.push({ row, banks: named });
    }
  }
  if (!bankLabeled.length && !generic.length) return;

  // A bank outflow pays one card credit. Proven pairs claim theirs first so a
  // later credit of the same amount can't be "proven" by the same debit.
  const claimed = new Set<string>();
  const bankLegs = async (row: Row, bankIds: string[]): Promise<Leg[]> => {
    const { data } = await supabase
      .from("transactions")
      .select("id, plaid_account_id, category")
      .eq("user_id", userId)
      .in("plaid_account_id", bankIds)
      .gte("amount", -row.amount - PAIR_TOLERANCE)
      .lte("amount", -row.amount + PAIR_TOLERANCE)
      .gte("date", addDays(row.date, -WINDOW_DAYS))
      .lte("date", addDays(row.date, WINDOW_DAYS))
      .order("date", { ascending: true });
    return ((data ?? []) as Leg[]).filter((l) => !claimed.has(l.id));
  };
  const setCategory = async (row: Row, category: string) => {
    if (category === row.category) return;
    await supabase
      .from("transactions")
      .update({ category, category_source: "plaid" })
      .eq("id", row.id)
      .eq("user_id", userId)
      // Only if nothing (or no one) changed it since the select above.
      .eq("category", row.category as string)
      .eq("category_source", "plaid");
  };

  // 1. Proven guesses.
  const unproven: Row[] = [];
  for (const { row, banks: named } of bankLabeled) {
    const legs = await bankLegs(row, named.map((b) => b.id));
    if (legs.length) claimed.add(legs[0].id);
    else unproven.push(row);
  }

  for (const row of [...unproven, ...generic].sort((a, b) => a.date.localeCompare(b.date))) {
    const isGuess = !GENERIC.has(row.category as string);

    // 2. A bank debit filed to this card or LOC (any account sharing its label).
    const owedLabel = owedLabelById.get(row.plaid_account_id as string);
    const toThisAcct = owedLabel
      ? (await bankLegs(row, banks.map((b) => b.id))).filter(
          (l) => l.category && labelOf(l.category) === owedLabel,
        )
      : [];
    const payers = new Set(toThisAcct.map((l) => l.plaid_account_id));
    if (payers.size === 1) {
      const bank = bankById.get(toThisAcct[0].plaid_account_id as string);
      if (bank) {
        claimed.add(toThisAcct[0].id);
        await setCategory(row, `Transfer:${buildAccountLabel(bank)}`);
        continue;
      }
    }

    // Everything below moves a row off what it says now; a reviewed row keeps
    // what Chris saw.
    if (row.reviewed) continue;

    // 3. The business paid it. Business feed amounts are signed like the bank:
    // an outflow is negative. Exact cents here — this crosses books, so no fee
    // tolerance.
    const { data: bizLegs } = await supabase
      .from("business_bank_feed")
      .select("id")
      .eq("user_id", userId)
      .gte("amount", -row.amount - 0.005)
      .lte("amount", -row.amount + 0.005)
      .gte("date", addDays(row.date, -WINDOW_DAYS))
      .lte("date", addDays(row.date, WINDOW_DAYS))
      .limit(2);
    if (bizLegs?.length === 1) {
      await setCategory(row, BUSINESS_PAID_CARD_CATEGORY);
      continue;
    }

    // 4./5. An unproven guess waits out the window, then goes back to generic.
    if (isGuess && today > addDays(row.date, WINDOW_DAYS)) {
      await setCategory(row, genericFor(row));
    }
  }
}
