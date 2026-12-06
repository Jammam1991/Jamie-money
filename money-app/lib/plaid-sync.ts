import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountBase, Transaction, RemovedTransaction } from "plaid";
import { plaidClient } from "./plaid/server";
import { applyEnabledRules } from "./apply-rules";
import { applyBusinessRules } from "./apply-business-rules";
import { autoCategorizeNewTransactions } from "./auto-categorize-personal";
import { recordBalanceSnapshots } from "./balance-snapshots";
import { carryPendingEdits, type PendingHandoff } from "./carry-pending-edits";
import { carryPendingFeedRows, type FeedHandoff, type RemovedFeedRow } from "./carry-pending-feed";
import { findResentPostedTwin, removePersonalRows, type RemovedPostedRow } from "./plaid-resent-posted";
import { resolveMerchants } from "./merchant-ai-category";
import { fetchPersonalCandidates, findPersonalMatch, hasConflictingReference, isHandImported, normalizeAccount, normalizePayee, type ExistingTx } from "./dedup";
import { mapPlaidCategory } from "./plaid-category";
import { matchTransferToCard, matchTransferToBankAccount, matchTransferToLoanAccount, normalizeLoanPaymentSign, effectiveScope, type AccountForTransferMatch } from "./transfer-detect";
import { buildAccountLabel } from "./account-classify";

// Last four of the checking account that pays the personal credit cards. Used
// instead of a hardcoded display name, which goes stale on every rename.
const PRIMARY_PERSONAL_CHECKING_MASK = "5788";
import { resolveTransferPairs } from "./resolve-transfer-pairs";
import { resolveTransfersFromHistory } from "./transfer-history";
import { verifyCardPaymentSources } from "./card-payment-source";
import { autoSplitLocPayments } from "./loc-autosplit";
import { autoSplitMortgagePayments } from "./mortgage-autosplit";
import { autoSplitFamilyLoanPayments } from "./family-loan-autosplit";
import { applyRetirementLoanPayments } from "./retirement-loan-paydown";
import { isIssuerBookkeepingLine } from "./issuer-bookkeeping-lines";
import { isCanonicalStripeDescriptor, looksLikeStripePayout } from "./stripe-classify";
import { guardBusinessFeedMerchants, guardPersonalPayees } from "./merchant-guess-guard";

// Pick a display payee that preserves payment-method context. Plaid's
// `merchant_name` strips "Zelle to ..." / "Venmo from ..." prefixes and
// surfaces only the merchant token Plaid extracted from the memo — so a
// Zelle to a friend "for FedEx" ends up displayed as just "FedEx", losing
// the fact that it was a Zelle payment. When the raw `name` starts with a
// payment-method prefix and Plaid did extract a merchant, recompose as
// "Zelle to {merchant}" so the channel survives. Falls back to the
// pre-existing `merchant_name ?? name` otherwise.
function composePayee(tx: Transaction): string {
  const rawName = tx.name ?? "";
  const merchant = tx.merchant_name;
  if (merchant) {
    const m = rawName.match(
      /^(zelle|venmo|cash\s*app|paypal)(?:\s+(?:payment|transfer))?\s+(to|from)\b/i,
    );
    if (m) {
      const methodKey = m[1].toLowerCase().replace(/\s+/g, "");
      const methodLabel =
        methodKey === "cashapp" ? "Cash App" :
        methodKey === "paypal" ? "PayPal" :
        m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
      return `${methodLabel} ${m[2].toLowerCase()} ${merchant}`;
    }
  }
  return merchant ?? rawName;
}

// Plaid's `date` is the POSTED date (the day the charge settled); `authorized_date`,
// when present, is the day the user actually made the purchase — which is what
// bank/Amex statements list. Prefer it so our stored dates line up with the
// statement (Plaid even recommends this for display). Fall back to `date` for
// the rows Plaid never authorized-dates (some pending/transfer/ACH items).
function txDate(tx: Transaction): string {
  return tx.authorized_date ?? tx.date;
}

// Within the prefetched candidates map, find an existing row that IS the
// incoming Plaid row — the same transaction already in the books under another
// source_hash, so inserting would count it twice. Only three things prove that:
//
//   * the existing row is the PENDING version of this charge and this is it
//     posting (Plaid issues the posted version a new transaction_id). When the
//     incoming row names its pending twin (`pendingTxId`), only that row
//     qualifies; otherwise the pending row must have the same sign and a
//     look-alike payee.
//   * the existing row is a hand-imported placeholder (CSV / typed in) on the
//     same account, standing in for a Plaid row that never arrived.
//   * the existing row sits on an account linked by NAME only (a reconnect left
//     a second plaid_accounts row, or a CSV row with no plaid_account_id).
//
// Two POSTED Plaid rows on the same account are never one row seen twice:
// Plaid keeps a posted transaction's id for life, so a second id is a second
// purchase — the daily coffee, a second $825 Zelle the next day, two Delta
// tickets at $836.73 on 08/24/2026. The old "same payee within two days" test
// threw those away. The one exception is an account two Plaid items write to
// (`twinLinked`: a superseded link and its survivor both store the survivor's
// id), where the same charge does arrive twice under two ids; it keeps the old
// test.
//
// Every row this returns is one existing row standing for one incoming row:
// the caller adds it to `claimed`, so one placeholder or pending row can never
// absorb two real charges.
function findSameAccountDuplicate(
  byKey: Map<string, ExistingTx[]>,
  date: string,
  amount: number,
  plaidAccountId: string | null,
  accountName: string | null,
  payee: string | null,
  newSourceHash: string,
  opts: {
    // The incoming row's Plaid pending_transaction_id, when it is a posted row
    // that names the pending row it replaces.
    pendingTxId: string | null;
    // Existing rows an earlier incoming row of this sync already stood for.
    claimed: ReadonlySet<string>;
    // True when two Plaid items write this plaid_account_id (see above).
    twinLinked: boolean;
  },
): ExistingTx | null {
  const abs = Math.abs(amount);
  const normIncoming = normalizeAccount(accountName);
  const normPayee = normalizePayee(payee);
  // Exact date first, then the nearest days: pending→posted shifts mean the
  // same charge can arrive up to two days apart (AMEX Platinum: "Inti
  // Restaurant" pending May 18 → "Inti Peruvian Restaurant" posted May 19).
  // Nearest-first so a placeholder pairs with its own day's charge, not a
  // neighbour's.
  const dt = new Date(`${date}T00:00:00Z`);
  for (const offset of [0, -1, 1, -2, 2]) {
    const d = new Date(dt);
    d.setUTCDate(d.getUTCDate() + offset);
    const key = `${d.toISOString().slice(0, 10)}|${abs}`;
    const candidates = byKey.get(key);
    if (!candidates?.length) continue;
    const found = candidates.find((c) => {
      if (c.source_hash === newSourceHash) return false;
      if (opts.claimed.has(c.id)) return false;
      // Rows queued earlier in THIS batch are Plaid rows, and Plaid never lists
      // one charge twice in a single `added` array — a match is a second charge.
      if (c.inBatch) return false;
      // Opposite signs are a charge and the credit refunding it, never one row
      // seen twice. Plaid enriches "Platinum Uber One Credit" to merchant
      // "Uber", the same as the −$9.99 ride it reimburses, and the candidates
      // map is keyed by ABS amount, so without this the credit dies here. A
      // pending row and its posted twin share a sign.
      if (Math.sign(c.amount) !== Math.sign(amount)) return false;
      // Personal rows store "Pending"/"Cleared" (capitalized).
      const existingPending = String(c.status ?? "").toLowerCase() === "pending";
      // Different bank confirmation numbers prove two separate payments,
      // whatever the payee prefix says. Not applied when absorbing a pending
      // row: a pending descriptor and its posted twin can carry different
      // references.
      if (!existingPending && hasConflictingReference([c.payee], [payee])) return false;
      if (plaidAccountId && c.plaid_account_id === plaidAccountId) {
        if (existingPending) {
          // A posted row that names its pending twin replaces that row and no
          // other: a different pending row of the same amount is a different
          // charge (a pending $20 at Shell is not a posted $20 at Chipotle).
          if (opts.pendingTxId) return c.source_hash === opts.pendingTxId;
          return payeesLookAlike(c.payee, payee);
        }
        // A hand-imported row carrying this account's UUID is a placeholder
        // for a Plaid row that never arrived — someone downloaded a CSV from
        // the bank's website to cover a stretch Plaid could not reach. When
        // Plaid finally delivers that stretch it must merge into the
        // placeholder, not land beside it. A bank's raw CSV descriptor rarely
        // resembles Plaid's merchant name, so no payee test: same account, day,
        // amount and sign is one transaction. `isHandImported` ignores rows
        // whose origin predates the created_via column.
        if (isHandImported(c.created_via)) return true;
        if (opts.twinLinked && offset !== 0) {
          const normExisting = normalizePayee(c.payee);
          return !!(normPayee && normExisting && normExisting === normPayee);
        }
        return false;
      }
      // Same account by NAME — the loosest arm, with no payee test at all: it
      // exists to catch a CSV/manual row whose merchant string doesn't resemble
      // Plaid's, and a reconnect's second plaid_accounts row for the same card.
      // Split pieces and balance adjustments carry the account name but stand
      // for no bank charge of their own, so they must never absorb one.
      if (
        normIncoming &&
        normalizeAccount(c.account) === normIncoming &&
        !String(c.source_hash ?? "").startsWith("split:") &&
        !String(c.source_hash ?? "").startsWith("balance-adjust:")
      ) return true;
      // No cross-account arm: the same day, payee and amount on two different
      // accounts is two rows — the two legs of a card payment, or a dinner
      // split evenly across two cards.
      return false;
    });
    if (found) return found;
  }
  return null;
}

// Payment-rail and filler words that say nothing about WHO was paid — "Zelle
// payment to Haik" and "Zelle payment to Greg" must not look alike.
const PAYEE_FILLER_WORDS = new Set([
  "zelle", "venmo", "paypal", "cashapp", "cash", "square", "toast", "payment",
  "purchase", "debit", "credit", "card", "online", "transfer", "recurring",
  "check", "deposit", "withdrawal", "from", "the",
]);

function firstPayeeWord(p: string | null): string {
  for (const w of (p ?? "").toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length >= 4 && !PAYEE_FILLER_WORDS.has(w) && !/^\d+$/.test(w)) return w;
  }
  return "";
}

// Could a pending payee and a posted one name the same merchant? Plaid often
// renames a charge when it posts: "Thai Dishes" → "Thai Dishes MB" (prefix),
// "Inti Restaurant" → "Inti Peruvian Restaurant" (same first word),
// "SQ *BLUE BOTTLE" → "Blue Bottle Coffee".
function payeesLookAlike(a: string | null, b: string | null): boolean {
  if (merchantsMatchForDedup(a, null, b, null)) return true;
  const wa = firstPayeeWord(a);
  return !!wa && wa === firstPayeeWord(b);
}

// When an incoming Plaid "Venmo" row covers the same bank-side ACH credit as
// a previously CSV-imported "Venmo Cashout" / "Venmo Des Cashout" row, prefer
// the Plaid copy and mark the CSV one excluded. Pre-Plaid CSV imports used the
// raw "VENMO DES:CASHOUT" bank descriptor and never linked a plaid_account_id;
// once Plaid starts syncing the same checking account those rows become stale
// duplicates that double-count income. Specific to Venmo because (a) the
// descriptor is unambiguous and (b) the CSV imports predate Plaid sync.
// Returns the candidate to exclude, or null if there's no stale CSV match.
function findStaleVenmoCashout(
  byKey: Map<string, ExistingTx[]>,
  date: string,
  amount: number,
  incomingAccountName: string | null,
  incomingPayee: string | null,
): ExistingTx | null {
  if (!incomingPayee) return null;
  if (!/^\s*venmo\b/i.test(incomingPayee)) return null;
  const abs = Math.abs(amount);
  const normAcct = normalizeAccount(incomingAccountName);
  if (!normAcct) return null;
  const candidates = byKey.get(`${date}|${abs}`);
  if (!candidates?.length) return null;
  return candidates.find((c) =>
    c.plaid_account_id === null &&
    typeof c.payee === "string" &&
    /cashout/i.test(c.payee) &&
    normalizeAccount(c.account) === normAcct,
  ) ?? null;
}

