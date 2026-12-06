/**
 * "Did this bill actually come out of the bank?"
 *
 * Bill Pay is a hand-kept checklist, but nearly every bill on it is paid from
 * an account that is already on a live feed — so the answer is sitting in the
 * ledger. This finds the posting behind each month's bill, which lets the page
 * show the real date the money moved and tick the row off by itself.
 *
 * Deliberately conservative: a wrongly ticked bill is worse than one left for
 * the user, because a ticked row stops asking to be looked at. A posting only
 * counts when EITHER
 *
 *   • its description names the bill (a distinctive shared word, or the card's
 *     last four digits) and the amount is in the neighbourhood — insurance,
 *     utilities and card minimums drift month to month; or
 *   • the amount is right to the cent AND it posted on the account the bill
 *     says it is paid from. This is the one that catches renamed bills, where
 *     the label ("HOA Dues") shares no word with the bank's ("LENNON COURT").
 *
 * Amount alone is never enough. A $19.99 charge somewhere in the same fortnight
 * says nothing about whether the $19.99 vet plan was the one that posted.
 *
 * A posting can only settle ONE bill: it's consumed on match, the same rule the
 * Cash Flow engines use, so two same-priced bills can't both clear off one
 * charge.
 */

import { addDaysISO, normalizePayee } from "@/lib/cashflow";

/**
 * Words that appear in nearly every bank description and identify no vendor.
 * Matching on these would let any posting "clear" any bill.
 */
export const FEED_STOPWORDS = new Set([
  "zelle", "payment", "payments", "paid", "pymt", "pmt", "for", "the", "and",
  "des", "indn", "web", "ach", "online", "banking", "transfer", "transfers",
  "conf", "confirmation", "bank", "deposit", "withdrawal", "debit", "credit",
  "card", "llc", "inc", "corp", "company", "recurring", "autopay", "auto",
  "bill", "billing", "checking", "savings", "account", "from", "with",
]);

/** Distinctive words in a name — 4+ characters, not boilerplate, not a number. */
export function nameTokens(s: string | null | undefined): string[] {
  if (!s) return [];
  return normalizePayee(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !FEED_STOPWORDS.has(t));
}

/**
 * True when a real posting's description shares a distinctive word with any of
 * the names we know an expected item by (its display label and its raw key).
 *
 * `txName` may be several names for the same posting — the cleaned-up merchant
 * AND the bank's own wording. Pass both where the ledger keeps both: cleaning
 * drops words. "ANTHROPIC* CLAUDE SUSAN FRANCISCO" becomes merchant
 * "Anthropic", and a bill called "Claude" only matches the raw text.
 */
export function feedNameMatches(
  payees: (string | null | undefined)[],
  txName: string | null | undefined | readonly (string | null | undefined)[],
): boolean {
  const names = Array.isArray(txName) ? txName : [txName];
  const tx = new Set(names.flatMap((n) => nameTokens(n)));
  if (tx.size === 0) return false;
  return payees.some((p) => nameTokens(p).some((t) => tx.has(t)));
}

/**
 * A card or loan's last four digits, as a bill names it: "US Bank Card 9380".
 *
 * Years are left out ("Taxes 2026" names no account), and so is anything that
 * is really part of a longer number or an amount ("54376", "2093.45").
 */
function accountNumbers(s: string | null | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  for (const m of s.matchAll(/(?<![\d.,])(\d{4})(?![\d]|[.,]\d)/g)) {
    const n = Number(m[1]);
    if (n >= 1990 && n <= 2039) continue;
    out.push(m[1]!);
  }
  return out;
}

/**
 * True when the bank's raw wording carries the account number a bill is named
 * by. A card payment reads "U.S. BANK DES:WEB PYMT ID:***********9380 …" —
 * every word in it is boilerplate, and the cleaned-up payee keeps only
 * "U.S. BANK", so the card's own number is the one thing that says which card
 * was paid. It has to be read off the raw text: `normalizePayee` drops
 * everything from "DES:" on, number included.
 */
