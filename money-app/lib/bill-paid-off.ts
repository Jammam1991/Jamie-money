/**
 * Bills for a card or loan that's already at $0 — nothing is owed, so they
 * shouldn't show as due (Chris, 2026-12-03: the Barclays card is paid off but
 * the Today tab still said "Was due Dec 1").
 *
 * A bill is tied to a debt account by:
 *  • the last four digits (a standalone 4-digit run in the bill's name, e.g.
 *    "US Bank Card 9380", "…ID:XXXXXXXXXX9983…") against the account's mask;
 *  • otherwise its brand — the first non-generic word ("Barclays Card" ↔
 *    "Barclays View® Mastercard®"), only for bills that look like a debt
 *    payment (affects credit, or says card/loan/payment), so a phone bill
 *    never vanishes because the phone's financing was paid off.
 * It counts as paid off only when every account it ties to is at $0 or
 * closed — "Capital One" ties to two cards, one with a balance, so it stays.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** Words that say nothing about which lender it is. */
const GENERIC = new Set([
  "the", "of", "and", "a", "us", "usa", "na", "n", "inc", "llc", "co", "des", "id", "indn", "web",
  "card", "cards", "credit", "bank", "payment", "pymt", "pmt", "ccpymt", "autopay", "auto", "online",
  "loan", "loans", "loc", "line", "heloc", "mortgage", "account", "personal", "business",
  "mastercard", "visa", "view", "preferred", "platinum",
]);

/** Words that mark a bill as paying down a debt. */
const DEBT_WORDS = new Set(["card", "loan", "loc", "heloc", "mortgage", "payment", "pymt", "pmt", "ccpymt", "autopay"]);

function words(s: string): string[] {
  return s.toLowerCase().replace(/[®™]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
}

function brand(s: string): string | null {
  return words(s).find((w) => !GENERIC.has(w) && !/^\d+$/.test(w) && !/^x+\d*$/.test(w)) ?? null;
}

function masks(s: string): string[] {
  return s.match(/(?<!\d)\d{4}(?!\d)/g) ?? [];
}

export type PaidOffBillInput = { id: string; payee_name: string; source_recurring_key?: string | null; affects_credit?: boolean | null };

/** Ids of the bills whose card/loan is at $0. Never throws — a failed read just hides nothing. */
export async function paidOffBillIds(
  supabase: SupabaseClient,
  userId: string,
  bills: PaidOffBillInput[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (bills.length === 0) return out;
  try {
    const { data: debts, error } = await supabase
      .from("debt_accounts")
      .select("id, name, balance, closed_at, plaid_account_id")
      .eq("user_id", userId);
    if (error || !debts?.length) return out;

    const plaidIds = debts.map((d) => d.plaid_account_id as string | null).filter((x): x is string => !!x && !x.startsWith("manual:"));
    const maskByPlaid = new Map<string, string>();
    if (plaidIds.length) {
      const { data: accts } = await supabase.from("plaid_accounts").select("plaid_account_id, mask").in("plaid_account_id", plaidIds);
      for (const a of accts ?? []) if (a.mask) maskByPlaid.set(a.plaid_account_id as string, String(a.mask));
    }

    const accounts = debts.map((d) => {
      const name = String(d.name ?? "");
      const plaidMask = d.plaid_account_id ? maskByPlaid.get(d.plaid_account_id as string) : undefined;
      return {
        brand: brand(name),
        masks: new Set(plaidMask ? [plaidMask] : masks(name)),
        zero: !!d.closed_at || Math.abs(Number(d.balance) || 0) < 0.005,
      };
    });

    for (const b of bills) {
      const text = `${b.payee_name ?? ""} ${b.source_recurring_key ?? ""}`;
      const billMasks = masks(text);
      let hits = accounts.filter((a) => billMasks.some((m) => a.masks.has(m)));
      if (hits.length === 0) {
        const looksLikeDebt = !!b.affects_credit || words(text).some((w) => DEBT_WORDS.has(w));
        const name = brand(b.payee_name ?? "");
        if (looksLikeDebt && name) hits = accounts.filter((a) => a.brand === name);
      }
      if (hits.length > 0 && hits.every((a) => a.zero)) out.add(b.id);
    }
  } catch {
    // Worst case the bill shows as due, same as before.
  }
  return out;
}