// Add a row we're about to insert into the dedup candidates map so later
// iterations in the same batch can see it. Without this, a Plaid resync that
// pushes a correction pair in one /transactions/sync call (e.g. −$38 + +$38
// "Intuit Quickbooks" on the same day) lands both rows because each only sees
// the pre-batch DB snapshot.
function registerInBatch(
  byKey: Map<string, ExistingTx[]>,
  row: { id?: string; date: string; amount: number; payee: string | null;
         source_hash: string; plaid_account_id: string | null;
         account: string | null; status: string;
         reviewed?: boolean | null; reviewed_at?: string | null },
): void {
  const abs = Math.abs(row.amount);
  const key = `${row.date}|${abs}`;
  if (!byKey.has(key)) byKey.set(key, []);
  byKey.get(key)!.push({
    id: row.id ?? `pending:${row.source_hash}`,
    amount: row.amount,
    source_hash: row.source_hash,
    payee: row.payee,
    plaid_account_id: row.plaid_account_id,
    account: row.account,
    status: row.status,
    reviewed: row.reviewed ?? null,
    reviewed_at: row.reviewed_at ?? null,
    // Everything registered here is a row this sync is about to insert, so its
    // origin is Plaid by construction — never a hand-imported placeholder.
    created_via: "plaid",
    inBatch: true,
  });
}

// Decide whether an incoming Plaid payee should overwrite an existing one
// on a same-account dedup hit. Only refresh when the new value clearly has
// more signal than the old: longer, or the old one looks like a raw
// machine-style token (ALL CAPS / no spaces) while the new one is a real
// merchant name. Never wipes a populated payee with null.
function shouldRefreshPayee(existing: string | null, incoming: string | null): boolean {
  const inc = (incoming ?? "").trim();
  if (!inc) return false;
  const ex = (existing ?? "").trim();
  if (!ex) return true;
  if (ex === inc) return false;
  const exLooksRaw = !/\s/.test(ex) || ex === ex.toUpperCase();
  const incHasSpace = /\s/.test(inc);
  if (exLooksRaw && incHasSpace) return true;
  return inc.length > ex.length + 3;
}

// Decide whether two feed entries refer to the same merchant for cross-item
// dedup purposes. Exact normalized equality is too strict when the same card
// is linked through two Plaid items: one item enriches the merchant
// ("Amazon" → "amazon") while the other returns no merchant_name and only a
// raw bank descriptor ("AMAZON MARKETPLACE NAMZN.COM/BILL" →
// "amazonmarketplacenamzncombill"). Those never compared equal, so the same
// physical charge slipped past dedup and landed twice with different tx_ids.
//
// Fix: compare BOTH text fields (merchant_name and name) from each side, and
// treat a prefix relationship as a match — "amazon" is a prefix of
// "amazonmarketplace…". The 5-char minimum on the shorter string keeps two
// genuinely different vendors that share the same amount within ±2 days from
// being collapsed (the false-positive this guard originally protected).
function merchantsMatchForDedup(
  aMerchant: string | null | undefined,
  aName: string | null | undefined,
  bMerchant: string | null | undefined,
  bName: string | null | undefined,
): boolean {
  const aKeys = [normalizePayee(aMerchant ?? null), normalizePayee(aName ?? null)].filter(Boolean);
  const bKeys = [normalizePayee(bMerchant ?? null), normalizePayee(bName ?? null)].filter(Boolean);
  // No usable text on at least one side — amount + date (±2d) already matched,
  // and there's nothing left to distinguish, so call it the same charge.
  if (aKeys.length === 0 || bKeys.length === 0) return true;
  for (const a of aKeys) {
    for (const b of bKeys) {
      if (a === b) return true;
      const shorter = a.length <= b.length ? a : b;
      const longer = a.length <= b.length ? b : a;
      if (shorter.length >= 5 && longer.startsWith(shorter)) return true;
    }
  }
  return false;
}

export type PlaidGapScan = {
  // Money Plaid has that is nowhere in the books. Only this bucket is safe to
  // insert.
  missing: Transaction[];
  // The same physical charge IS in the books, stored under a different
  // transaction_id. Overwhelmingly the dual-linked card case: Amex ••••3001 is
  // reachable through both the personal and the business Amex login, Plaid
  // issues a different id per item, and the sync deliberately keeps one copy.
  // Matching on transaction_id alone reports the suppressed copy as "missing" —
  // 81 of the first scan's 97 hits were this, and inserting them would have
  // double-booked the card.
  alreadyPresent: Transaction[];
  // Still pending at the institution. Not lost — the cursor just hasn't
  // delivered them yet, and it will.
  pending: Transaction[];
  // Issuer redistribution lines (see isIssuerBookkeepingLine): the card moving
  // a balance between its own buckets, no money in or out. The sync refuses
  // these on purpose, so "absent" is the correct state.
  bookkeeping: Transaction[];
  // Ids within `missing` that have a same-amount, non-conflicting row 3–7 days
  // away — probably a date-shifted manual entry rather than a real gap. Left in
  // `missing` (it might be real) but flagged, so an apply isn't a blind double-book.
  suspectDateShift: Set<string>;
  // Ids within `missing` whose money a reconciliation already plugged. Inserting
  // one double-counts unless the plug is dealt with first.
  coveredByReconciliation: Set<string>;
};

// Do two Plaid transactions describe the same physical charge? Same test the
// dedup uses — signed amount, ±2 days, matching merchant, no reference clash.
//
// Needed ACROSS items, not just within one: a card reachable through two logins
// (Amex ••••3001) yields two transaction_ids for one charge, so a scan of every
// item lists it twice. Only one copy is ever inserted — the second item's scan
// re-runs after the first item's insert and files it under `alreadyPresent` —
// but the summary would still read double without collapsing them.
export function isSameCharge(a: Transaction, b: Transaction): boolean {
  if (a.amount !== b.amount) return false;
  const ms = Math.abs(new Date(txDate(a)).getTime() - new Date(txDate(b)).getTime());
  if (ms > 2 * 86400000) return false;
  if (hasConflictingReference([a.merchant_name, a.name], [b.merchant_name, b.name])) return false;
  return merchantsMatchForDedup(a.merchant_name, a.name, b.merchant_name, b.name);
}

// Re-read a closed date window with /transactions/get and sort what Plaid has
// against what MoneyApp stored, on both sides of the ledger.
//
// Why this exists: the /transactions/sync cursor only moves forward. Once it
// hands a transaction over, it is never re-sent — so a row a dedup
// false-positive threw away is unrecoverable through the normal path, and a
// cursor reset is the wrong hammer (it re-adds Plaid's whole 24-month history,
// including everything that predates the account in MoneyApp).
export async function scanPlaidGaps(
  supabase: SupabaseClient,
  userId: string,
  item: PlaidItemRow,
  startDate: string,
  endDate: string,
): Promise<PlaidGapScan> {
  const empty: PlaidGapScan = { missing: [], alreadyPresent: [], pending: [], bookkeeping: [], suspectDateShift: new Set(), coveredByReconciliation: new Set() };
  if (!item.access_token) return empty;

  const PAGE = 500;
  const all: Transaction[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const resp = await plaidClient().transactionsGet({
      access_token: item.access_token,
      start_date: startDate,
      end_date: endDate,
      options: { count: PAGE, offset },
    });
    all.push(...resp.data.transactions);
    if (resp.data.transactions.length === 0) break;
    if (all.length >= resp.data.total_transactions) break;
  }
  if (all.length === 0) return empty;

  // Plaid's id lands in business_bank_feed.plaid_transaction_id on the business
  // side and in transactions.source_hash on the personal side.
  const known = new Set<string>();
  const ids = all.map((t) => t.transaction_id);
  const CHUNK = 200;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const [feed, personal, quarantined] = await Promise.all([
      supabase
        .from("business_bank_feed")
        .select("plaid_transaction_id")
        .eq("user_id", userId)
        .in("plaid_transaction_id", slice),
      supabase
        .from("transactions")
        .select("source_hash")
        .eq("user_id", userId)
        .in("source_hash", slice),
      supabase
        .from("quarantined_transactions")
        .select("source_hash")
        .eq("user_id", userId)
        .in("source_hash", slice),
    ]);
    for (const r of feed.data ?? []) known.add(r.plaid_transaction_id as string);
    for (const r of personal.data ?? []) known.add(r.source_hash as string);
    for (const r of quarantined.data ?? []) known.add(r.source_hash as string);
  }

  const out: PlaidGapScan = { missing: [], alreadyPresent: [], pending: [], bookkeeping: [], suspectDateShift: new Set(), coveredByReconciliation: new Set() };
  const unknownById = all.filter((t) => !known.has(t.transaction_id));
  if (unknownById.length === 0) return out;

  // An unrecognised id does NOT mean the money is absent — the same charge can
  // be stored under the OTHER item's id. Re-check by the signature the sync's
  // own dedup uses (signed amount + ±2 days + merchant) across both tables
  // before calling anything lost.
  const windowDates = new Set<string>();
  for (const t of unknownById) {
    const d = new Date(`${txDate(t)}T00:00:00Z`);
    for (let offset = -2; offset <= 2; offset++) {
      const x = new Date(d);
      x.setUTCDate(x.getUTCDate() + offset);
      windowDates.add(x.toISOString().slice(0, 10));
    }
  }
  type Existing = {
    date: string;
    amount: number;
    a: string | null;
    b: string | null;
    // The Plaid id this row was stored under, when it came from Plaid at all.
    id: string | null;
    // A row a reconciliation invented to make an account balance. Its descriptor
    // is borrowed from whatever row it was cloned from, so its reference number
    // proves nothing about which payment it stands for.
    plug: boolean;
  };
  const existing: Existing[] = [];
  const dateList = [...windowDates];
  const DATE_CHUNK = 200;
  const ROW_PAGE = 1000;
  for (let i = 0; i < dateList.length; i += DATE_CHUNK) {
    const chunk = dateList.slice(i, i + DATE_CHUNK);
    for (const [table, cols, ka, kb] of [
      ["business_bank_feed", "date, amount, merchant_name, name, plaid_transaction_id", "merchant_name", "name"],
      ["transactions", "date, amount, payee, statement_name, source_hash", "payee", "statement_name"],
    ] as const) {
      for (let from = 0; ; from += ROW_PAGE) {
        const { data: page } = await supabase
          .from(table)
          .select(cols)
          .eq("user_id", userId)
          .in("date", chunk)
          .order("id")
          .range(from, from + ROW_PAGE - 1);
        if (!page || page.length === 0) break;
        for (const r of page as unknown as Record<string, unknown>[]) {
          const id = (r.source_hash ?? r.plaid_transaction_id) as string | null;
          existing.push({
            date: r.date as string,
            amount: Number(r.amount),
            a: (r[ka] as string | null) ?? null,
            b: (r[kb] as string | null) ?? null,
            id: id ?? null,
            plug: String(id ?? "").startsWith("recon:"),
          });
        }
        if (page.length < ROW_PAGE) break;
      }
    }
  }

  // A stored row whose id is one of THIS item's transactions in this window is
  // already spoken for by that transaction and cannot also vouch for a second
  // one. Without it the scan vindicates a missing charge against the very row
  // its twin occupies: Chris's two $836.73 Delta tickets (08/24/2026) produced
  // one stored row, and the eaten twin was filed `alreadyPresent` — invisible to
  // the sync AND to the tool meant to recover it.
  //
  // Scoped to THIS item deliberately. A card reachable through two logins
  // (Amex ••••3001) gets a different id per item for ONE physical charge, and
  // that row must still vindicate the other item's copy or an apply would
  // double-book it. CSV/Simplifi/manual rows carry no Plaid id and are
  // untouched, so the 8 April Ubers stay correctly "already present".
  const claimedByThisItem = new Set(ids);
  const unclaimed = (r: Existing) => !(r.id && claimedByThisItem.has(r.id));

  for (const t of unknownById) {
    if (isIssuerBookkeepingLine(t.name, t.merchant_name ?? null)) {
      out.bookkeeping.push(t);
      continue;
    }
    const amt = -t.amount;
    const ms = new Date(txDate(t)).getTime();
    // Deliberately NOT merchantsMatchForDedup here. That test is tuned for the
    // sync, where a false match silently destroys a transaction, so it demands
    // a 5-char merchant prefix. Older rows arrived via CSV, Simplifi and manual
    // entry with their own wording — Plaid's "Uber" against a stored "Uber.com"
    // fails the 5-char rule, and 8 April Uber rides already in the books got
    // reported as missing. Here the stakes invert: a false "missing" invites
    // the user to insert a duplicate, while a false "already present" merely
    // leaves a gap unreported. Same amount, within ±2 days, and no conflicting
    // reference is the right bar — the reference check is what still separates
    // the two $825 Hector Zelles and the daily $13 Facebook charges.
    const twin = existing.some(
      (r) =>
        unclaimed(r) &&
        r.amount === amt &&
        Math.abs(new Date(r.date).getTime() - ms) <= 2 * 86400000 &&
        !hasConflictingReference([r.a, r.b], [t.merchant_name, t.name]),
    );
    if (twin) {
      out.alreadyPresent.push(t);
      continue;
    }
    if (t.pending) {
      out.pending.push(t);
      continue;
    }
    // Same amount and no reference clash, but further out than the ±2-day
    // window — most often one date-shifted manual entry (an Amex "Platinum Resy
    // Credit" keyed on 05/21 for a 05/17 charge). Reported as missing, but
    // flagged, because inserting it would double-book.
    if (
      existing.some(
        (r) =>
          unclaimed(r) &&
          r.amount === amt &&
          Math.abs(new Date(r.date).getTime() - ms) <= 7 * 86400000 &&
          !hasConflictingReference([r.a, r.b], [t.merchant_name, t.name]),
      )
    ) {
      out.suspectDateShift.add(t.transaction_id);
    }
    // A reconciliation already invented a same-amount row here. The money IS
    // accounted for — it just carries the wrong identity, because the plug was
    // cloned from a neighbouring row and kept that row's descriptor. Observed on
    // Personal 5788, 04/06/2026: a −$1,050 "Online Banking transfer to CHK 6138"
    // is genuinely absent, but reconciliation c87152d5 had already added a
    // second −$1,050 row wearing the neighbouring Hector Zelle's payee and
    // Conf#. Inserting the real row would take 5788 $1,050 too low. Reported —
    // the identity really is missing — but never as a blind insert.
    if (
      existing.some(
        (r) => r.plug && r.amount === amt && Math.abs(new Date(r.date).getTime() - ms) <= 2 * 86400000,
      )
    ) {
      out.coveredByReconciliation.add(t.transaction_id);
    }
    out.missing.push(t);
  }

  return out;
}