export function accountNumberMatches(
  payees: readonly (string | null | undefined)[],
  txName: readonly (string | null | undefined)[],
): boolean {
  const wanted = new Set(payees.flatMap((p) => accountNumbers(p)));
  if (wanted.size === 0) return false;
  return txName.some((n) => accountNumbers(n).some((d) => wanted.has(d)));
}

/** Compare account names loosely — "BOA Personal 5788" vs "BOA PERSONAL 5788". */
export function normalizeAccountName(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** One posting from whichever ledger the page reads (personal or business). */
export type LedgerRow = {
  /** Stable id — used to stop one posting from settling two bills. */
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** The name to show for it — the cleaned-up merchant/payee where there is one. */
  name: string | null;
  /**
   * The bank's raw description, when the ledger keeps it next to a cleaned
   * name. Matching reads both; only `name` is ever shown.
   */
  description?: string | null;
  /** Signed, ledger convention: negative is money OUT. */
  amount: number;
  /** Canonical account id, or null when the posting can't be placed. */
  accountKey: string | null;
};

/** One month's bill, as the matcher needs to see it. */
export type BillCandidate = {
  bill_id: string;
  payee_name: string;
  /**
   * The bank-side key the bill was imported from ("lc|lennon court"). Renaming
   * a recurring item only changes its label, so this is often the name the feed
   * actually uses — see the payee_key drift note on the Recurring page.
   */
  source_recurring_key: string | null;
  /** What's expected this month, as a positive magnitude. */
  amount: number;
  /** YYYY-MM-DD */
  due_date: string | null;
  /** Canonical id of the account named by "Paid from", when it resolves. */
  accountKey: string | null;
};

export type BillLedgerMatch = {
  tx_id: string;
  /** The day the money actually moved. */
  date: string;
  /** What actually posted, as a positive magnitude. */
  amount: number;
  name: string | null;
  /** Which rule found it — "name" reads stronger to a human than "amount". */
  via: "name" | "amount";
};

/**
 * A match as the Bill Pay rows see it.
 *
 * Whether the bill is ticked off is the row's own business — this only adds
 * whether the user has waved the match away, which is the one thing the row
 * can't work out for itself.
 */
export type BillMatchInfo = BillLedgerMatch & {
  /** True when the user said this posting isn't the bill. */
  ignored: boolean;
};

/** How far before its due date a bill may post and still be this month's. */
export const MATCH_DAYS_EARLY = 7;
/** And how far after. Autopay retries and weekend drift both land inside this. */
export const MATCH_DAYS_LATE = 12;

function daysApart(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  const at = Date.UTC(ay ?? 0, (am ?? 1) - 1, ad ?? 1);
  const bt = Date.UTC(by ?? 0, (bm ?? 1) - 1, bd ?? 1);
  return Math.abs(Math.round((at - bt) / 86_400_000));
}

/**
 * A recurring key carries a scope prefix ("lc|lennon court", "biz|…"); the part
 * after it is the bank payee and the only half worth matching on.
 */
function keyLabel(key: string | null): string | null {
  if (!key) return null;
  const i = key.indexOf("|");
  return i === -1 ? key : key.slice(i + 1);
}

/**
 * Find the posting behind each bill. Returns `bill_id → match` for the bills
 * that have one; bills with no confident match are simply absent.
 *
 * `today` caps the window — a bill can't have been paid in the future, and
 * without the cap a scheduled-but-unposted row could tick a bill off early.
 */
export function matchBillsToLedger(
  bills: BillCandidate[],
  ledger: LedgerRow[],
  today: string,
): Map<string, BillLedgerMatch> {
  const matches = new Map<string, BillLedgerMatch>();
  if (bills.length === 0 || ledger.length === 0) return matches;

  // Money out only, newest first — the shape every loop below wants.
  const outgoing = ledger
    .filter((r) => r.amount < 0 && !!r.date)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (outgoing.length === 0) return matches;

  // Settle the earliest bills first so a posting goes to the bill it sat
  // closest to, rather than to whichever row happened to be listed first.
  const ordered = [...bills].sort(
    (a, b) =>
      (a.due_date ?? "").localeCompare(b.due_date ?? "") ||
      a.bill_id.localeCompare(b.bill_id),
  );

  const used = new Set<string>();

  for (const bill of ordered) {
    if (!bill.due_date || !(bill.amount > 0)) continue;

    const from = addDaysISO(bill.due_date, -MATCH_DAYS_EARLY);
    const to = [addDaysISO(bill.due_date, MATCH_DAYS_LATE), today].sort()[0]!;
    if (from > to) continue;

    // "To the cent" allows for a rounding-level difference only. The wide band
    // is what an insurance premium or a utility bill actually moves by — but
    // never more than half the bill. The $25 floor alone was bigger than any
    // bill under $25, so a $14.99 Prime bill was ticked paid (and rewritten
    // to $32) by an unrelated $32 Amazon order. Bills of $50 and up are unchanged.
    const exactBand = Math.max(bill.amount * 0.005, 0.5);
    const wideBand = Math.min(Math.max(bill.amount * 0.15, 25), bill.amount * 0.5);
    const payees = [bill.payee_name, keyLabel(bill.source_recurring_key)];

    let best:
      | { row: LedgerRow; via: "name" | "amount"; score: number; diff: number; gap: number }
      | null = null;

    for (const row of outgoing) {
      if (used.has(row.id)) continue;
      if (row.date < from || row.date > to) continue;

      const diff = Math.abs(Math.abs(row.amount) - bill.amount);
      if (diff > wideBand) continue;

      const exact = diff <= exactBand;
      const rawNames = [row.name, row.description];
      const named = feedNameMatches(payees, rawNames) || accountNumberMatches(payees, rawNames);
      const sameAccount = !!bill.accountKey && bill.accountKey === row.accountKey;

      const via: "name" | "amount" | null = named ? "name" : exact && sameAccount ? "amount" : null;
      if (!via) continue;

      // Prefer the posting that agrees on the most things, then the closest
      // amount, then the closest date.
      const score = (named ? 2 : 0) + (exact ? 2 : 0) + (sameAccount ? 1 : 0);
      const gap = daysApart(row.date, bill.due_date);
      const better =
        !best ||
        score > best.score ||
        (score === best.score && (diff < best.diff || (diff === best.diff && gap < best.gap)));
      if (better) best = { row, via, score, diff, gap };
    }

    if (!best) continue;
    used.add(best.row.id);
    matches.set(bill.bill_id, {
      tx_id: best.row.id,
      date: best.row.date,
      amount: Math.abs(best.row.amount),
      name: best.row.name,
      via: best.via,
    });
  }

  return matches;
}

/**
 * Storage for "no, that posting wasn't this bill".
 *
 * Kept as a row in `cashflow_instance_overrides` under its own key namespace,
 * the same trick the "already came out" marks use: no DDL, and existing readers
 * key off real item keys so they never see these rows. Un-ticking an
 * auto-matched bill writes one, which is what stops the next page load from
 * quietly ticking it straight back on.
 */
export const BILL_MATCH_IGNORED_PREFIX = "nomatch|";

export function billMatchIgnoreKey(billId: string): string {
  return `${BILL_MATCH_IGNORED_PREFIX}${billId}`;
}

/** Collapse raw override rows into the set of `${billId}|${dueDate}` ignores. */
export function billMatchIgnoredSet(
  rows: { item_key: string; occ_date: string }[] | null | undefined,
): Set<string> {
  const out = new Set<string>();
  for (const r of rows ?? []) {
    if (!r.item_key?.startsWith(BILL_MATCH_IGNORED_PREFIX)) continue;
    out.add(`${r.item_key.slice(BILL_MATCH_IGNORED_PREFIX.length)}|${r.occ_date}`);
  }
  return out;
}