// Asks Plaid to pull fresh data from the institution before we sync.
// Rate-limited to ~once per 30 min per item — errors are swallowed so a
// rate-limit or unsupported-product response never blocks the sync.
export async function refreshPlaidItem(accessToken: string): Promise<void> {
  try {
    await plaidClient().transactionsRefresh({ access_token: accessToken });
  } catch {
    // Rate-limited or institution doesn't support on-demand refresh — not fatal.
  }
}

// Auto-apply `distribution_override` to newly-synced rows based on prior
// matching rows on the same account, within the last 90 days. Two matchers,
// payee first:
//
//   1. Same normalized payee + same sign. Bank strings for a recurring
//      depositor differ only in reference numbers ("COMERICA MGMT CO
//      DES:PAYROLL ID:XXXXX17941899UZ INDN:MASSENZIO,CHRISTOPHE ..."), so
//      normalizing those away identifies the payer regardless of amount.
//      This survives paycheck-split changes ($375 → $300 → $200 all match).
//   2. Same sign + ±5% amount (only for |amount| ≥ $50). Fallback for legs
//      whose payee genuinely varies (e.g. per-day transfer descriptions).
//
// Used so that recurring patterns like "Joint Household Comerica paycheck
// split → attribute to Chris" carry forward to each new biweekly occurrence
// without the user having to re-toggle the override every two weeks.
//
// Conservative: requires an exact account match (no cross-account bleed),
// strict prior-date filter (a new row can't pick up an override from itself),
// and only fires when no override is being overwritten — if Plaid sent the
// row with an override already (it can't, but defense-in-depth), we don't
// touch it.
type SyncedRow = {
  source_hash: string;
  plaid_account_id: string | null;
  date: string;
  amount: number;
  payee: string | null;
  // True when the row was stamped `exclusion: true` ONLY because its account
  // has `default_exclude_transactions` — not because an auto_exclude_rule
  // names the payee. Lets the override pass below undo the account default
  // for a row it positively identifies as one person's own money.
  defaultExcluded?: boolean;
};

// Collapse the parts of a bank payee string that vary per occurrence
// (confirmation numbers, masked IDs like "XXXXX17941899UZ") while keeping
// short digit runs — 4-digit account masks ("CHK 5788" vs "CHK 7459") must
// stay distinct or transfers from different people would cross-match.
function normalizePayeeForOverride(payee: string | null): string | null {
  if (!payee) return null;
  const n = payee
    .toUpperCase()
    .replace(/[X0-9]{5,}/g, "#")
    .replace(/\s+/g, " ")
    .trim();
  // Too-short strings ("PENDING", "CHECK") aren't a payer identity.
  return n.length >= 12 ? n : null;
}
async function applyOverridePatterns(
  supabase: SupabaseClient,
  userId: string,
  newRows: SyncedRow[],
): Promise<void> {
  // No amount floor here: payee matching is safe for small rows (a $14
  // paycheck remainder is still a paycheck). The ≥$50 floor only gates the
  // amount-similarity fallback below.
  const candidates = newRows.filter((r) => r.plaid_account_id);
  if (!candidates.length) return;

  const acctIds = [...new Set(candidates.map((r) => r.plaid_account_id!))];
  // Earliest lookback date across all candidates — single bulk fetch.
  const lookbackDays = 90;
  const earliestLookback = candidates
    .map((r) => {
      const [y, m, d] = r.date.split("-").map(Number);
      const dt = new Date(y!, m! - 1, d!);
      dt.setDate(dt.getDate() - lookbackDays);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    })
    .sort()[0];

  const { data: priors } = await supabase
    .from("transactions")
    .select("plaid_account_id, date, amount, payee, distribution_override, exclusion")
    .eq("user_id", userId)
    .in("plaid_account_id", acctIds)
    .gte("date", earliestLookback)
    .not("distribution_override", "is", null)
    .order("date", { ascending: false });

  if (!priors?.length) return;

  // Bucket by account for fast in-memory lookup.
  const byAcct = new Map<string, typeof priors>();
  for (const p of priors) {
    const k = p.plaid_account_id as string;
    if (!byAcct.has(k)) byAcct.set(k, []);
    byAcct.get(k)!.push(p);
  }

  for (const row of candidates) {
    const sign = row.amount >= 0 ? 1 : -1;
    const amt = Math.abs(row.amount);
    const lo = amt * 0.95;
    const hi = amt * 1.05;
    const normPayee = normalizePayeeForOverride(row.payee);

    const acctPriors = byAcct.get(row.plaid_account_id!) ?? [];

    // Matcher 1: same payer identity (normalized payee), any amount.
    const payeeMatch = normPayee
      ? acctPriors.find((p) => {
          const pSign = (p.amount as number) >= 0 ? 1 : -1;
          if (pSign !== sign) return false;
          if ((p.date as string) >= row.date) return false; // strictly prior
          return normalizePayeeForOverride(p.payee as string | null) === normPayee;
        })
      : undefined;

    // Matcher 2 (fallback): similar amount, only for non-trivial rows.
    const match =
      payeeMatch ??
      (amt >= 50
        ? acctPriors.find((p) => {
            const pSign = (p.amount as number) >= 0 ? 1 : -1;
            if (pSign !== sign) return false;
            const pAmt = Math.abs(p.amount as number);
            if (pAmt < lo || pAmt > hi) return false;
            if ((p.date as string) >= row.date) return false; // strictly prior
            return true;
          })
        : undefined);

    if (!match?.distribution_override) continue;

    // A default-exclude account (Joint Household 6138) stamps `exclusion:
    // true` on EVERY row it feeds, because most of its activity is shared
    // household noise. A row this pass just identified as one person's own
    // money is the exception — Chris's biweekly paycheck slice is his income,
    // not shared noise, and he had been hand-clearing the flag on each new
    // one for months. Carry the matched prior's visibility forward with the
    // tag, but only when that prior is itself visible: an excluded prior
    // means the pattern really is meant to stay excluded.
    const clearExclusion = row.defaultExcluded === true && match.exclusion === false;

    await supabase
      .from("transactions")
      .update({
        distribution_override: match.distribution_override,
        ...(clearExclusion ? { exclusion: false } : {}),
      })
      .eq("user_id", userId)
      .eq("source_hash", row.source_hash);
  }
}

export type PlaidItemRow = {
  id: string;
  user_id?: string;
  access_token: string | null;
  cursor: string | null;
  scope: string | null;
  institution_name?: string | null;
};

/**
 * Mark an item healthy after a successful sync or balance refresh. Clears the
 * error fields and sets status "good" — except over "pending_expiration":
 * that's Plaid saying the bank permission runs out soon, and a sync working
 * today doesn't change it. Overwriting it hourly erased the warning before
 * the connection died. A relink (exchange) or LOGIN_REPAIRED clears it.
 */
export async function markPlaidItemHealthy(
  supabase: SupabaseClient,
  itemId: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await supabase
    .from("plaid_items")
    .update({ ...extra, error_code: null, error_message: null })
    .eq("id", itemId);
  await supabase
    .from("plaid_items")
    .update({ status: "good" })
    .eq("id", itemId)
    .or("status.is.null,status.neq.pending_expiration");
}

export type SyncItemOptions = {
  // Merge anything findMissingPlaidTransactions turns up for this window into
  // the run's `added` batch, so recovered rows go through the same categorize /
  // transfer-match / insert pipeline as a normal sync instead of a second,
  // drifting copy of it.
  // `onlyIds` narrows the backfill to specific Plaid transaction_ids, so a scan
  // whose hits are a mix of safe and needs-a-human can be applied in part.
  backfill?: { start: string; end: string; onlyIds?: string[] };
};

export type SyncItemResult = {
  added: number;
  modified: number;
  removed: number;
  upserted: number;
  deduped: number;
  backfilled?: number;
  error?: string;
  upsertError?: string;
};

// Syncs one Plaid item: pages through /transactions/sync, writes to either
// the personal transactions table or the business_bank_feed inbox depending
// on the item's scope, persists cursor + sync timestamp on success.
export async function syncPlaidItem(
  supabase: SupabaseClient,
  userId: string,
  item: PlaidItemRow,
  opts?: SyncItemOptions,
): Promise<SyncItemResult> {
  if (!item.access_token) {
    return { added: 0, modified: 0, removed: 0, upserted: 0, deduped: 0, error: "no_access_token" };
  }

  try {
    const ACCOUNT_COLS =
      "id, plaid_account_id, name, custom_name, owner, scope, default_exclude_transactions, type, subtype, superseded_by";

    const { data: accounts } = await supabase
      .from("plaid_accounts")
      .select(ACCOUNT_COLS)
      .eq("item_id", item.id);

    const acctByPlaidId = new Map(
      (accounts ?? []).map((a) => [a.plaid_account_id as string, a]),
    );

    // ── Redirect superseded links to the surviving account ──────────────────
    // One physical card can end up linked through two Plaid items (e.g. Amex
    // ••••3001 arrived under BOTH the personal and the business Amex login,
    // registered 110s apart). Both items then sync the same card, and Plaid
    // hands each item a DIFFERENT slice of its transactions — so neither feed
    // is complete and the card can never be reconciled from one link alone.
    // (This is not the duplicate-row case `findSameAccountDuplicate` handles:
    // the slices don't overlap, so nothing looks like a dupe.)
    //
    // `superseded_by` names the survivor. Swapping the survivor into the map
    // here — rather than patching each write site — means everything
    // downstream (effective scope, account name, default_exclude_transactions,
    // and the `plaid_account_id` written onto both personal transactions and
    // business_bank_feed rows) follows the survivor for free.
    //
    // The survivor usually lives under a different plaid_item, so it isn't in
    // the item-scoped fetch above and needs its own lookup.
    // Accounts two Plaid items write to: a superseded link and its survivor
    // both store the survivor's id, so on these — and only these — one
    // plaid_account_id can hold the same charge twice under two transaction
    // ids, and the repeat tests below keep their older, looser rule.
    const twinLinkedAcctIds = new Set<string>();
    const supersededIds = [
      ...new Set(
        (accounts ?? [])
          .map((a) => (a as { superseded_by?: string | null }).superseded_by)
          .filter((v): v is string => !!v),
      ),
    ];
    if (supersededIds.length > 0) {
      const { data: survivors } = await supabase
        .from("plaid_accounts")
        .select(ACCOUNT_COLS)
        .in("id", supersededIds);
      const survivorById = new Map((survivors ?? []).map((s) => [s.id as string, s]));
      for (const [plaidId, acct] of acctByPlaidId) {
        const target = (acct as { superseded_by?: string | null }).superseded_by;
        if (!target) continue;
        const survivor = survivorById.get(target);
        // Skip a self-reference or a dangling pointer — better to keep writing
        // to the stale account than to drop the transaction into quarantine.
        if (!survivor || survivor.id === acct.id) continue;
        // One hop only: a survivor that is itself superseded is a
        // misconfiguration, not a chain to follow.
        acctByPlaidId.set(plaidId, survivor);
        twinLinkedAcctIds.add(survivor.id as string);
      }
    }
    // A survivor in THIS item is written by its superseded twin's item too.
    {
      const ownIds = (accounts ?? []).map((a) => a.id as string);
      if (ownIds.length > 0) {
        const { data: supersededBy, error: twinErr } = await supabase
          .from("plaid_accounts")
          .select("superseded_by")
          .in("superseded_by", ownIds);
        if (twinErr) {
          // Unknown: treat every account as twin-linked, which keeps the
          // pre-12/2026 repeat test rather than risk double-booking 3001.
          console.error("[plaid-sync] twin-link lookup failed", twinErr.message);
          for (const id of ownIds) twinLinkedAcctIds.add(id);
        }
        for (const r of supersededBy ?? []) {
          if (r.superseded_by) twinLinkedAcctIds.add(r.superseded_by as string);
        }
      }
    }

    // ── Reconcile stranded quarantine rows ──────────────────────────────────
    // A transaction is quarantined when it arrives before its Plaid account is
    // registered in plaid_accounts (e.g. a new card on an existing item). Once
    // the account later exists, the original transaction never comes back
    // through transactionsSync (its cursor was already consumed), so without
    // this it would nag in the "Unrecognized account transactions" badge
    // forever. Auto-file any unresolved quarantine row whose account now
    // exists, mirroring the manual Assign flow in /api/quarantine/[id]/assign.
    try {
      const { data: stranded } = await supabase
        .from("quarantined_transactions")
        .select("*")
        .eq("plaid_item_id", item.id)
        .is("resolved_at", null);
      for (const q of stranded ?? []) {
        const acct = acctByPlaidId.get(q.plaid_account_id_raw as string);
        if (!acct) continue; // still unrecognized — leave it for the user
        const scope: "personal" | "business" =
          (acct.scope ?? item.scope ?? "personal") === "business" ? "business" : "personal";
        // Store the Plaid name (not custom_name) so the row's account key
        // matches the main sync path (line ~576) and the reconcile/balance
        // lookups, which all key on plaid_accounts.name. Use the friendly
        // label only for the Lennon Court name heuristic.
        const acctName = acct.name as string;
        const acctLabel = (acct.custom_name as string | null) ?? acctName;
        let saveErr: { code?: string; message: string } | null = null;
        if (scope === "personal") {
          const isLc = acct.owner === "lennon" || /lennon court/i.test(acctLabel);
          ({ error: saveErr } = await supabase.from("transactions").insert({
            user_id: userId,
            date: q.date,
            account: acctName,
            payee: q.payee,
            amount: q.amount,
            status: q.status,
            category: q.category ?? "Uncategorized",
            source_hash: q.source_hash,
            plaid_account_id: acct.id,
            usage: isLc ? "Lennon Court" : "Personal",
            created_via: "plaid",
            category_source: q.category ? "plaid" : null,
            ...(acct.default_exclude_transactions ? { exclusion: true } : {}),
          }));
        } else {
          // No `exclusion` here: business_bank_feed has no such column, and
          // sending it makes the insert fail (see the note on the main
          // business upsert below).
          ({ error: saveErr } = await supabase.from("business_bank_feed").insert({
            user_id: userId,
            plaid_account_id: acct.id,
            plaid_transaction_id: q.source_hash,
            date: q.date,
            name: q.payee,
            merchant_name: q.payee,
            amount: q.amount,
            pending: q.status === "Pending",
            plaid_category: q.category ?? "Uncategorized",
          }));
        }
        // Only file it away once it's really saved (or was already there —
        // 23505 is "duplicate"). Marking a failed save "auto-assigned" meant
        // it was never retried and the transaction was simply gone.
        if (saveErr && saveErr.code !== "23505") {
          console.error("[plaid-sync] held transaction not saved; will retry next sync", saveErr.message);
          continue;
        }
        await supabase
          .from("quarantined_transactions")
          .update({ resolved_at: new Date().toISOString(), resolution: "auto-assigned" })
          .eq("id", q.id);
      }
    } catch (e) {
      console.error("[plaid-sync] quarantine reconcile failed", e);
    }

    // Fetch auto-exclude payee rules for this user. Only personal applies at
    // sync time — business_bank_feed has no `exclusion` column, so business
    // auto-exclude is handled later in the categorize pipeline, not here.
    const { data: autoExcludeRows } = await supabase
      .from("auto_exclude_rules")
      .select("payee_key, scope")
      .eq("user_id", userId);
    const autoExcludePersonal = new Set(
      (autoExcludeRows ?? []).filter((r) => r.scope === "personal").map((r) => r.payee_key as string),
    );

    // Pull every account across the user's items (with institution name +
    // mask + type) so we can route CC-payment transfers to the destination
    // card. A "AMEX EPAYMENT" landing on PenFed Checking belongs to the
    // user's American Express card, which lives under a different
    // plaid_item — so we can't restrict this to item-scoped accounts.
    const { data: allUserAccounts } = await supabase
      .from("plaid_accounts")
      .select("id, name, custom_name, type, subtype, mask, scope, is_excluded, plaid_items(institution_name, scope)")
      .eq("user_id", userId);
    const transferMatchAccounts: AccountForTransferMatch[] = (allUserAccounts ?? []) as AccountForTransferMatch[];

    // The primary personal checking account, resolved by MASK rather than by
    // name. Its display name has changed at least twice ("Personal - 5788" →
    // "Personal 5788"); the last four digits have not. Hardcoding the name meant
    // every CC-side payment kept getting stamped with a stale label long after
    // the rename, which is what split one account into two picker categories.
    const primaryCheckingLabel = (() => {
      const matches = transferMatchAccounts.filter(
        (a) =>
          a.mask === PRIMARY_PERSONAL_CHECKING_MASK &&
          effectiveScope(a) === "personal" &&
          a.is_excluded !== true,
      );
      // Ambiguous (or missing) → don't guess. The row keeps its generic
      // "Credit Card Payment"/"Transfer" category, which is recoverable by
      // hand; a wrong account label is not.
      return matches.length === 1 ? buildAccountLabel(matches[0]) : null;
    })();

    // Determine effective scope per account — account-level scope overrides item scope.
    // This allows a single Plaid item (e.g. Amex with both personal + business cards)
    // to route transactions to the correct table per card.
    // Returns null for accounts not found in plaid_accounts — those transactions
    // are skipped entirely rather than defaulting to personal, which would cause
    // business-card transactions to bleed in with "Unknown" account names.
    const accountScopeOf = (plaidAccountId: string): "personal" | "business" | null => {
      const acct = acctByPlaidId.get(plaidAccountId);
      if (!acct) return null;
      const s = acct.scope ?? item.scope ?? "personal";
      return s === "business" ? "business" : "personal";
    };

    let cursor: string | undefined = item.cursor ?? undefined;
    let added: Transaction[] = [];
    let modified: Transaction[] = [];
    const removed: RemovedTransaction[] = [];
    let hasMore = true;
    let syncAccounts: AccountBase[] = [];

    while (hasMore) {
      const resp = await plaidClient().transactionsSync({
        access_token: item.access_token,
        cursor,
      });
      added.push(...resp.data.added);
      modified.push(...resp.data.modified);
      removed.push(...resp.data.removed);
      cursor = resp.data.next_cursor;
      hasMore = resp.data.has_more;
      // Every page returns current balances; keep overwriting so the last
      // page (hasMore=false) is what we write — it reflects the final state.
      syncAccounts = resp.data.accounts;
    }

    // Write balances from the sync response — free, no extra Plaid API call.
    // This keeps plaid_accounts.current_balance fresh on every sync/webhook
    // without waiting for the weekly /accounts/balance/get cron.
    if (syncAccounts.length > 0) {
      const now = new Date().toISOString();
      const { error: balErr } = await supabase.from("plaid_accounts").upsert(
        syncAccounts.map((a) => ({
          user_id: userId,
          item_id: item.id,
          plaid_account_id: a.account_id,
          name: a.name,
          official_name: a.official_name ?? null,
          mask: a.mask ?? null,
          type: a.type,
          subtype: a.subtype ?? null,
          current_balance: a.balances.current ?? null,
          available_balance: a.balances.available ?? null,
          credit_limit: a.balances.limit ?? null,
          iso_currency_code: a.balances.iso_currency_code ?? "USD",
          last_updated: now,
        })),
        { onConflict: "plaid_account_id" },
      );
      // Don't let a balance write fail silently: last_synced_at still bumps on a
      // successful transaction upsert below, so without this log a broken balance
      // write would look "synced" every day while balances froze (the original bug).
      if (balErr) {
        console.error(`[plaid-sync] balance upsert failed for item ${item.id}:`, balErr.message);
      }
      // Balance history, tagged with how many transactions this same sync
      // delivered per account. Cash Flow uses it to spot payments the bank has
      // already taken out but the transaction list hasn't shown yet (see
      // lib/cashflow-bank-cleared.ts). Best effort: never fail a sync over it.
      const delivered = new Map<string, number>();
      for (const t of [...added, ...modified]) {
        delivered.set(t.account_id, (delivered.get(t.account_id) ?? 0) + 1);
      }
      await recordBalanceSnapshots(
        supabase,
        userId,
        syncAccounts.map((a) => ({
          plaidAccountId: a.account_id,
          current: a.balances.current ?? null,
          available: a.balances.available ?? null,
          feedRows: delivered.get(a.account_id) ?? 0,
        })),
        "feed",
      );
    }

    // ── Backfill ────────────────────────────────────────────────────────────
    // Fold transactions Plaid has for the window but the DB never stored into
    // this run's `added` batch, ahead of the scope split, so they take exactly
    // the same path as freshly-synced rows. Filtered against what the cursor
    // just delivered so a transaction can't be processed twice in one run.
    let backfilledCount = 0;
    if (opts?.backfill) {
      const seenThisRun = new Set([...added, ...modified].map((t) => t.transaction_id));
      const scan = await scanPlaidGaps(
        supabase,
        userId,
        item,
        opts.backfill.start,
        opts.backfill.end,
      );
      // `missing` only — never `alreadyPresent`, which is the same charge under
      // a second transaction_id and would double-book a dual-linked card.
      const wanted = opts.backfill.onlyIds ? new Set(opts.backfill.onlyIds) : null;
      const missing = scan.missing.filter(
        (t) => !seenThisRun.has(t.transaction_id) && (!wanted || wanted.has(t.transaction_id)),
      );
      if (missing.length > 0) {
        backfilledCount = missing.length;
        console.warn(
          `[plaid-sync] item ${item.id}: backfilled ${missing.length} missing transaction(s) ` +
            `for ${opts.backfill.start}..${opts.backfill.end}`,
        );
        added.push(...missing);
      }
    }

    let upsertedCount = 0;
    let dedupedCount = 0;
    let upsertError: string | undefined;

    // Drop issuer bookkeeping lines before anything is written. These are the
    // card moving a balance between its own internal buckets — no money in or
    // out — and both legs arrive as ordinary Plaid transactions (Amex 3001,
    // 07/21/2026: "DR ADJ REDIST PURCH PRIN" −$876.03 paired with "ADJ REDIST
    // CASH ADV BAL" +$876.03). The statement importer has refused these since
    // #2473; the Plaid path never did, so they kept arriving through the feed.
    //
    // `removed` is deliberately NOT filtered: if Plaid retracts one of these,
    // the delete should still run for rows booked before this guard existed.
    const isBookkeeping = (tx: Transaction) =>
      isIssuerBookkeepingLine(tx.name, tx.merchant_name);
    const skippedBookkeeping = [...added, ...modified].filter(isBookkeeping).length;
    if (skippedBookkeeping > 0) {
      console.warn(
        `[plaid-sync] item ${item.id}: skipped ${skippedBookkeeping} issuer bookkeeping line(s)`,
      );
    }
    added = added.filter((tx) => !isBookkeeping(tx));
    modified = modified.filter((tx) => !isBookkeeping(tx));

    // Fix a loan payment the feed sent with the sign flipped (KeyBank LOC,
    // 11/16/2026) BEFORE anything reads the amount — insert, modify, dedup and
    // the business feed all negate tx.amount, so correcting it once here keeps
    // every path consistent.
    for (const tx of [...added, ...modified]) {
      const fixed = normalizeLoanPaymentSign(tx.amount, tx.name, acctByPlaidId.get(tx.account_id));
      if (fixed !== tx.amount) tx.amount = fixed;
    }

    // Split transactions by per-account effective scope.
    // Transactions with no matching plaid_accounts row (scope = null) are dropped.
    const personalAdded = added.filter((tx) => accountScopeOf(tx.account_id) === "personal");
    const businessAdded = added.filter((tx) => accountScopeOf(tx.account_id) === "business");
    const personalModified = modified.filter((tx) => accountScopeOf(tx.account_id) === "personal");
    const businessModified = modified.filter((tx) => accountScopeOf(tx.account_id) === "business");
    const personalRemoved = removed.filter((tx) => accountScopeOf(tx.account_id) === "personal");
    const businessRemoved = removed.filter((tx) => accountScopeOf(tx.account_id) === "business");
    const unknownTxs = [...added, ...modified].filter((tx) => accountScopeOf(tx.account_id) === null);
    if (unknownTxs.length > 0) {
      const quarantineRows = unknownTxs.map((tx) => ({
        user_id: userId,
        plaid_item_id: item.id,
        plaid_account_id_raw: tx.account_id,
        source_hash: tx.transaction_id,
        date: txDate(tx),
        payee: composePayee(tx),
        amount: -tx.amount,
        status: tx.pending ? "Pending" : "Cleared",
        category: mapPlaidCategory(
          tx.personal_finance_category?.primary,
          tx.personal_finance_category?.detailed,
          composePayee(tx),
        ),
      }));
      await supabase
        .from("quarantined_transactions")
        .upsert(quarantineRows, { onConflict: "source_hash", ignoreDuplicates: true });
    }

    // ── Personal transactions ───────────────────────────────────────────────
    if (personalAdded.length || personalModified.length || personalRemoved.length) {
      // Per-account LC detection: owner='lennon', a name like "Lennon Court …",
      // or the legacy institution_name='Lennon Court' all count.
      const isLcAccount = (acct: { name?: string | null; custom_name?: string | null; owner?: string | null } | undefined) => {
        if (!acct) return item.institution_name === "Lennon Court";
        if (acct.owner === "lennon") return true;
        const label = (acct.custom_name ?? acct.name ?? "").toString();
        if (/lennon court/i.test(label)) return true;
        return item.institution_name === "Lennon Court";
      };
      const buildRow = (tx: Transaction) => {
        const acct = acctByPlaidId.get(tx.account_id);
        const payee = composePayee(tx);
        const payeeKey = normalizePayee(payee);
        const acctDefaultExclude = (acct as { default_exclude_transactions?: boolean } | undefined)?.default_exclude_transactions ?? false;
        const autoExcluded = autoExcludePersonal.has(payeeKey);
        let category = mapPlaidCategory(
          tx.personal_finance_category?.primary,
          tx.personal_finance_category?.detailed,
          payee,
        );
        // CC-payment routing: when Plaid tags the row as a generic Transfer
        // or "Credit Card Payment" and the payee unambiguously identifies
        // one of the user's credit cards, write the destination card's
        // display label into category so the personal transactions UI
        // renders the "Transfer ⇄ <Card>" badge automatically.
        // "Credit Card Payment" (from LOAN_PAYMENTS_CREDIT_CARD_PAYMENT)
        // tells us it IS a CC payment but not which card — matchTransferToCard
        // resolves the specific destination from the payee string.
        //
        // Match against the raw statement text as well as `payee`: when Plaid
        // supplies a merchant_name, composePayee collapses the row down to it
        // ("Citi") and throws away the descriptor that actually proves this is
        // a payment ("… DES:PAYMENT ID:…"). The matcher needs both.
        const transferMatchText = [payee, tx.name].filter(Boolean).join(" ");
        if (category === "Transfer" || category === "Credit Card Payment") {
          // Pass the row's own account so the matcher can enforce that a card
          // is only ever paid BY a bank — never routed to another card or to
          // itself (the "Cap One 0147 paying itself" bug).
          const target = matchTransferToCard(transferMatchText, transferMatchAccounts, acct);
          if (target) category = target;
        }
        // Bank-to-bank transfer: "Online Banking transfer to CHK 6138" routes to
        // the depository account ending 6138. Only depository accounts are ever
        // matched, so a CHK/SAV transfer can never land on a card or loan.
        if (category === "Transfer") {
          const bankTarget = matchTransferToBankAccount(transferMatchText, transferMatchAccounts, acct);
          if (bankTarget) category = bankTarget;
        }
        // Bank-to-loan transfer: "Internet Transfer To OLI 096329003183503"
        // routes to the loan account ending 3503 (KeyBank LOC). Plaid tags these
        // either Transfer or LOAN_PAYMENTS ("Debt & Interest").
        if (category === "Transfer" || category === "Debt & Interest") {
          const loanTarget = matchTransferToLoanAccount(transferMatchText, transferMatchAccounts, acct);
          if (loanTarget) category = loanTarget;
        }
        // Loan-side payment leg: "PAYMENT - THANK YOU" landing ON the loan
        // account is money arriving from a bank, not spending. Plaid tags it
        // LOAN_PAYMENTS ("Debt & Interest"), which counts as an expense and
        // which resolveTransferPairs won't touch. Make it a generic Transfer so
        // the pair resolver can name the paying bank (the whole payment has
        // always been booked as a transfer on the KeyBank LOC).
        //
        // On a line of credit the wording doesn't matter: money landing on a
        // LOC is always a paydown. Kinecta words its payments "KINECTA FCU
        // TYPE: TRANSFER ID: 8073 …", so the 11/23/2026 $15,448.76 payoff from
        // BOA 5788 stayed "Debt & Interest" and showed as $15,449 received.
        // Other loans keep the wording check: SoFi and mortgages have their own
        // split logic for the loan-side row.
        if (
          category === "Debt & Interest" &&
          acct?.type === "loan" &&
          -tx.amount > 0 &&
          (/\bpayment\b[\s\W]*thank\s+you\b/i.test(payee) ||
            /line[\s_]of[\s_]credit/i.test(acct?.subtype ?? ""))
        ) {
          category = "Transfer";
        }
        // CC-side payment: a positive credit on a credit-card account with a
        // generic payment payee (no issuer keyword) gets routed back to the
        // primary personal checking account. "PAYMENT THANK YOU", "ACH PAYMENT",
        // "MOBILE PAYMENT", "PAYMENT RECEIVED" (Barclays' wording) and
        // "AUTOPAY" never contain an issuer keyword so
        // matchTransferToCard returns null and category stays "Credit Card Payment".
        // Only fires when matchTransferToCard didn't already resolve a destination.
        if (
          (category === "Credit Card Payment" || category === "Transfer") &&
          -tx.amount > 0 &&
          (acct?.type === "credit" || acct?.subtype === "credit card") &&
          primaryCheckingLabel &&
          /\bpayment\b[\s\W]+thank\s+you\b|\bpayment\s+received\b|\bach\s+payment\b|\bmobile\s+payment\b|\bautopay\b/i.test(payee)
        ) {
          category = `Transfer:${primaryCheckingLabel}`;
        }
        return {
          user_id: userId,
          date: txDate(tx),
          account: acct?.name ?? "Unknown",
          payee,
          // Preserve Plaid's raw transaction name so the detail modal can show
          // full context (e.g. "Zelle Transfer Conf# … To John Smith For FedEx")
          // even after we collapse `payee` to a cleaner display form.
          statement_name: tx.name ?? null,
          amount: -tx.amount,
          status: tx.pending ? "Pending" : "Cleared",
          category,
          source_hash: tx.transaction_id,
          plaid_account_id: acct?.id ?? null,
          usage: isLcAccount(acct) ? "Lennon Court" : (acct?.scope === "business" ? "Business" : "Personal"),
          created_via: "plaid",
          // Provenance of the category: the bank feed auto-mapped it. Rules /
          // transfer-pairing / LOC-split that run right after insert re-stamp
          // this to their own source when they change the category.
          category_source: category ? "plaid" : null,
          // Always emit an explicit boolean. The transactions.exclusion column
          // is NOT NULL with a server default of false, but PostgREST bulk
          // upserts normalize the row shape — if even one row in the batch
          // sets `exclusion: true`, every other row sends `exclusion: null`
          // (which the constraint rejects). A cursor reset surfaced this by
          // returning 188 rows where the partial-shape made the whole batch
          // fail until we set the field explicitly on every row.
          exclusion: acctDefaultExclude || autoExcluded,
          // New rows are unreviewed by default. Emitted explicitly (like
          // `exclusion` above) so the pending→posted handoff can override it
          // and PostgREST's bulk-upsert row-shape stays consistent.
          reviewed: false as boolean,
          reviewed_at: null as string | null,
        };
      };

      // ── Added transactions ────────────────────────────────────────────────
      // Dedup against existing CSV/manual rows: if a same-date+amount+payee row
      // already exists, link the Plaid account to it instead of inserting a
      // duplicate. ignoreDuplicates: true so a cursor-reset that re-sends all
      // transactions never overwrites user-edited fields (category, notes, etc.).
      const addedRows = personalAdded.map(buildRow);
      // Plaid's merchant guess can be wrong ("GymArtistry" on a GYMLAUNCH.COM
      // charge). Where it doesn't fit the descriptor, fall back to the payee
      // past rows with that descriptor carry — before dedup, which matches on
      // payee.
      await guardPersonalPayees(supabase, userId, addedRows);
      const candidatesByKey = await fetchPersonalCandidates(supabase, userId, addedRows);
      const linksByPlaidAcct = new Map<string, string[]>();
      const toInsert: typeof addedRows = [];
      // Existing Plaid rows whose payee should be refreshed because the new
      // Plaid push has a more complete merchant_name than what we stored.
      const payeeUpdates: { id: string; payee: string }[] = [];
      // Existing rows still marked Pending that got deduped against an incoming
      // non-pending insert — mark them excluded so the cleared/posted row
      // remains the live one. (Plaid sometimes assigns a brand-new
      // transaction_id when pending posts, so the unique source_hash constraint
      // alone doesn't catch this — the original pending row would otherwise
      // linger and double-count in totals.)
      const pendingToExclude: string[] = [];
      // Which posted row replaced which pending one — carryPendingEdits moves
      // the user's edits and any Send to Business link across before Plaid's
      // "removed" notice hard-deletes the pending row.
      const pendingHandoffs: PendingHandoff[] = [];
      // Stale CSV "Venmo Cashout" rows superseded by the incoming Plaid Venmo
      // row on the same bank account / date / amount.
      const staleVenmoToExclude: string[] = [];
      // Existing rows an incoming row has already stood for in this sync. One
      // hand-typed or pending row is ONE transaction: without this, two real
      // $9.99 Uber charges on a day both folded into a single typed-in $9.99.
      const claimedExisting = new Set<string>();

      // Plaid names the pending row a posted transaction replaces. Pair on that
      // first: it survives an amount change (a tip added when a restaurant
      // charge posts), which the date + amount lookup below can't see, so the
      // user's category, notes and Send to Business on the pending row carry
      // over instead of dying with it when Plaid removes it.
      const pendingTxIdByHash = new Map<string, string>();
      for (const tx of personalAdded) {
        if (!tx.pending && tx.pending_transaction_id) {
          pendingTxIdByHash.set(tx.transaction_id, tx.pending_transaction_id);
        }
      }
      const pendingTwinByHash = new Map<string, ExistingTx>();
      {
        const twinHashes = [...new Set(pendingTxIdByHash.values())];
        for (let i = 0; i < twinHashes.length; i += 200) {
          const { data: twins, error: twinErr } = await supabase
            .from("transactions")
            .select("id, amount, source_hash, payee, plaid_account_id, account, status, reviewed, reviewed_at, created_via")
            .eq("user_id", userId)
            .in("source_hash", twinHashes.slice(i, i + 200));
          if (twinErr) {
            // Not fatal: the date + amount pairing below still catches a
            // pending row whose amount didn't change.
            console.error("[plaid-sync] pending twin lookup failed", twinErr.message);
            break;
          }
          for (const t of twins ?? []) {
            pendingTwinByHash.set(t.source_hash as string, {
              id: t.id as string,
              amount: Number(t.amount),
              source_hash: t.source_hash as string,
              payee: (t.payee as string | null) ?? null,
              plaid_account_id: (t.plaid_account_id as string | null) ?? null,
              account: (t.account as string | null) ?? null,
              status: (t.status as string | null) ?? null,
              reviewed: (t.reviewed as boolean | null) ?? null,
              reviewed_at: (t.reviewed_at as string | null) ?? null,
              created_via: (t.created_via as string | null) ?? null,
            });
          }
        }
      }

      // Posted rows Plaid is removing in this same sync. One that comes back
      // under a new id (a bank reprocessing a charge) keeps its row and takes
      // the new id instead of being deleted and re-added bare — see
      // plaid-resent-posted.ts. The rest are on their way out, so they must not
      // stand for any incoming row either: they leave the candidates map.
      const removedPosted: RemovedPostedRow[] = [];
      {
        const removedHashes = addedRows.length ? personalRemoved.map((r) => r.transaction_id) : [];
        for (let i = 0; i < removedHashes.length; i += 200) {
          const { data: gone, error: goneErr } = await supabase
            .from("transactions")
            .select("id, source_hash, date, amount, payee, plaid_account_id, account, status")
            .eq("user_id", userId)
            .in("source_hash", removedHashes.slice(i, i + 200));
          if (goneErr) {
            // Not fatal: a re-sent charge is then deleted and re-added as before.
            console.error("[plaid-sync] removed-row lookup failed", goneErr.message);
            removedPosted.length = 0;
            break;
          }
          for (const g of gone ?? []) {
            if (String(g.status ?? "").toLowerCase() === "pending") continue;
            removedPosted.push({
              id: g.id as string,
              source_hash: g.source_hash as string,
              date: String(g.date),
              amount: Number(g.amount),
              payee: (g.payee as string | null) ?? null,
              plaid_account_id: (g.plaid_account_id as string | null) ?? null,
              account: (g.account as string | null) ?? null,
            });
          }
        }
        if (removedPosted.length) {
          const goneIds = new Set(removedPosted.map((g) => g.id));
          for (const [key, arr] of candidatesByKey) {
            if (arr.some((c) => goneIds.has(c.id))) candidatesByKey.set(key, arr.filter((c) => !goneIds.has(c.id)));
          }
        }
      }
      // Removed posted row → the incoming row that re-sends it.
      const resentRekeys: { id: string; oldHash: string; row: (typeof addedRows)[number] }[] = [];
      const isSameResentCharge = (old: RemovedPostedRow, row: (typeof addedRows)[number]) => {
        const sameAccount =
          (!!row.plaid_account_id && old.plaid_account_id === row.plaid_account_id) ||
          (!!normalizeAccount(row.account) && normalizeAccount(old.account) === normalizeAccount(row.account));
        if (!sameAccount) return false;
        if (hasConflictingReference([old.payee], [row.payee])) return false;
        return payeesLookAlike(old.payee, row.payee);
      };

      for (const row of addedRows) {
        // Already in the books under this very transaction_id (a cursor reset or
        // a replay re-sends old rows). The upsert ignores it; it must not stand
        // for, exclude or rename any OTHER row on the way.
        const sameKey = candidatesByKey.get(`${row.date}|${Math.abs(row.amount)}`) ?? [];
        if (sameKey.some((c) => !c.inBatch && c.source_hash === row.source_hash)) {
          toInsert.push(row);
          continue;
        }

        // First check for a stale CSV Venmo Cashout duplicate. If found, drop
        // it from the candidate map so the subsequent dedup checks don't
        // re-match it and skip the Plaid insert — we want the Plaid row to
        // land and the CSV row to be excluded.
        const staleVenmo = findStaleVenmoCashout(
          candidatesByKey,
          row.date,
          row.amount,
          row.account,
          row.payee,
        );
        if (staleVenmo) {
          staleVenmoToExclude.push(staleVenmo.id);
          const key = `${row.date}|${Math.abs(row.amount)}`;
          const arr = candidatesByKey.get(key);
          if (arr) candidatesByKey.set(key, arr.filter((c) => c.id !== staleVenmo.id));
        }

        // The pending row this posted row names as its own.
        const pendingTxId = pendingTxIdByHash.get(row.source_hash) ?? null;
        const namedTwin = pendingTxId ? pendingTwinByHash.get(pendingTxId) : undefined;
        if (
          namedTwin &&
          !claimedExisting.has(namedTwin.id) &&
          String(namedTwin.status ?? "").toLowerCase() === "pending"
        ) {
          claimedExisting.add(namedTwin.id);
          pendingToExclude.push(namedTwin.id);
          pendingHandoffs.push({ pendingId: namedTwin.id, postedHash: row.source_hash });
          row.reviewed = namedTwin.reviewed ?? false;
          row.reviewed_at = namedTwin.reviewed_at ?? null;
          toInsert.push(row);
          registerInBatch(candidatesByKey, row);
          continue;
        }

        // A posted charge the bank re-sent under a new id: the old row takes
        // the new id (below, before the insert) and nothing new is added.
        if (row.status !== "Pending" && !pendingTxId && removedPosted.length) {
          const old = findResentPostedTwin(removedPosted, row, claimedExisting, isSameResentCharge);
          if (old) {
            claimedExisting.add(old.id);
            resentRekeys.push({ id: old.id, oldHash: old.source_hash, row });
            continue;
          }
        }

        // No account passed (a Plaid sync keeps the strict rule — see
        // findPersonalMatch), but claims and the sign are: one typed-in row
        // stands for one charge, and a refund never folds into the charge.
        const match = findPersonalMatch(
          candidatesByKey,
          row.date,
          row.amount,
          row.payee,
          row.source_hash,
          null,
          claimedExisting,
          true,
        );
        if (match && match.source_hash !== row.source_hash) {
          claimedExisting.add(match.id);
          const key = row.plaid_account_id ?? "";
          if (!linksByPlaidAcct.has(key)) linksByPlaidAcct.set(key, []);
          linksByPlaidAcct.get(key)!.push(match.id);
          continue;
        }

        // Same-account dedup: the posted version of a pending row, a
        // hand-imported placeholder, or a reconnect's copy of a row already in
        // the books arrives with a different transaction_id, so the
        // unique(user_id, source_hash) index can't catch it. See
        // findSameAccountDuplicate for what counts as proof — two posted Plaid
        // rows on one account never do.
        const sameAcctDup = findSameAccountDuplicate(
          candidatesByKey,
          row.date,
          row.amount,
          row.plaid_account_id,
          row.account,
          row.payee,
          row.source_hash,
          {
            // Strict only when the named pending row is in the books (it was
            // handled just above, or already claimed). When it never got
            // stored — or the row is a hand-made pending one the user typed —
            // fall back to the look-alike test.
            pendingTxId: pendingTxId && pendingTwinByHash.has(pendingTxId) ? pendingTxId : null,
            claimed: claimedExisting,
            twinLinked: !!row.plaid_account_id && twinLinkedAcctIds.has(row.plaid_account_id),
          },
        );
        if (sameAcctDup) {
          claimedExisting.add(sameAcctDup.id);
          if (shouldRefreshPayee(sameAcctDup.payee, row.payee)) {
            payeeUpdates.push({ id: sameAcctDup.id, payee: row.payee });
          }
          // Pending → Posted handoff: when the existing row is Pending and the
          // incoming Plaid row is Cleared, the posted version is authoritative.
          // Mark the old Pending row as excluded (so it stops counting toward
          // totals but stays visible/auditable) AND insert the new Cleared row
          // so the user sees the live, posted transaction. Plaid often assigns
          // a fresh transaction_id when pending settles, so the unique
          // source_hash constraint alone doesn't dedupe these.
          if (String(sameAcctDup.status ?? "").toLowerCase() === "pending" && row.status !== "Pending") {
            pendingToExclude.push(sameAcctDup.id);
            pendingHandoffs.push({ pendingId: sameAcctDup.id, postedHash: row.source_hash });
            // Carry the user's review state from the pending row onto the
            // posted row. Plaid re-sends a settled charge as a brand-new
            // transaction_id, so without this the freshly-inserted posted row
            // is unreviewed and pops back into the "unreviewed" filter seconds
            // after the user marked the (then-pending) charge reviewed.
            row.reviewed = sameAcctDup.reviewed ?? false;
            row.reviewed_at = sameAcctDup.reviewed_at ?? null;
            toInsert.push(row);
            // Register this newly-queued row in candidatesByKey so a later
            // row in the same batch can dedup against it.
            registerInBatch(candidatesByKey, row);
            continue;
          }
          continue;
        }

        toInsert.push(row);
        registerInBatch(candidatesByKey, row);
      }

      for (const [plaidAcctId, ids] of linksByPlaidAcct) {
        if (!ids.length) continue;
        await supabase
          .from("transactions")
          .update({ plaid_account_id: plaidAcctId || null })
          .in("id", ids)
          .eq("user_id", userId);
      }

      // Refresh stored payee on existing same-account dedup hits when the
      // incoming Plaid push has a clearly-better merchant name. One UPDATE
      // per row since payees differ per id.
      for (const u of payeeUpdates) {
        await supabase
          .from("transactions")
          .update({ payee: u.payee })
          .eq("id", u.id)
          .eq("user_id", userId);
      }

      if (pendingToExclude.length) {
        await supabase
          .from("transactions")
          .update({ exclusion: true })
          .in("id", pendingToExclude)
          .eq("user_id", userId);
      }

      if (staleVenmoToExclude.length) {
        // Mark as excluded; preserve reviewed status from when Chris reviewed it.
        await supabase
          .from("transactions")
          .update({ exclusion: true })
          .in("id", staleVenmoToExclude)
          .eq("user_id", userId);
      }

      // Re-sent posted charges: move the old row onto the new id, so Plaid's
      // `removed` (handled at the end) no longer finds it. If that fails, fall
      // back to the old way: add the new row and let the old one go.
      for (const rk of resentRekeys) {
        const patch: Record<string, unknown> = { source_hash: rk.row.source_hash };
        if (rk.row.plaid_account_id) patch.plaid_account_id = rk.row.plaid_account_id;
        const { data: moved, error: rkErr } = await supabase
          .from("transactions")
          .update(patch)
          .eq("user_id", userId)
          .eq("id", rk.id)
          .eq("source_hash", rk.oldHash)
          .select("id");
        if (rkErr || !moved?.length) {
          console.error("[plaid-sync] re-sent charge re-key failed; adding it fresh", rkErr?.message ?? "row not found");
          toInsert.push(rk.row);
        }
      }

      if (toInsert.length) {
        const { data: insertedRows, error: uErr } = await supabase
          .from("transactions")
          .upsert(toInsert, { onConflict: "user_id,source_hash", ignoreDuplicates: true })
          .select("source_hash");
        if (uErr) upsertError = uErr.message;
        else {
          // Only rows that were really NEW get the passes below. After a cursor
          // reset or a replay Plaid re-sends old transactions; the insert skips
          // them, but they used to go through rules, overrides and auto-splits
          // anyway — overwriting categories Chris had already fixed.
          const insertedHashes = new Set(
            ((insertedRows ?? []) as { source_hash: string }[]).map((r) => r.source_hash),
          );
          const freshRows = insertedRows
            ? toInsert.filter((r) => insertedHashes.has(r.source_hash))
            : toInsert;
          // After insert, check if any newly-inserted rows look like they're replacing
          // an excluded pending row (fuzzy match: similar amount ±5%, close date ±3 days,
          // same account). If found, carry over the reviewed status from pending.
          if (pendingToExclude.length > 0) {
            const { data: excludedPending } = await supabase
              .from("transactions")
              .select("id, plaid_account_id, account, amount, date, reviewed, reviewed_at")
              .eq("user_id", userId)
              .in("id", pendingToExclude);

            for (const newRow of freshRows) {
              if (newRow.reviewed !== false) continue; // already has reviewed status
              for (const pending of excludedPending ?? []) {
                // Check if this new row might be the posted version of the pending row
                const sameAcct =
                  (newRow.plaid_account_id && pending.plaid_account_id === newRow.plaid_account_id) ||
                  (normalizeAccount(newRow.account) === normalizeAccount(pending.account as string | null));
                if (!sameAcct) continue;

                // Amount within 5% tolerance (handles rounding/currency conversion edge cases)
                const amountDiff = Math.abs(Number(newRow.amount) - Number(pending.amount));
                const amountRatio = amountDiff / Math.max(Math.abs(Number(newRow.amount)), Math.abs(Number(pending.amount)));
                if (amountRatio > 0.05) continue;

                // Date within ±3 days (Plaid sometimes posts delayed)
                const newDate = new Date(newRow.date);
                const pendDate = new Date(pending.date as string);
                const daysDiff = Math.abs((newDate.getTime() - pendDate.getTime()) / (1000 * 60 * 60 * 24));
                if (daysDiff > 3) continue;

                // Fuzzy match found — carry over reviewed status
                await supabase
                  .from("transactions")
                  .update({ reviewed: pending.reviewed, reviewed_at: pending.reviewed_at })
                  .eq("user_id", userId)
                  .eq("source_hash", newRow.source_hash);
                break;
              }
            }
          }

          // Rules are a convenience pass over freshly-inserted rows. If they
          // fail, the transactions are already saved — swallowing it here keeps
          // a rules error from aborting the sync and freezing the cursor.
          try {
            await applyEnabledRules(supabase, userId, freshRows.map((r) => r.source_hash));
          } catch (e) {
            console.error("[plaid-sync] applyEnabledRules failed", e);
          }
          // Last resort for anything still uncategorized: work out what the
          // merchant actually sells. Runs after the rules so a rule always
          // wins, and swallows its own errors for the same reason they do —
          // the transactions are already saved, and a categorization failure
          // must not abort the sync and freeze the cursor.
          try {
            await autoCategorizeNewTransactions(
              supabase,
              userId,
              freshRows.map((r) => r.source_hash),
            );
          } catch (e) {
            console.error("[plaid-sync] autoCategorizeNewTransactions failed", e);
          }
          // Carry forward distribution_override from matching prior rows on
          // the same account. Lets recurring patterns (Joint Household
          // paycheck $450 → tag as Chris) auto-apply without manual toggle.
          const defaultExcludeAcctIds = new Set(
            [...acctByPlaidId.values()]
              .filter(
                (a) =>
                  (a as { default_exclude_transactions?: boolean })
                    .default_exclude_transactions === true,
              )
              .map((a) => a.id as string),
          );
          await applyOverridePatterns(
            supabase,
            userId,
            freshRows.map((r) => ({
              source_hash: r.source_hash,
              plaid_account_id: r.plaid_account_id,
              date: r.date,
              amount: r.amount,
              payee: r.payee,
              // Only the account default is undoable. A payee named by an
              // auto_exclude_rule was excluded on purpose and stays excluded.
              defaultExcluded:
                !!r.plaid_account_id &&
                defaultExcludeAcctIds.has(r.plaid_account_id) &&
                !autoExcludePersonal.has(normalizePayee(r.payee)),
            })),
          );
          // Pair any still-unresolved "Transfer" rows with their counterpart on
          // another account (same absolute amount, opposite sign, ±5 days).
          await resolveTransferPairs(supabase, userId, freshRows.map((r) => r.source_hash));
          // Line-of-credit auto-split: Plaid never feeds loan-account
          // transactions, so a LOC payment is only visible as the bank-side leg
          // ("To Loan 01" on Kinecta Savings). Split it into Interest +
          // Principal and label LOC draws as transfers. Runs last so it acts on
          // the final categories.
          await autoSplitLocPayments(
            supabase,
            userId,
            freshRows.map((r) => r.source_hash),
            (accounts ?? []) as Parameters<typeof autoSplitLocPayments>[3],
          );
          // Mortgage auto-split: like a LOC, a mortgage loan account is never fed
          // by Plaid — the payment only appears as the bank-side leg ("Td Bank
          // Mortgage Bill Payment"). Split it into Interest + Principal from the
          // loan's current balance.
          await autoSplitMortgagePayments(
            supabase,
            userId,
            freshRows.map((r) => r.source_hash),
          );
          // Family-loan auto-split: the monthly payment to Dad (Venmo) carries
          // no loan feed either. Split it into that month's interest + the
          // extra that lowers what's owed, and walk the hand-kept loan down.
          // A failure here must not abort sync.
          try {
            await autoSplitFamilyLoanPayments(supabase, userId);
          } catch (e) {
            console.error("[plaid-sync] autoSplitFamilyLoanPayments failed", e);
          }
          // 401k loans: the monthly bank payment to Fidelity has no loan feed
          // either. Walk both loans down by it and label it a transfer.
          try {
            await applyRetirementLoanPayments(supabase, userId);
          } catch (e) {
            console.error("[plaid-sync] applyRetirementLoanPayments failed", e);
          }
          // Anything still a generic "Transfer" (other leg not fed by Plaid, or
          // not posted yet): file it where this payee on this account has
          // consistently gone before. After the splits, so a LOC draw is
          // labeled by its own rule first; a failure here must not abort sync.
          try {
            await resolveTransfersFromHistory(
              supabase,
              userId,
              freshRows.map((r) => r.source_hash),
            );
          } catch (e) {
            console.error("[plaid-sync] resolveTransfersFromHistory failed", e);
          }
          // Every "which bank paid this card?" label above is a guess — the CC-side
          // rule assumes BOA 5788, history copies the last filing. Sweep the
          // recent card and LOC payment credits (not just this batch — the bank leg
          // syncs on another item) and check each against the actual money: a
          // bank debit filed to the card names the payer; else the business
          // paid it (Boxing RX clearing account); else the guess waits out the
          // 5-day window for its bank leg, then goes blank for Chris.
          try {
            await verifyCardPaymentSources(
              supabase,
              userId,
              freshRows.map((r) => r.source_hash),
            );
          } catch (e) {
            console.error("[plaid-sync] verifyCardPaymentSources failed", e);
          }
          // Last, so the user's own category beats the rules and auto-categorize.
          try {
            await carryPendingEdits(supabase, userId, pendingHandoffs);
          } catch (e) {
            console.error("[plaid-sync] carryPendingEdits failed", e);
          }
        }
      }

      // ── Modified transactions ─────────────────────────────────────────────
      // Only update the three fields Plaid legitimately changes (status, amount,
      // date). Category, payee, notes, usage, exclusion, and all CSV-imported
      // fields are left untouched so a Simplifi upload is never overwritten.
      for (const tx of personalModified) {
        await supabase
          .from("transactions")
          .update({
            status: tx.pending ? "Pending" : "Cleared",
            amount: -tx.amount,
            date: txDate(tx),
          })
          .eq("user_id", userId)
          .eq("source_hash", tx.transaction_id);
      }

      upsertedCount += toInsert.length;
      dedupedCount += addedRows.length - toInsert.length;

      // A posted row Chris worked on is kept (flagged, out of totals) rather
      // than deleted; see removePersonalRows.
      if (personalRemoved.length) {
        await removePersonalRows(supabase, userId, personalRemoved.map((r) => r.transaction_id));
      }
    }

    // ── Business transactions ───────────────────────────────────────────────
    if (businessAdded.length || businessModified.length || businessRemoved.length) {
      // Process removals BEFORE additions. When Plaid replaces a pending transaction
      // with a posted one it sends both events in the same sync. If we process
      // additions first, applyBusinessRules runs findBusinessDuplicate while the
      // pending feed row still exists — any QBO/manual entry that was linked to that
      // pending row appears "alreadyLinked" and the dedup returns null, so we create
      // a second business_transaction for the same real bank event. Processing
      // removals first unlinks those entries before the posted row is categorised.
      //
      // The removed rows' books entries and personal mirrors are NOT deleted
      // here: when a pending charge posts, carryPendingFeedRows (after the
      // upsert) hands them to the posted row that replaced it, and deletes
      // only the ones left with no posted twin.
      const removedFeedRows: RemovedFeedRow[] = [];

      if (businessRemoved.length) {
        const removedPlaidIds = businessRemoved.map((r) => r.transaction_id);
        const { data: feedItemsToRemove } = await supabase
          .from("business_bank_feed")
          .select("id, plaid_transaction_id, status, reviewed, business_transaction_id, amount, date, merchant_name, name, pending")
          .eq("user_id", userId)
          .in("plaid_transaction_id", removedPlaidIds);

        for (const f of feedItemsToRemove ?? []) {
          removedFeedRows.push({
            id: f.id as string,
            plaid_transaction_id: f.plaid_transaction_id as string,
            status: f.status as string,
            reviewed: (f.reviewed as boolean | null) ?? null,
            business_transaction_id: (f.business_transaction_id as string | null) ?? null,
            amount: Number(f.amount),
            date: f.date as string,
            merchant_name: (f.merchant_name as string | null) ?? null,
            name: (f.name as string | null) ?? null,
            pending: typeof f.pending === "boolean" ? f.pending : null,
          });
        }

        await supabase
          .from("business_bank_feed")
          .delete()
          .eq("user_id", userId)
          .in("plaid_transaction_id", removedPlaidIds);
      }

      // Cross-item dedup: when a card is connected via two Plaid items, Plaid
      // assigns a different transaction_id per item for the same physical charge,
      // so the unique(user_id, plaid_transaction_id) constraint doesn't protect us.
      // Use a ±2 day window because pending→posted date shifts on Stripe payouts
      // can span 2 days, and a ±1 day window missed those cases.
      // Merchant name is included in the match to avoid false-positives where two
      // different vendors happen to charge the same amount within 2 days (e.g.
      // May-31 vs Jun-2 recurring payment from the same contractor).
      let filteredAdded = businessAdded;
      if (businessAdded.length > 0) {
        const addedDates = [...new Set(businessAdded.map((tx) => txDate(tx)))];
        const windowDates = [...new Set(addedDates.flatMap((d) => {
          const dt = new Date(d);
          const dates = [];
          for (let offset = -2; offset <= 2; offset++) {
            const day = new Date(dt); day.setDate(day.getDate() + offset);
            dates.push(day.toISOString().slice(0, 10));
          }
          return dates;
        }))];
        // Chunked and paged. Unbounded, this both overflows the request URL on a
        // wide backfill and truncates at 1000 rows — and anything past the cut
        // looks absent, so its incoming twin is inserted as a duplicate.
        const DATE_CHUNK = 200;
        const FEED_PAGE = 1000;
        type FeedRow = {
          date: string;
          amount: number | string | null;
          merchant_name: string | null;
          name: string | null;
          plaid_transaction_id: string;
          plaid_account_id: string | null;
        };
        const existingFeedRows: FeedRow[] = [];
        for (let i = 0; i < windowDates.length; i += DATE_CHUNK) {
          const dateChunk = windowDates.slice(i, i + DATE_CHUNK);
          for (let from = 0; ; from += FEED_PAGE) {
            const { data: page } = await supabase
              .from("business_bank_feed")
              .select("date, amount, merchant_name, name, plaid_transaction_id, plaid_account_id")
              .eq("user_id", userId)
              .in("date", dateChunk)
              .order("id")
              .range(from, from + FEED_PAGE - 1);
            if (!page || page.length === 0) break;
            existingFeedRows.push(...(page as unknown as FeedRow[]));
            if (page.length < FEED_PAGE) break;
          }
        }
        if (existingFeedRows && existingFeedRows.length > 0) {
          // IDs being removed in this same sync — don't count them as "already
          // present" when deciding whether to dedup an incoming added row.
          // Without this, a single-item pending→posted transition (old pending
          // row scheduled for removal, new posted row in added) would get
          // filtered by the dedup and then deleted, leaving nothing in the DB.
          const removedIds = new Set(businessRemoved.map((r) => r.transaction_id));
          // Each existing row is the twin of at most ONE incoming row: two real
          // charges on the new link must not both fold into one old-link row.
          const claimedFeed = new Set<string>();
          filteredAdded = businessAdded.filter((tx) => {
            const txAmt = -tx.amount;
            const txDateMs = new Date(txDate(tx)).getTime();
            const incomingAcctId = (acctByPlaidId.get(tx.account_id)?.id as string | undefined) ?? null;
            // Already in the feed under this very id: the upsert handles it, and
            // it must not claim some other row on the way.
            if (existingFeedRows.some((r) => r.plaid_transaction_id === tx.transaction_id)) return true;
            const twin = existingFeedRows.find(
              (r) => {
                if (claimedFeed.has(r.plaid_transaction_id)) return false;
                // Same ID → upsert onConflict handles it, not the dedup.
                if (r.plaid_transaction_id === tx.transaction_id) return false;
                // The same account is never its own cross-item twin: Plaid keeps
                // a transaction's id for life, so a second id there is a second
                // charge (two $20s from one vendor a day apart, or the same day
                // in different syncs). Except on an account two items write to
                // — a superseded link and its survivor (Amex ••••3001) both
                // store the survivor's id.
                if (
                  incomingAcctId &&
                  r.plaid_account_id === incomingAcctId &&
                  !twinLinkedAcctIds.has(incomingAcctId)
                ) return false;
                // Being removed in this same sync — treat as if already gone.
                if (removedIds.has(r.plaid_transaction_id)) return false;
                // Manual statement-import placeholders ("stmt:" rows) never block
                // a real Plaid row — the authoritative Plaid data should land and
                // the placeholder is deleted below instead (supersede, not dedup).
                if (String(r.plaid_transaction_id).startsWith("stmt:")) return false;
                if (Number(r.amount) !== txAmt) return false;
                if (Math.abs(new Date(r.date).getTime() - txDateMs) > 2 * 86400000) return false;
                // Different bank confirmation numbers = provably two different
                // transactions, so no amount/date/merchant coincidence may
                // collapse them. merchantsMatchForDedup runs on normalizePayee,
                // which truncates at 30 chars — shorter than "Zelle payment from
                // HECTOR GUTIERREZ Conf# …", so both of two $825 Zelles a day
                // apart normalized to the same key and the 07/29/2026 one was
                // silently dropped from ••••4192. See hasConflictingReference.
                if (
                  hasConflictingReference(
                    [r.merchant_name, r.name],
                    [tx.merchant_name, tx.name],
                  )
                ) return false;
                // Require the same merchant so recurring same-amount payments
                // from the same vendor at month boundaries aren't silently dropped.
                // Prefix-tolerant + checks both text fields so a dual-linked card
                // ("Amazon" on one item, raw "AMAZON MARKETPLACE…" on the other)
                // still dedups. See merchantsMatchForDedup.
                return merchantsMatchForDedup(
                  r.merchant_name, r.name, tx.merchant_name, tx.name,
                );
              }
            );
            if (!twin) return true;
            claimedFeed.add(twin.plaid_transaction_id);
            return false;
          });

          // Supersede manual statement-import placeholders: when a real Plaid
          // row matches a "stmt:" row by amount + date (±2 days), delete the
          // placeholder so the authoritative Plaid row replaces it with no
          // duplicate. Merchant text is ignored here because a bank statement
          // and Plaid almost never spell the merchant identically.
          const stmtRows = existingFeedRows.filter((r) =>
            String(r.plaid_transaction_id).startsWith("stmt:"),
          );
          if (stmtRows.length > 0) {
            // One-to-one claim: each incoming Plaid row supersedes AT MOST one
            // placeholder. A blanket filter deleted every placeholder matching
            // any Plaid row — two same-amount placeholders on adjacent days
            // would both vanish when only one real transaction arrived.
            const claimedStmt = new Set<string>();
            for (const tx of filteredAdded) {
              const match = stmtRows.find(
                (r) =>
                  !claimedStmt.has(r.plaid_transaction_id as string) &&
                  Number(r.amount) === -tx.amount &&
                  Math.abs(new Date(r.date).getTime() - new Date(txDate(tx)).getTime()) <=
                    2 * 86400000,
              );
              if (match) claimedStmt.add(match.plaid_transaction_id as string);
            }
            const supersededIds = [...claimedStmt];
            if (supersededIds.length > 0) {
              await supabase
                .from("business_bank_feed")
                .delete()
                .eq("user_id", userId)
                .in("plaid_transaction_id", supersededIds);
            }
          }
        }
      }

      // `modified` events may only UPDATE rows that still exist. Upserting an
      // unknown id would re-INSERT a row that the cross-item dedup suppressed
      // or the user deleted — resurrecting exactly the duplicate it removed.
      let modifiedExisting = businessModified;
      if (businessModified.length > 0) {
        const { data: existingModRows } = await supabase
          .from("business_bank_feed")
          .select("plaid_transaction_id")
          .eq("user_id", userId)
          .in(
            "plaid_transaction_id",
            businessModified.map((t) => t.transaction_id),
          );
        const existingModIds = new Set(
          (existingModRows ?? []).map((r) => r.plaid_transaction_id as string),
        );
        modifiedExisting = businessModified.filter((t) => existingModIds.has(t.transaction_id));
      }

      const rows = [...filteredAdded, ...modifiedExisting].map((tx) => {
        const acct = acctByPlaidId.get(tx.account_id);
        return {
          user_id: userId,
          plaid_account_id: acct?.id ?? null,
          plaid_transaction_id: tx.transaction_id,
          date: txDate(tx),
          name: tx.name,
          merchant_name: tx.merchant_name ?? null,
          amount: -tx.amount,
          pending: tx.pending,
          plaid_category: mapPlaidCategory(
            tx.personal_finance_category?.primary,
            tx.personal_finance_category?.detailed,
            tx.merchant_name ?? tx.name,
          ),
          // NOTE: business_bank_feed has NO `exclusion` column (unlike the
          // personal `transactions` table). #1317 wrongly added `exclusion`
          // here too, which made PostgREST reject every business upsert
          // ("column not found in schema cache") — silently, because the
          // result error was never checked. That dropped ALL business Plaid
          // transactions from 2026-05-23 onward. Do not reintroduce it.
        };
      });

      // Pair each removed pending row with the posted row that replaced it.
      // Plaid names the pending id on the posted transaction; older items that
      // don't fall back to the cross-item dedup's signature (amount + date ±2d
      // + merchant). Each posted row replaces at most one pending row.
      const claimedPosted = new Set<string>();
      const feedHandoffs: FeedHandoff[] = removedFeedRows.map((pending) => ({ pending, postedPlaidId: null }));
      for (const h of feedHandoffs) {
        const twin = filteredAdded.find(
          (tx) => !claimedPosted.has(tx.transaction_id) && tx.pending_transaction_id === h.pending.plaid_transaction_id,
        );
        if (twin) { claimedPosted.add(twin.transaction_id); h.postedPlaidId = twin.transaction_id; }
      }
      for (const h of feedHandoffs) {
        if (h.postedPlaidId) continue;
        const twin = filteredAdded.find(
          (tx) =>
            !claimedPosted.has(tx.transaction_id) &&
            !tx.pending_transaction_id &&
            h.pending.amount === -tx.amount &&
            Math.abs(new Date(h.pending.date).getTime() - new Date(txDate(tx)).getTime()) <= 2 * 86400000 &&
            merchantsMatchForDedup(h.pending.merchant_name, h.pending.name, tx.merchant_name ?? null, tx.name),
        );
        if (twin) { claimedPosted.add(twin.transaction_id); h.postedPlaidId = twin.transaction_id; }
      }

      // Plaid's merchant guess can be wrong — three GYMLAUNCH.COM charges came
      // back "GymArtistry" and were booked under it. Correct merchant_name from
      // this descriptor's history before it reaches the feed and the books.
      // Covers `modified` rows too, so a later Plaid update can't re-break one.
      await guardBusinessFeedMerchants(supabase, userId, rows);

      if (!rows.length) await carryPendingFeedRows(supabase, userId, feedHandoffs);

      if (rows.length) {
        const { error: bizUpsertErr } = await supabase
          .from("business_bank_feed")
          .upsert(rows, { onConflict: "user_id,plaid_transaction_id" });
        // Before applyBusinessRules — see carry-pending-feed.ts. Runs even if
        // the upsert failed, so a removed row's books entry isn't orphaned.
        await carryPendingFeedRows(supabase, userId, feedHandoffs);
        if (bizUpsertErr) {
          upsertError = bizUpsertErr.message;
        } else {
          // Auto-split new pending Stripe deposits into Recurring + One-Time income lines.
          // Runs BEFORE applyBusinessRules: a blanket payee rule (e.g. "Auto:
          // Pushpress" → Sales:Recurring Memberships) would otherwise claim the
          // whole deposit first and flip it out of "pending", permanently
          // skipping the per-charge split and silently folding one-time charges
          // into the recurring total (while they're also live-counted separately
          // under "One-Time" from Stripe, double-counting that revenue).
          // "PushPress" and the bare merchant name ("ACH CREDIT BOXING RX TRANSFER
          // ON 08/07") are both aliases the bank uses for the same Stripe payout —
          // see looksLikeStripePayout for why only some of them are canonical.
          const stripeCandidateRows = rows.filter((r) => Number(r.amount) > 0);
          const splitCandidateIds = stripeCandidateRows
            .filter((r) => looksLikeStripePayout(r.name, r.merchant_name))
            .map((r) => r.plaid_transaction_id);
          const stripeRowIds = stripeCandidateRows
            .filter((r) => isCanonicalStripeDescriptor(r.name, r.merchant_name))
            .map((r) => r.plaid_transaction_id);
          if (splitCandidateIds.length > 0) {
            const { data: stripeItems } = await supabase
              .from("business_bank_feed")
              .select("id, status")
              .eq("user_id", userId)
              .in("plaid_transaction_id", splitCandidateIds)
              .eq("status", "pending");
            // Personal-only copy: no Business bank feed to split Stripe payouts into.
            void stripeItems;
          }

          // Any NON-Stripe items fall through to the generic rule engine as before.
          //
          // Stripe/Pushpress deposits are deliberately EXCLUDED here: they must only
          // ever be booked by the per-charge payout splitter above, never by a blanket
          // payee rule. If the split failed (payout not yet settled, no match, etc.)
          // the deposit stays pending in Needs Review instead of being folded whole
          // into "Recurring Memberships" — which would double-count the one-time /
          // guest-pass charges bundled in that payout (they're also live-counted in
          // their own buckets). applyBusinessRules only touches pending items, so
          // successfully-split deposits (no longer pending) are unaffected either way.
          //
          // Merchant-name aliases are NOT withheld: an ACH credit labelled with the
          // business name is only MAYBE a payout, so if the split above didn't claim
          // it (no matching payout) it should still get normal rule treatment rather
          // than sitting in Needs Review forever.
          const stripeRowIdSet = new Set(stripeRowIds);
          await applyBusinessRules(
            supabase,
            userId,
            rows
              .map((r) => r.plaid_transaction_id)
              .filter((id) => !stripeRowIdSet.has(id)),
          );

          // Auto-split new pending loan payments (e.g. PACEFINANCE) into
          // principal + interest using the loan terms configured on the matching
          // liability account, so they post straight to the ledger and never sit
          // in Needs Review. Pre-filter by loan-account name so the helper only
          // runs for plausible matches.
          const { data: loanAccts } = await supabase
            .from("business_accounts")
            .select("name")
            .eq("user_id", userId)
            .not("loan_original_balance", "is", null)
            .not("loan_interest_account_id", "is", null);
          if (loanAccts?.length) {
            const { loanMatchKeys } = await import("@/lib/amortization");
            const keys = loanAccts.flatMap((a) => loanMatchKeys(a.name));
            const loanRowIds = rows
              .filter((r) => Number(r.amount) < 0)
              .filter((r) => {
                const f = `${r.name ?? ""} ${r.merchant_name ?? ""}`.toLowerCase();
                return keys.some((k) => f.includes(k));
              })
              .map((r) => r.plaid_transaction_id);
            if (loanRowIds.length > 0) {
              const { data: loanItems } = await supabase
                .from("business_bank_feed")
                .select("id, status")
                .eq("user_id", userId)
                .in("plaid_transaction_id", loanRowIds)
                .eq("status", "pending");
              // Personal-only copy: no Business bank feed to split loan payments in.
              void loanItems;
            }
          }

          // Work out what the new merchants sell and cache it, so the bank
          // feed's category suggestion is a plain table read when the page
          // renders. The personal side writes the category straight onto the
          // row; a feed item has no category to write to — it holds a suggestion
          // until it's posted to the ledger — so the answer is parked here
          // instead. Last in the block and self-contained: everything above
          // matters more, and a failure here costs one missing suggestion.
          try {
            await resolveMerchants(
              supabase,
              userId,
              rows.map((r) => r.merchant_name || r.name),
            );
          } catch (e) {
            console.error("[plaid-sync] merchant cache warm failed", e);
          }
        }
      }

    }

    // Only advance the cursor when every DB write succeeded. If we move the
    // cursor on a failed batch, Plaid never re-sends those transactions and
    // they are permanently lost (this exact scenario dropped all business
    // transactions for weeks — see comment near the business upsert above).
    if (!upsertError) {
      await markPlaidItemHealthy(supabase, item.id, {
        cursor,
        last_synced_at: new Date().toISOString(),
      });
    } else {
      await supabase
        .from("plaid_items")
        .update({ status: "error", error_message: upsertError })
        .eq("id", item.id);
    }

    return {
      added: added.length,
      modified: modified.length,
      removed: removed.length,
      upserted: upsertedCount,
      deduped: dedupedCount,
      backfilled: backfilledCount,
      upsertError,
    };
  } catch (err) {
    const e = err as {
      response?: { data?: { error_code?: string; error_message?: string } };
      message?: string;
    };
    const ec = e.response?.data?.error_code ?? null;
    const em = e.response?.data?.error_message ?? e.message ?? "sync_failed";
    const status = ec === "ITEM_LOGIN_REQUIRED" ? "item_login_required" : "error";
    await supabase
      .from("plaid_items")
      .update({ status, error_code: ec, error_message: em })
      .eq("id", item.id);
    return { added: 0, modified: 0, removed: 0, upserted: 0, deduped: 0, error: em };
  }
}
