"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { INSTITUTION_RULES } from "@/lib/institutions";
import { statementSourceHash } from "@/lib/dedup";
import { isBalanceTransferPayee } from "@/lib/transfer-classify";
import { bulkDeleteTransactions } from "@/app/personal/transactions/actions";
import { fetchAllRows } from "@/lib/supabase/fetch-all";

export type StatementTxn = {
  date: string;
  payee: string;
  amount: number;
  // Account-section this line was printed under, when one statement PDF combines
  // multiple accounts (e.g. Kinecta "PRIMARY SAVINGS" + "PERSONAL LOC"). Lets the
  // reconcile restrict a savings account to its own section's rows.
  account?: string | null;
};

export type StatementSummaryAdjustment = {
  amount: number;
  from: string | null;
  to: string | null;
  label: string;
};

export type StatementReconcileInput = {
  accountMask: string | null;
  period: { from: string | null; to: string | null };
  /** Full span of all statements for this account — used for the "expand to full history" button. */
  fullAccountDateRange?: { from: string; to: string };
  transactions: StatementTxn[];
  // Summary-only amounts (interest, fees, credits/adjustments) the bank shows in
  // the summary box but not as dated line-items. Used to mark matching "only in
  // app" rows as explained rather than flagging them as discrepancies.
  summaryAdjustments?: StatementSummaryAdjustment[];
  fileName?: string | null;
  institution?: string | null;
  statementType?: string | null;
};

type AccountOption = {
  id: string;
  name: string;
  mask: string | null;
  /** "bank" | "credit_card" (business) or Plaid type "credit"/"depository"/"loan" (personal). */
  type?: string | null;
  isActive?: boolean;
};

type DbTxn = {
  id: string;
  date: string;
  payee: string | null;
  amount: number;
  account: string;
  created_via: string | null;
  is_split: boolean;
  exclusion: boolean;
  is_split_parent: boolean;
  // Business mode only: the row lives in the personal `transactions` table (a
  // personal bank link shown in the business chart), so bulk actions on it
  // must go there, not to business_transactions.
  fromPersonal?: boolean;
};

type Match = {
  statement: StatementTxn;
  db: DbTxn | null;
  reason: "matched" | "amount-mismatch" | "missing-in-app";
};

// An un-booked row sitting in the business bank feed (pending or excluded).
// Used to tell "truly missing from MoneyApp" apart from "already in the feed,
// just not categorized into the books yet" — business has a feed → ledger flow.
type FeedRow = {
  date: string;
  amount: number;
  status: "pending" | "excluded";
  name: string | null;
};

type PreAuthGroup = {
  statement: StatementTxn;
  dbTxns: DbTxn[];
};

type SplitCandidate = {
  db: DbTxn;
  matchedStatement: StatementTxn;
};

// Generic tokens that aren't part of a merchant's identity — payment-processor
// prefixes, web/legal suffixes, and high-frequency location words that the bank
// appends to the payee ("MERCHANT … LOS ANGELES CA"). Without dropping these,
// unrelated charges score as a payee match on noise alone (e.g. HUBSTAFF.COM ≈
// goodcover.com on "com", or two LOS ANGELES merchants on "los"/"angeles"),
// which produced false "likely split half" pairings.
const PAYEE_STOPWORDS = new Set([
  "aplpay", "tst", "sqc", "www", "com", "net", "org", "http", "https",
  "inc", "llc", "ltd", "corp", "the", "and",
  "los", "angeles", "san", "francisco", "city",
]);

// Quick token overlap — good enough for "AMAZON" ≈ "Amazon.com Marketplace".
function payeeScore(a: string, b: string): number {
  const tok = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !PAYEE_STOPWORDS.has(w));
  const A = new Set(tok(a));
  const B = new Set(tok(b));
  if (A.size === 0 || B.size === 0) return 0;
  let hit = 0;
  for (const t of A) if (B.has(t)) hit++;
  return hit / Math.max(A.size, B.size);
}

function dateDiffDays(a: string, b: string): number {
  const da = new Date(a + "T12:00:00").getTime();
  const db = new Date(b + "T12:00:00").getTime();
  return Math.abs(Math.round((da - db) / 86400000));
}

// The bank prints a UNIQUE per-transaction reference on both the statement and
// in the synced/imported description — Zelle "Conf# 99amsohdw", online-transfer
// "Confirmation# 1603259680", ACH "ID:000000558313863". It's a perfect
// fingerprint: matching on it is exact and DATE-INDEPENDENT, and it tells two
// same-amount / same-day transactions apart — something amount+date matching
// fundamentally cannot do. Plaid often masks the head of the number
// ("Confirmation# XXXXX22047") while the statement carries it in full, so we
// drop any leading mask run and keep the real trailing token.
export function extractBankReference(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = text.match(/(?:conf(?:irmation)?#|\bid:)\s*([a-z0-9]+)/i);
  if (!m) return null;
  const tok = m[1].toLowerCase().replace(/^x+/, ""); // "xxxxx22047" -> "22047"
  return tok.length >= 5 ? tok : null; // require 5+ chars so a stray tail can't false-pair
}

// Two references identify the same transaction when equal, or — to survive Plaid
// masking the head of the number — when the longer one ends with the shorter
// (both >= 5 chars). Always used alongside an amount+direction check, so a
// coincidental shared suffix can never create a false match on its own.
function refsMatch(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [lo, hi] = a.length <= b.length ? [a, b] : [b, a];
  return lo.length >= 5 && hi.endsWith(lo);
}

// When one statement PDF combines several account sections (Kinecta prints
// "PRIMARY SAVINGS" and "PERSONAL LOC" on the same page), each parsed line
// carries the section it was printed under. If the statement has 2+ sections AND
// the account being reconciled matches exactly ONE of them, keep only that
// section's lines — otherwise a savings reconciliation offers the loan section's
// transfers as "missing" and Add-all files them under savings (the Kinecta dup
// bug). Deliberately conservative: single-section statements, zero matches, and
// ambiguous matches all return the lines UNCHANGED, and untagged lines are never
// dropped — so this only ever removes cross-account contamination we're sure of,
// never hides a row.
function restrictToAccountSection(
  txns: StatementTxn[],
  accountName: string | null | undefined,
): StatementTxn[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const sections = [...new Set(
    txns.map((t) => t.account).filter((a): a is string => !!a && a.trim().length > 0),
  )];
  if (sections.length < 2 || !accountName) return txns;
  const acct = norm(accountName);
  if (!acct) return txns;
  const matches = sections.filter((sec) => {
    const s = norm(sec);
    return s.length > 0 && (acct.includes(s) || s.includes(acct));
  });
  if (matches.length !== 1) return txns; // no confident single match → don't filter
  const keep = matches[0];
  return txns.filter((t) => !t.account || t.account === keep);
}

function reconcile(
  statement: StatementTxn[],
  db: DbTxn[],
  padding: number,
): { matches: Match[]; onlyInApp: DbTxn[] } {
  const used = new Set<string>();
  // Indexed by statement position so the two passes below can fill the same slot.
  const matches: (Match | null)[] = statement.map(() => null);

  // Pass 0 — bank-reference match. A unique per-transaction fingerprint
  // (Conf#/Confirmation#/ID:) printed on BOTH sides lets us claim high-confidence
  // matches first and, crucially, tell two same-amount rows apart by their
  // distinct references (the same-day duplicate-transfer problem).
  //
  // BUT a reference is only unique when it's actually a per-transaction id —
  // recurring ACH payments (loans, autopay) reuse the SAME "ID:" every month
  // because it's the biller/loan account number, not the payment. So we bound the
  // match to a date window and take the NEAREST date; without this, one month's
  // statement line claims a different month's identical payment and orphans the
  // real one as a false "only in app". REF_WINDOW absorbs normal posting drift
  // while staying well under monthly (≈28-day) recurrence.
  const REF_WINDOW = 10;
  statement.forEach((s, si) => {
    const sRef = extractBankReference(s.payee);
    if (!sRef) return;
    const sSign = Math.sign(s.amount);
    let best: { d: DbTxn; days: number } | null = null;
    for (const d of db) {
      if (used.has(d.id)) continue;
      if (Math.sign(d.amount) !== sSign) continue;
      if (Math.abs(Math.abs(s.amount) - Math.abs(d.amount)) >= 0.005) continue;
      if (!refsMatch(sRef, extractBankReference(d.payee))) continue;
      const days = dateDiffDays(s.date, d.date);
      if (days > REF_WINDOW) continue;
      if (!best || days < best.days) best = { d, days };
    }
    if (best) {
      used.add(best.d.id);
      matches[si] = { statement: s, db: best.d, reason: "matched" };
    }
  });

  // Pass 1 — exact matches first, across ALL lines, so a one-cent near-miss can
  // never claim the DB row that another line matches exactly. Amount is compared
  // by magnitude AND direction: the parser already normalises to the app's
  // convention (positive = money in, negative = money out — see StatementAnalyzer
  // and lib/plaid-sync), so a +$50 refund must NOT match a −$50 charge. The old
  // sign-blind compare could cross-match equal-magnitude opposite-sign rows.
  statement.forEach((s, si) => {
    if (matches[si]) return; // already claimed by the reference pass
    const sSign = Math.sign(s.amount);
    let best: { db: DbTxn; score: number } | null = null;
    for (const d of db) {
      if (used.has(d.id)) continue;
      if (Math.sign(d.amount) !== sSign) continue;
      const days = dateDiffDays(s.date, d.date);
      if (days > padding) continue;
      if (Math.abs(Math.abs(s.amount) - Math.abs(d.amount)) >= 0.005) continue;
      const payee = payeeScore(s.payee, d.payee ?? "");
      const score = 100 - days * 5 + payee * 20;
      if (!best || score > best.score) best = { db: d, score };
    }
    if (best) {
      used.add(best.db.id);
      matches[si] = { statement: s, db: best.db, reason: "matched" };
    }
  });

  // Pass 1b — date-skew exact matches. The app stores PURCHASE/authorized date
  // while card statements print POSTING date; for some merchants these drift
  // further apart than `padding` days, stranding one identical charge on BOTH
  // sides at once — it shows as "missing in app" AND "only in app" (the classic
  // double-listing). Pair them when the amount is an EXACT magnitude+direction
  // match AND the payee corroborates. The payee gate is what makes the wider
  // window safe: generic same-amount rows (e.g. $2.84) can't cross-match unless
  // the merchant name also overlaps. Anything left unmatched after this is a
  // genuine discrepancy, not a posting-date artifact.
  const SKEW_WINDOW = 10;
  statement.forEach((s, si) => {
    if (matches[si]) return;
    const sSign = Math.sign(s.amount);
    let best: { db: DbTxn; score: number } | null = null;
    for (const d of db) {
      if (used.has(d.id)) continue;
      if (Math.sign(d.amount) !== sSign) continue;
      if (Math.abs(Math.abs(s.amount) - Math.abs(d.amount)) >= 0.005) continue;
      const days = dateDiffDays(s.date, d.date);
      if (days <= padding || days > SKEW_WINDOW) continue; // ≤padding already taken by Pass 1
      const payee = payeeScore(s.payee, d.payee ?? "");
      if (payee <= 0) continue; // require merchant corroboration for the wider window
      const score = 100 - days + payee * 20;
      if (!best || score > best.score) best = { db: d, score };
    }
    if (best) {
      used.add(best.db.id);
      matches[si] = { statement: s, db: best.db, reason: "matched" };
    }
  });

  // Pass 2 — for lines with no exact match, accept a NEAR-amount row (same
  // direction, payee corroborated, small dollar gap) and flag it as an amount
  // mismatch. This catches tip reprices / minor FX / rounding where the bank and
  // the app disagree by a few cents. Crucially these surface in the "Amount
  // mismatches" review section and are NEVER offered for "Add", so a near-match
  // can't create a duplicate — unlike before, when an off-by-a-cent counterpart
  // was reported as "missing" and pushed into Add-all.
  statement.forEach((s, si) => {
    if (matches[si]) return;
    const sSign = Math.sign(s.amount);
    const tol = Math.max(1, Math.abs(s.amount) * 0.02);
    let best: { db: DbTxn; score: number } | null = null;
    for (const d of db) {
      if (used.has(d.id)) continue;
      if (Math.sign(d.amount) !== sSign) continue;
      const days = dateDiffDays(s.date, d.date);
      if (days > padding) continue;
      const diff = Math.abs(Math.abs(s.amount) - Math.abs(d.amount));
      if (diff < 0.005 || diff > tol) continue;
      const payee = payeeScore(s.payee, d.payee ?? "");
      if (payee <= 0) continue; // require some payee overlap to avoid false pairs
      const score = 100 - days * 5 + payee * 20;
      if (!best || score > best.score) best = { db: d, score };
    }
    if (best) {
      used.add(best.db.id);
      matches[si] = { statement: s, db: best.db, reason: "amount-mismatch" };
    } else {
      matches[si] = { statement: s, db: null, reason: "missing-in-app" };
    }
  });

  const onlyInApp = db.filter((d) => !used.has(d.id));
  return { matches: matches as Match[], onlyInApp };
}

// For each "missing in app" statement line, check if 2+ "only in app" DB
// transactions sum to the same amount within a ±5 day window. Gas stations
// and some merchants split one charge into a pre-auth hold + final charge.
function findPreAuthPairs(
  missing: Match[],
  onlyInApp: DbTxn[],
  padding: number,
): { groups: PreAuthGroup[]; remainingMissing: Match[]; remainingOnly: DbTxn[] } {
  const usedDbIds = new Set<string>();
  const usedMissingIdx = new Set<number>();
  const groups: PreAuthGroup[] = [];

  for (let si = 0; si < missing.length; si++) {
    const s = missing[si].statement;
    const target = Math.abs(s.amount);

    const nearby = onlyInApp.filter(
      (d) =>
        !usedDbIds.has(d.id) &&
        Math.sign(d.amount) === Math.sign(s.amount) && // split halves share the line's direction
        dateDiffDays(s.date, d.date) <= padding + 1,
    );

    // Try every pair of nearby DB transactions
    let found = false;
    outer: for (let i = 0; i < nearby.length && !found; i++) {
      for (let j = i + 1; j < nearby.length && !found; j++) {
        const sum = Math.abs(nearby[i].amount) + Math.abs(nearby[j].amount);
        if (Math.abs(sum - target) < 0.02) {
          groups.push({ statement: s, dbTxns: [nearby[i], nearby[j]] });
          usedDbIds.add(nearby[i].id);
          usedDbIds.add(nearby[j].id);
          usedMissingIdx.add(si);
          found = true;
          break outer;
        }
      }
    }
  }

  return {
    groups,
    remainingMissing: missing.filter((_, i) => !usedMissingIdx.has(i)),
    remainingOnly: onlyInApp.filter((d) => !usedDbIds.has(d.id)),
  };
}

// Same as findPreAuthPairs but searches in-app split children (is_split=true).
// Handles cases where MoneyApp UI splits produce only child rows with no parent.
function findSplitChildGroups(
  missing: Match[],
  splitChildren: DbTxn[],
  padding: number,
): { groups: PreAuthGroup[]; remainingMissing: Match[] } {
  const usedChildIds = new Set<string>();
  const usedMissingIdx = new Set<number>();
  const groups: PreAuthGroup[] = [];

  for (let si = 0; si < missing.length; si++) {
    const s = missing[si].statement;
    const target = Math.abs(s.amount);

    const nearby = splitChildren.filter(
      (d) =>
        !usedChildIds.has(d.id) &&
        Math.sign(d.amount) === Math.sign(s.amount) && // split children share the line's direction
        dateDiffDays(s.date, d.date) <= padding + 1,
    );

    let found = false;
    outer: for (let i = 0; i < nearby.length && !found; i++) {
      for (let j = i + 1; j < nearby.length && !found; j++) {
        const sum = Math.abs(nearby[i].amount) + Math.abs(nearby[j].amount);
        if (Math.abs(sum - target) < 0.02) {
          groups.push({ statement: s, dbTxns: [nearby[i], nearby[j]] });
          usedChildIds.add(nearby[i].id);
          usedChildIds.add(nearby[j].id);
          usedMissingIdx.add(si);
          found = true;
          break outer;
        }
      }
    }
  }

  return {
    groups,
    remainingMissing: missing.filter((_, i) => !usedMissingIdx.has(i)),
  };
}

// Detects "only in app" DB rows that are likely Simplifi split halves of an
// already-matched statement transaction. Simplifi split children keep the same
// payee as the parent and are always smaller in amount — but clearOrphanSplits()
// strips their is_split flag at import time, leaving no metadata to identify them.
function findLikelySplitHalves(
  remainingOnly: DbTxn[],
  matched: Match[],
  padding: number,
): { splitCandidates: SplitCandidate[]; genuineOnly: DbTxn[] } {
  const usedDbIds = new Set<string>();
  const splitCandidates: SplitCandidate[] = [];

  for (const d of remainingOnly) {
    // A row carrying its own bank reference (Conf#/Confirmation#/ID:) is a
    // distinct real transaction — a manual split child has no bank fingerprint.
    // This alone kills the classic false pairing where a $5,000 "Zelle from RYAN
    // VAZQUEZ Conf# …" gets guessed as a split-half of unrelated small Zelles
    // that merely share the "Zelle payment from" boilerplate.
    if (extractBankReference(d.payee)) continue;

    const dAmt = Math.abs(d.amount);
    let best: { stmt: StatementTxn; score: number } | null = null;

    for (const m of matched) {
      if (Math.sign(d.amount) !== Math.sign(m.statement.amount)) continue; // a split half shares the parent's direction
      const sAmt = Math.abs(m.statement.amount);
      if (dAmt >= sAmt) continue;
      const days = dateDiffDays(d.date, m.statement.date);
      if (days > padding) continue;
      const ps = payeeScore(d.payee ?? "", m.statement.payee);
      if (ps < 0.15) continue;
      const score = ps * 100 - days * 5;
      if (!best || score > best.score) best = { stmt: m.statement, score };
    }

    if (best) {
      splitCandidates.push({ db: d, matchedStatement: best.stmt });
      usedDbIds.add(d.id);
    }
  }

  return {
    splitCandidates,
    genuineOnly: remainingOnly.filter((d) => !usedDbIds.has(d.id)),
  };
}

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// Transaction amount styled like the Transactions page: credits (money in)
// green with a leading "+", debits (money out) plain black.
function AmountText({ amount, className = "" }: { amount: number; className?: string }) {
  const positive = amount > 0;
  return (
    <span className={`tabular-nums ${positive ? "text-pos" : "text-foreground"} ${className}`.trim()}>
      {positive ? "+" : ""}${fmt(Math.abs(amount))}
    </span>
  );
}

// Where to open an in-app transaction for editing. Personal opens the detail
// modal via a query param on the transactions list; business has a dedicated
// per-transaction route. Both open in a new tab so the reconcile view is kept.
function txnHref(mode: "personal" | "business", id: string): string {
  return mode === "business"
    ? `/business/transactions/${id}`
    : `/personal/transactions?txId=${id}`;
}

// A reconcile row backed by a real MoneyApp transaction: a select checkbox, a
// clickable description/date that opens the transaction in a new tab, and an
// amount (or a custom `right` slot, e.g. the two amounts of a mismatch).
function DbTxnLine({
  id,
  payee,
  date,
  amount,
  mode,
  selected,
  onToggle,
  badge,
  extra,
  right,
}: {
  id: string;
  payee: string | null;
  date: string;
  amount: number;
  mode: "personal" | "business";
  selected: boolean;
  onToggle: () => void;
  badge?: React.ReactNode;
  extra?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <li className="py-2 flex items-center gap-2 text-xs">
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        className="w-3.5 h-3.5 rounded border-ring cursor-pointer shrink-0 accent-[var(--accent)]"
        aria-label="Select transaction"
      />
      <a
        href={txnHref(mode, id)}
        target="_blank"
        rel="noopener noreferrer"
        className="min-w-0 flex-1 group"
        title="Open in MoneyApp (new tab)"
      >
        <p className="font-medium text-foreground truncate group-hover:text-foreground group-hover:underline">
          {payee || "—"}
        </p>
        <div className="flex items-center gap-1.5 mt-0.5">
          <p className="text-faint">{fmtDate(date)}</p>
          {extra}
        </div>
      </a>
      <div className="flex items-center gap-2 shrink-0">
        {right ?? (
          <>
            <AmountText amount={amount} className="font-semibold" />
            {badge}
          </>
        )}
      </div>
    </li>
  );
}

// Derive a date range from the statement's own transactions (earliest →
// latest). Used as a fallback when the file has no explicit "statement period"
// text — e.g. a plain CSV export — so the date pickers pre-fill instead of
// landing on today's date for both ends.
function periodFromTxns(txns: StatementTxn[]): { from: string | null; to: string | null } {
  const dates = txns.map((t) => t.date).filter(Boolean).sort();
  if (dates.length === 0) return { from: null, to: null };
  return { from: dates[0], to: dates[dates.length - 1] };
}

// Generic words to ignore when matching a statement to an account by name.
const ACCT_STOP = new Set([
  "bank", "card", "credit", "account", "statement", "the", "and", "for", "llc", "inc", "co",
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
]);

// Best-effort guess of which account a statement belongs to, scored across
// several signals so it works even in the business chart where accounts carry
// no Plaid mask:
//   • Issuer brand — the detected institution ("American Express") matched
//     against each account name via INSTITUTION_RULES, so it lands on an
//     "Amex Business Card" even though they share no literal word.
//   • Last-4 — a strong match when the account's mask (column OR embedded in its
//     name, e.g. "Business Platinum ••••2003") equals the statement's; a penalty
//     when the account clearly names a DIFFERENT card, which separates two cards
//     from the same issuer.
//   • Account-specific tokens — leftover words like "BOA"/"Montier"/"Lennon"
//     that a brand regex won't catch.
//   • Account type — nudges a credit-card statement toward a card account.
// Returns an account id only when there's a single clear winner — better to
// leave the picker blank than to mis-suggest.
function guessAccountId(
  opts: AccountOption[],
  input: { accountMask: string | null; fileName?: string | null; institution?: string | null; statementType?: string | null },
): string | null {
  const type = (input.statementType ?? "").toLowerCase();
  const stmtMask = input.accountMask?.match(/\d{4}/)?.[0] ?? null;
  const hay = `${input.institution ?? ""} ${input.fileName ?? ""}`;

  // Issuer brand of this statement (e.g. "American Express" → its regex), so we
  // can recognize the same brand inside an account's name.
  const brandRe = INSTITUTION_RULES.find(([re]) => re.test(hay))?.[0] ?? null;

  // Account-name-specific words a brand regex won't catch. Drop pure numbers
  // (masks are scored separately) and generic banking words.
  const tokens = hay.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/)
    .filter((t) => t.length >= 3 && !ACCT_STOP.has(t) && !/^\d+$/.test(t));

  let bestId: string | null = null;
  let bestScore = 0;
  let topCount = 0;
  for (const o of opts) {
    const name = o.name;
    const lower = name.toLowerCase();
    let score = 0;

    if (brandRe && brandRe.test(name)) score += 4; // same issuer

    const acctMasks: string[] = name.match(/\d{4}/g) ?? [];
    const acctMask = o.mask?.match(/\d{4}/)?.[0] ?? null;
    if (acctMask) acctMasks.push(acctMask);
    if (stmtMask && acctMasks.length) {
      if (acctMasks.includes(stmtMask)) score += 6;  // exact card
      else score -= 3;                                // names a DIFFERENT card
    }

    for (const t of tokens) if (lower.includes(t)) score += t.length >= 4 ? 2 : 1;

    const at = (o.type ?? "").toLowerCase();
    if (type === "credit_card" && /credit/.test(at)) score += 1;
    if (type === "credit_card" && /(loan|line)/.test(at)) score -= 1;
    if ((type === "loan" || type === "line_of_credit") && /(loan|line)/.test(at)) score += 1;
    if (type === "savings" && /saving/.test(lower)) score += 1;
    if ((type === "loan" || type === "line_of_credit") && /(loan|loc|line of credit)/.test(lower)) score += 1;

    if (score > bestScore) { bestScore = score; bestId = o.id; topCount = 1; }
    else if (score === bestScore) topCount += 1;
  }
  // Need a confident, unambiguous winner (brand- or mask-strength), with no
  // runner-up tied at the top.
  return bestScore >= 4 && topCount === 1 ? bestId : null;
}

export function StatementReconcile({ input, mode = "personal" }: { input: StatementReconcileInput; mode?: "personal" | "business" }) {
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountId, setAccountId] = useState<string>("");
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [loadingTxns, setLoadingTxns] = useState(false);
  const [dbTxns, setDbTxns] = useState<DbTxn[]>([]);
  // Un-booked bank-feed rows for the period (business only) — lets the result
  // separate "truly missing" from "in the feed but not booked".
  const [feedRows, setFeedRows] = useState<FeedRow[]>([]);
  const [hasChecked, setHasChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const derivedPeriod = useMemo(() => periodFromTxns(input.transactions), [input.transactions]);
  const [fromDate, setFromDate] = useState<string>(input.period.from ?? derivedPeriod.from ?? "");
  const [toDate, setToDate] = useState<string>(input.period.to ?? derivedPeriod.to ?? "");
  const [padding, setPadding] = useState(4);

  const supabase = useMemo(() => createClient(), []);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [open]);

  // Fetch userId once when the panel opens.
  useEffect(() => {
    if (!open || userId) return;
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, [open, userId, supabase]);

  // Load accounts when the panel opens.
  useEffect(() => {
    if (!open || accounts.length > 0) return;
    setLoadingAccounts(true);
    setError(null);
    (async () => {
      let opts: AccountOption[] = [];
      if (mode === "business") {
        const { data, error: err } = await supabase
          .from("business_accounts")
          .select("id, path, type, is_active")
          .in("type", ["bank", "credit_card"])
          .eq("is_active", true)
          .order("path", { ascending: true });
        if (err) { setError(err.message); setLoadingAccounts(false); return; }
        opts = (data ?? []).map((r) => ({
          id: String(r.id),
          name: String(r.path ?? ""),
          mask: null,
          type: String(r.type ?? ""),
          isActive: r.is_active as boolean ?? true,
        }));
      } else {
        const { data, error: err } = await supabase
          .from("plaid_accounts")
          .select("id, name, custom_name, mask, type")
          .eq("is_hidden", false)
          .order("name", { ascending: true });
        if (err) { setError(err.message); setLoadingAccounts(false); return; }
        opts = (data ?? []).map((r) => ({
          id: String(r.id),
          name: (r.custom_name as string | null) ?? String(r.name ?? ""),
          mask: (r.mask as string | null) ?? null,
          type: (r.type as string | null) ?? null,
        })).sort((a, b) => a.name.localeCompare(b.name));
      }
      setAccounts(opts);
      // Suggest the account this statement is for — by mask, else by matching
      // the institution/filename against account names.
      const guess = guessAccountId(opts, input);
      if (guess) setAccountId(guess);
      setLoadingAccounts(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, accounts.length, supabase, mode, input.accountMask, input.fileName, input.institution, input.statementType]);

  const selectedAccount = accounts.find((a) => a.id === accountId) ?? null;

  // Monotonic id for each reconcile run. If the account / date range / padding
  // changes mid-fetch and a new run starts, the older run's awaits may resolve
  // LAST and overwrite the newer result (last-write-by-completion). Each run
  // captures its id and bails before every setState once a newer run exists.
  const reconcileSeqRef = useRef(0);

  // Anything that changes WHAT is being checked (account, dates, slack) throws
  // the last Check away: otherwise the old results stay up computed against an
  // empty list, every statement line reads "Missing in app", and "Add all" would
  // write the whole statement into the newly picked account. Bumping the run id
  // also stops a Check still loading for the old choice from landing after.
  const resetCheck = useCallback(() => {
    reconcileSeqRef.current++;
    setHasChecked(false);
    setLoadingTxns(false);
    setDbTxns([]);
    setFeedRows([]);
  }, []);

  // Every "not booked yet" row on the chosen account for the window: pending or
  // excluded rows in the business bank feed, plus Plaid rows in the personal
  // table for cards whose charges land there (minus ones already booked).
  // Only rows from THIS account's Plaid link count — a $50 feed row on some
  // other card used to hide a truly missing $50 here, so it was never offered
  // for Add. No Plaid link, no feed rows: better to show a line as missing
  // than to hide it.
  const loadUnbookedRows = useCallback(
    async (
      accountName: string,
      winFrom: string,
      winTo: string,
      bookedIds: ReadonlySet<string>,
    ): Promise<FeedRow[]> => {
      const maskMatch = accountName.match(/(\d{4})(?!.*\d)/);
      if (!maskMatch) return [];
      const { data: pa } = await supabase
        .from("plaid_accounts")
        .select("id")
        .eq("mask", maskMatch[1]);
      const plaidIds = (pa ?? []).map((r) => String(r.id));
      if (plaidIds.length === 0) return [];
      const [{ data: feed }, { data: ptx }] = await Promise.all([
        fetchAllRows((pFrom, pTo) =>
          supabase
            .from("business_bank_feed")
            .select("date, amount, status, name")
            .in("status", ["pending", "excluded"])
            .in("plaid_account_id", plaidIds)
            .gte("date", winFrom)
            .lte("date", winTo)
            .order("id", { ascending: true })
            .range(pFrom, pTo),
        ),
        fetchAllRows((pFrom, pTo) =>
          supabase
            .from("transactions")
            .select("id, date, payee, amount")
            .in("plaid_account_id", plaidIds)
            .gte("date", winFrom)
            .lte("date", winTo)
            .order("id", { ascending: true })
            .range(pFrom, pTo),
        ),
      ]);
      const out: FeedRow[] = (feed ?? []).map((r) => ({
        date: String(r.date),
        amount: Number(r.amount),
        status: String(r.status) === "excluded" ? "excluded" : "pending",
        name: (r.name as string | null) ?? null,
      }));
      for (const r of ptx ?? []) {
        if (bookedIds.has(String(r.id))) continue;
        out.push({
          date: String(r.date),
          amount: Number(r.amount),
          status: "pending",
          name: (r.payee as string | null) ?? null,
        });
      }
      return out;
    },
    [supabase],
  );

  const runReconcile = useCallback(async () => {
    if (!selectedAccount) return;
    const seq = ++reconcileSeqRef.current;
    const stale = () => reconcileSeqRef.current !== seq;
    setLoadingTxns(true);
    setHasChecked(false);
    setError(null);
    const from = fromDate;
    const to = toDate;
    if (!from || !to) {
      setError("Pick a date range before checking.");
      setLoadingTxns(false);
      return;
    }
    const shiftDate = (iso: string, days: number) => {
      const d = new Date(iso + "T12:00:00");
      d.setDate(d.getDate() + days);
      return d.toISOString().slice(0, 10);
    };

    if (mode === "business") {
      // Business transactions live in business_transaction_lines (by account_path)
      // joined to business_transactions for date/name/amount.
      const { data, error: err } = await fetchAllRows((pFrom, pTo) =>
        supabase
          .from("business_transaction_lines")
          .select("id, account_path, debit, credit, business_transactions!inner(id, date, name, amount, memo)")
          .eq("account_path", selectedAccount.name)
          .gte("business_transactions.date", shiftDate(from, -padding))
          .lte("business_transactions.date", shiftDate(to, padding))
          .order("id", { ascending: true })
          .range(pFrom, pTo),
      );
      if (err) { setError(err.message); setLoadingTxns(false); return; }
      const rows: DbTxn[] = (data ?? []).map((r) => {
        const tx = r.business_transactions as unknown as { id: string; date: string; name: string | null; amount: number; memo: string | null };
        const net = Number(r.debit ?? 0) - Number(r.credit ?? 0);
        // Some booked rows (Amex interest charges, statement credits) save only
        // a memo and leave `name` null — fall back to the memo so the row shows
        // its description instead of a bare "—".
        const label = (tx.name && tx.name.trim()) || (tx.memo && tx.memo.trim()) || null;
        return {
          id: String(tx.id),
          date: String(tx.date),
          payee: label,
          amount: net,
          account: selectedAccount.name,
          created_via: null,
          is_split: false,
          exclusion: false,
          is_split_parent: false,
        };
      });

      // Fallback: some accounts in the business chart are actually personal
      // Plaid accounts (e.g. "BOA Personal ••••5788") whose transactions live in
      // the personal `transactions` table, not the business ledger. When the
      // ledger has nothing for this account, look it up by last-4 and pull its
      // personal transactions so they aren't all reported as "missing in app".
      if (rows.length === 0) {
        const maskMatch = selectedAccount.name.match(/(\d{4})(?!.*\d)/);
        if (maskMatch) {
          const { data: pa } = await supabase
            .from("plaid_accounts")
            .select("id")
            .eq("mask", maskMatch[1]);
          const ids = (pa ?? []).map((r) => String(r.id));
          if (ids.length > 0) {
            const { data: ptx } = await fetchAllRows((pFrom, pTo) =>
              supabase
                .from("transactions")
                .select("id, date, payee, amount, account, created_via, exclusion, is_split_parent, is_split")
                .in("plaid_account_id", ids)
                .gte("date", shiftDate(from, -padding))
                .lte("date", shiftDate(to, padding))
                .order("date", { ascending: true })
                .order("id", { ascending: true })
                .range(pFrom, pTo),
            );
            for (const r of ptx ?? []) {
              rows.push({
                id: String(r.id),
                date: String(r.date),
                payee: (r.payee as string | null) ?? null,
                amount: Number(r.amount),
                account: String(r.account),
                created_via: (r.created_via as string | null) ?? null,
                is_split: Boolean(r.is_split),
                exclusion: Boolean(r.exclusion),
                is_split_parent: Boolean(r.is_split_parent),
                fromPersonal: true,
              });
            }
          }
        }
      }
      if (stale()) return; // a newer run superseded this one — don't clobber it
      setDbTxns(rows);

      // Pull un-booked rows (bank feed, or the personal table for Plaid cards)
      // for the same window. The ledger query above only sees BOOKED charges,
      // so anything still waiting would otherwise show as "missing". Matching
      // these lets us label them "already in your feed" instead.
      const feedItems = await loadUnbookedRows(
        selectedAccount.name,
        shiftDate(from, -padding),
        shiftDate(to, padding),
        new Set(rows.map((r) => r.id)),
      );

      if (stale()) return;
      setFeedRows(feedItems);
    } else {
      if (stale()) return;
      setFeedRows([]);
      const plaidTxPage = (isSplit: boolean) => (pFrom: number, pTo: number) =>
        supabase
          .from("transactions")
          .select("id, date, payee, amount, account, created_via, exclusion, is_split_parent")
          .eq("plaid_account_id", selectedAccount.id)
          .eq("is_split", isSplit)
          .gte("date", shiftDate(from, -padding))
          .lte("date", shiftDate(to, padding))
          .order("date", { ascending: true })
          .order("id", { ascending: true })
          .range(pFrom, pTo);

      const [mainRes, splitRes] = await Promise.all([
        fetchAllRows(plaidTxPage(false)),
        fetchAllRows(plaidTxPage(true)),
      ]);
      if (stale()) return;
      if (mainRes.error) { setError(mainRes.error.message); setLoadingTxns(false); return; }
      const toRow = (r: Record<string, unknown>, isSplit: boolean): DbTxn => ({
        id: String(r.id),
        date: String(r.date),
        payee: (r.payee as string | null) ?? null,
        amount: Number(r.amount),
        account: String(r.account),
        created_via: (r.created_via as string | null) ?? null,
        is_split: isSplit,
        exclusion: Boolean(r.exclusion),
        is_split_parent: Boolean(r.is_split_parent),
      });
      const plaidRows = [
        ...(mainRes.data ?? []).map((r) => toRow(r as Record<string, unknown>, false)),
        ...(splitRes.data ?? []).map((r) => toRow(r as Record<string, unknown>, true)),
      ];

      // Also pull statement-import rows for this card. Those land in the same
      // `transactions` table with the SAME account name (e.g. "Platinum Card®")
      // but no plaid_account_id, so the Plaid-keyed queries above miss them and
      // they get wrongly reported as "missing in app" (and an Add-all would then
      // duplicate them). Key off the account name(s) the Plaid rows already use,
      // falling back to the selected account's label when there are no Plaid rows.
      const acctNames = Array.from(
        new Set([...plaidRows.map((r) => r.account), selectedAccount.name].filter(Boolean)),
      );
      let importRows: DbTxn[] = [];
      if (acctNames.length > 0) {
        const { data: imp, error: impErr } = await fetchAllRows((pFrom, pTo) =>
          supabase
            .from("transactions")
            .select("id, date, payee, amount, account, created_via, exclusion, is_split_parent, is_split")
            .is("plaid_account_id", null)
            .in("account", acctNames)
            .gte("date", shiftDate(from, -padding))
            .lte("date", shiftDate(to, padding))
            .order("date", { ascending: true })
            .order("id", { ascending: true })
            .range(pFrom, pTo),
        );
        if (stale()) return;
        // Unread, these rows would all show as "Missing in app" and "Add all"
        // would add them a second time.
        if (impErr) { setError(`Couldn't load the imported rows: ${impErr.message}. Try Check again.`); setLoadingTxns(false); return; }
        importRows = (imp ?? []).map((r) => toRow(r as Record<string, unknown>, Boolean((r as Record<string, unknown>).is_split)));
      }

      // De-dupe by id: a row could in principle be returned by more than one of
      // the queries above (Plaid-keyed vs account-name import). Without this, a
      // single transaction would render twice in the "only in app" lists.
      const mergedById = new Map<string, DbTxn>();
      for (const r of [...plaidRows, ...importRows]) if (!mergedById.has(r.id)) mergedById.set(r.id, r);
      setDbTxns([...mergedById.values()]);
    }
    if (stale()) return;
    setHasChecked(true);
    setLoadingTxns(false);
  }, [supabase, selectedAccount, fromDate, toDate, mode, padding, loadUnbookedRows]);


  // Refetch just the un-booked feed rows for the current window. Called after an
  // Add so the summary counts ("Missing in app" / "in feed") and the buckets
  // reflect the newly-added rows immediately — Add doesn't re-run the full
  // reconcile, so without this the row shows ✓ while the counter still says it's
  // missing until a manual re-Check. Business mode only (personal has no feed).
  const refreshFeed = useCallback(async () => {
    if (mode !== "business" || !fromDate || !toDate || !selectedAccount) return;
    const shift = (iso: string, days: number) => {
      const d = new Date(iso + "T12:00:00");
      d.setDate(d.getDate() + days);
      return d.toISOString().slice(0, 10);
    };
    setFeedRows(
      await loadUnbookedRows(
        selectedAccount.name,
        shift(fromDate, -padding),
        shift(toDate, padding),
        new Set(dbTxns.map((r) => r.id)),
      ),
    );
  }, [mode, fromDate, toDate, padding, selectedAccount, dbTxns, loadUnbookedRows]);

  const result = useMemo(() => {
    if (!hasChecked || loadingTxns) return null;
    // Only reconcile statement lines that fall inside the selected date window.
    // input.transactions can aggregate EVERY statement for the account (so the
    // "Expand to full account history" button can check them all at once). The
    // app-side query (dbTxns) is already date-filtered to [from,to]±padding, so
    // without this matching filter, checking a single month would compare that
    // month's ~30 app transactions against the account's THOUSANDS of statement
    // lines and report nearly all of them as "missing".
    // Multi-account statement (Kinecta): keep only the section that matches the
    // account being reconciled so the loan section's lines don't show as
    // "missing" here and get filed under savings.
    const scoped = restrictToAccountSection(input.transactions, selectedAccount?.name);
    const stmtInRange = scoped.filter(
      (t) => (!fromDate || t.date >= fromDate) && (!toDate || t.date <= toDate),
    );
    // Reconcile against non-split rows only — split children go to pair detection below.
    return reconcile(stmtInRange, dbTxns.filter((d) => !d.is_split), padding);
  }, [dbTxns, loadingTxns, hasChecked, input.transactions, padding, fromDate, toDate, selectedAccount?.name]);

  // Persist a reconciliation run so the Statement Analyzer can show per-account
  // history (when reconciled, what matched/was missing). Upserts one row per
  // (account, statement period); re-checking the same statement updates it.
  const writeSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (!result || !selectedAccount || !userId) return;
    const matched = result.matches.filter((m) => m.reason === "matched").length;
    const mismatch = result.matches.filter((m) => m.reason === "amount-mismatch").length;
    const missing = result.matches.filter((m) => m.reason === "missing-in-app");
    const onlyInApp = result.onlyInApp.length;
    const from = fromDate || "1900-01-01";
    const to = toDate || "1900-01-01";
    const sig = `${selectedAccount.id}|${from}|${to}|${matched}|${mismatch}|${missing.length}|${onlyInApp}`;
    if (writeSigRef.current === sig) return;
    writeSigRef.current = sig;
    const mask = selectedAccount.name.match(/(\d{4})(?!.*\d)/)?.[1] ?? input.accountMask ?? null;
    const details = {
      missing: missing.slice(0, 200).map((m) => ({ date: m.statement.date, payee: m.statement.payee, amount: m.statement.amount })),
      matched: result.matches
        .filter((m) => m.reason !== "missing-in-app")
        .slice(0, 200)
        .map((m) => ({ date: m.statement.date, payee: m.statement.payee, amount: m.statement.amount, reason: m.reason })),
    };
    void supabase.from("reconciliation_runs").upsert(
      {
        user_id: userId,
        scope: mode,
        account_key: selectedAccount.id,
        account_label: selectedAccount.name,
        account_mask: mask,
        statement_from: from,
        statement_to: to,
        statement_file: input.fileName ?? null,
        matched_count: matched,
        mismatch_count: mismatch,
        missing_count: missing.length,
        only_in_app_count: onlyInApp,
        details,
        reconciled_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,account_key,statement_from,statement_to" },
    ).then(({ error: runErr }) => {
      // Not saved: forget the signature so the next Check tries again.
      if (runErr) {
        console.warn("reconciliation run not saved:", runErr.message);
        if (writeSigRef.current === sig) writeSigRef.current = null;
      }
    });
  }, [result, selectedAccount, userId, fromDate, toDate, mode, input.accountMask, input.fileName, supabase]);

  if (!open) {
    return (
      <div className="px-5 py-4 border-t border-border">
        <button
          onClick={() => setOpen(true)}
          className="w-full px-4 py-2.5 rounded-xl bg-surface hover:bg-surface text-sm font-semibold text-foreground transition-colors"
        >
          Reconcile with MoneyApp →
        </button>
      </div>
    );
  }

  return (
    <div ref={panelRef} className="px-5 py-4 border-t border-border space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-muted uppercase tracking-wide">
          Reconcile with MoneyApp
        </p>
        <button
          onClick={() => setOpen(false)}
          className="text-xs text-faint hover:text-muted"
        >
          Close
        </button>
      </div>

      {/* Date range */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <label className="block text-xs font-medium text-muted">Statement date range</label>
          {input.fullAccountDateRange && (
            <button
              type="button"
              onClick={() => { setFromDate(input.fullAccountDateRange!.from); setToDate(input.fullAccountDateRange!.to); resetCheck(); }}
              className="text-[11px] text-faint hover:text-muted underline"
            >
              Expand to full account history ({input.fullAccountDateRange.from} → {input.fullAccountDateRange.to})
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => { setFromDate(e.target.value); resetCheck(); }}
            className="flex-1 px-3 py-2 rounded-lg border border-border text-sm text-foreground"
          />
          <span className="text-xs text-faint">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => { setToDate(e.target.value); resetCheck(); }}
            className="flex-1 px-3 py-2 rounded-lg border border-border text-sm text-foreground"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted">Posting tolerance:</span>
          {[1, 2, 3, 4].map((d) => (
            <button
              key={d}
              onClick={() => { setPadding(d); resetCheck(); }}
              className={`px-2 py-0.5 rounded text-xs font-medium transition-colors ${
                padding === d
                  ? "bg-inverted text-white"
                  : "bg-surface text-muted hover:bg-surface"
              }`}
            >
              ±{d}d
            </button>
          ))}
        </div>
      </div>

      {/* Account picker */}
      <div className="space-y-2">
        <label className="block text-xs font-medium text-muted">
          Which account is this statement for?
          {input.accountMask && (
            <span className="ml-2 text-faint">
              (statement says ••••{input.accountMask})
            </span>
          )}
        </label>
        {loadingAccounts ? (
          <p className="text-sm text-faint">Loading accounts…</p>
        ) : (
          <div className="flex gap-2">
            <select
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                resetCheck();
              }}
              className="flex-1 px-3 py-2 rounded-lg border border-border text-sm"
            >
              <option value="">Pick an account…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.mask ? ` (••••${a.mask})` : ""}
                  {a.isActive === false ? " (inactive)" : ""}
                </option>
              ))}
            </select>
            <button
              onClick={runReconcile}
              disabled={!accountId || loadingTxns}
              className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 disabled:bg-surface disabled:text-faint text-white text-sm font-semibold transition-colors"
            >
              {loadingTxns ? "Checking…" : "Check"}
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="px-4 py-3 bg-neg/10 border border-neg/30 rounded-xl text-sm text-neg">
          {error}
        </div>
      )}

      {/* Results */}
      {result && (
        <ReconcileResults
          result={result}
          splitChildDbTxns={dbTxns.filter((d) => d.is_split)}
          feedRows={feedRows}
          accountName={selectedAccount?.name ?? ""}
          accountId={accountId}
          mode={mode}
          supabase={supabase}
          userId={userId}
          padding={padding}
          fromDate={fromDate}
          toDate={toDate}
          summaryAdjustments={input.summaryAdjustments}
          onFeedRefresh={refreshFeed}
        />
      )}
    </div>
  );
}

type FilterKey = "matched" | "mismatch" | "missing" | "only" | null;

function ReconcileResults({
  result,
  splitChildDbTxns,
  feedRows,
  accountName,
  accountId,
  mode,
  supabase,
  userId,
  padding,
  fromDate,
  toDate,
  summaryAdjustments,
  onFeedRefresh,
}: {
  result: { matches: Match[]; onlyInApp: DbTxn[] };
  splitChildDbTxns: DbTxn[];
  feedRows: FeedRow[];
  accountName: string;
  accountId: string;
  mode: "personal" | "business";
  supabase: ReturnType<typeof createClient>;
  userId: string | null;
  padding: number;
  fromDate: string;
  toDate: string;
  summaryAdjustments?: StatementSummaryAdjustment[];
  onFeedRefresh: () => Promise<void>;
}) {
  const [added, setAdded] = useState<Set<number>>(new Set());
  // Rows the server skipped because the charge is already in the feed (Plaid
  // already delivered it). Tracked separately so we don't falsely show a green
  // "added ✓" on something we didn't actually insert.
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  // Surfaced when an Add fails — previously failures were swallowed silently
  // (the button just flashed "Adding…" and reset), so the user had no idea why
  // nothing happened.
  const [addError, setAddError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterKey>(null);

  // ── Bulk select / edit of in-app transactions ──────────────────────────────
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Optimistic override of exclusion so toggled rows update without re-checking.
  const [exclusionOverride, setExclusionOverride] = useState<Record<string, boolean>>({});
  // Ids deleted this session, so they drop out of the lists without re-checking.
  const [deletedIds, setDeletedIds] = useState<Set<string>>(new Set());
  const [categories, setCategories] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<string | null>(null);

  // Personal categories for the "Categorize…" dropdown. (Business categorization
  // is journal-line based — too involved for inline bulk — so we link out there.)
  useEffect(() => {
    if (mode !== "personal") return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("custom_categories")
        .select("name")
        .order("name", { ascending: true });
      if (!cancelled) setCategories((data ?? []).map((r) => r.name as string));
    })();
    return () => { cancelled = true; };
  }, [mode, supabase]);

  function toggleFilter(key: FilterKey) {
    setActiveFilter((prev) => (prev === key ? null : key));
  }

  function toggleSelect(id: string) {
    setBulkMsg(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // In Business mode some rows come from the personal table (a personal bank
  // link in the business chart). Bulk actions sent those ids to
  // business_transactions, changed nothing, and still said "N done".
  const personalIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of result.matches) if (m.db?.fromPersonal) ids.add(m.db.id);
    for (const d of result.onlyInApp) if (d.fromPersonal) ids.add(d.id);
    for (const d of splitChildDbTxns) if (d.fromPersonal) ids.add(d.id);
    return ids;
  }, [result, splitChildDbTxns]);
  function byTable(ids: string[]): { table: "business_transactions" | "transactions"; ids: string[] }[] {
    if (mode !== "business") return [{ table: "transactions", ids }];
    const personal = ids.filter((id) => personalIds.has(id));
    const business = ids.filter((id) => !personalIds.has(id));
    return [
      ...(business.length ? [{ table: "business_transactions" as const, ids: business }] : []),
      ...(personal.length ? [{ table: "transactions" as const, ids: personal }] : []),
    ];
  }

  async function bulkSetExclusion(value: boolean) {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      for (const group of byTable(ids)) {
        let q = supabase.from(group.table).update({ exclusion: value }).in("id", group.ids);
        if (userId) q = q.eq("user_id", userId);
        const { error } = await q;
        if (error) { setBulkMsg(error.message); return; }
      }
      setExclusionOverride((prev) => {
        const next = { ...prev };
        for (const id of ids) next[id] = value;
        return next;
      });
      setBulkMsg(`${ids.length} ${value ? "excluded from" : "included in"} reports`);
      setSelected(new Set());
    } finally {
      setBulkBusy(false);
    }
  }

  async function bulkSetCategory(category: string) {
    const ids = [...selected];
    if (ids.length === 0 || !category) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      let q = supabase.from("transactions").update({ category }).in("id", ids);
      if (userId) q = q.eq("user_id", userId);
      const { error } = await q;
      if (error) { setBulkMsg(error.message); return; }
      setBulkMsg(`${ids.length} set to “${category}”`);
      setSelected(new Set());
    } finally {
      setBulkBusy(false);
    }
  }

  // Flag the selected rows for later review (sets the `flagged` column, which
  // exists on both transaction tables). Reversible — re-flagging is harmless.
  async function bulkSetFlag(value: boolean) {
    const ids = [...selected];
    if (ids.length === 0) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      for (const group of byTable(ids)) {
        let q = supabase.from(group.table).update({ flagged: value }).in("id", group.ids);
        if (userId) q = q.eq("user_id", userId);
        const { error } = await q;
        if (error) { setBulkMsg(error.message); return; }
      }
      setBulkMsg(`${ids.length} ${value ? "flagged" : "unflagged"}`);
      setSelected(new Set());
    } finally {
      setBulkBusy(false);
    }
  }

  // Permanently delete the selected rows from MoneyApp. Irreversible, so it
  // confirms first. Scoped to the signed-in user; deleted ids are filtered out
  // of the lists immediately.
  async function bulkDelete() {
    const ids = [...selected];
    if (ids.length === 0) return;
    const ok = window.confirm(
      `Permanently delete ${ids.length} transaction${ids.length === 1 ? "" : "s"} from MoneyApp? This can’t be undone.`,
    );
    if (!ok) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      // Personal rows go through the server action so the split guard applies —
      // a raw delete here could still remove one leg of a split and silently
      // drop its amount from every total.
      for (const group of byTable(ids)) {
        if (group.table === "transactions") {
          const res = await bulkDeleteTransactions(group.ids);
          if (res.error) { setBulkMsg(res.error); return; }
        } else {
          let q = supabase.from("business_transactions").delete().in("id", group.ids);
          if (userId) q = q.eq("user_id", userId);
          const { error } = await q;
          if (error) { setBulkMsg(error.message); return; }
        }
      }
      setDeletedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next;
      });
      setBulkMsg(`${ids.length} deleted`);
      setSelected(new Set());
    } finally {
      setBulkBusy(false);
    }
  }

  const matched = result.matches.filter((m) => m.reason === "matched");
  const mismatched = result.matches.filter((m) => m.reason === "amount-mismatch");
  const allMissing = result.matches.filter((m) => m.reason === "missing-in-app");

  // Statement transactions that matched a DB row which is marked exclusion=true
  // AND is NOT a split parent. Split parents are intentionally excluded (their
  // children are what's tracked); we only want to surface accidental exclusions
  // like the QB ghost or a misfire from the Simplifi CSV import.
  const excludedMatches = useMemo(
    () =>
      matched.filter((m) => {
        if (!m.db || m.db.is_split_parent) return false;
        const excluded = exclusionOverride[m.db.id] ?? m.db.exclusion;
        return excluded === true;
      }),
    [matched, exclusionOverride],
  );

  const { groups: preAuthGroups, remainingMissing: afterPreAuth, remainingOnly } =
    useMemo(() => findPreAuthPairs(allMissing, result.onlyInApp, padding), [allMissing, result.onlyInApp, padding]);

  const { groups: splitChildGroups, remainingMissing: missing } = useMemo(
    () => findSplitChildGroups(afterPreAuth, splitChildDbTxns, padding),
    [afterPreAuth, splitChildDbTxns, padding],
  );

  const { splitCandidates, genuineOnly } = useMemo(
    () => findLikelySplitHalves(remainingOnly, matched, padding),
    [remainingOnly, matched, padding],
  );

  // "Only in app" rows whose amount matches a statement summary-only amount
  // (interest, fees, credits/adjustments) within that statement's period (±
  // tolerance). These aren't real discrepancies — the bank just reports them in
  // the summary box, not as dated line-items. Each summary amount explains at
  // most one row.
  const { explainedById, explainedRows } = useMemo(() => {
    const byId = new Map<string, string>();
    const rows: DbTxn[] = [];
    const adjustments = (summaryAdjustments ?? []).map((a) => ({ ...a, used: false }));
    if (adjustments.length === 0) return { explainedById: byId, explainedRows: rows };
    const DAY = 86400000;
    for (const d of genuineOnly) {
      if (deletedIds.has(d.id)) continue;
      const amt = Math.abs(d.amount);
      // Parse as local noon (matching dateDiffDays and the rest of this file);
      // bare "YYYY-MM-DD" via new Date() is UTC midnight, which shifts to the
      // prior local day in US timezones and can push a period-edge interest/fee
      // row just outside the window so it shows as a discrepancy instead of
      // being explained.
      const t = new Date(d.date + "T12:00:00").getTime();
      const hit = adjustments.find((a) => {
        if (a.used) return false;
        if (Math.abs(a.amount - amt) >= 0.005) return false;
        const lo = a.from ? new Date(a.from + "T12:00:00").getTime() - padding * DAY : -Infinity;
        const hi = a.to ? new Date(a.to + "T12:00:00").getTime() + padding * DAY : Infinity;
        return t >= lo && t <= hi;
      });
      if (hit) { hit.used = true; byId.set(d.id, hit.label); rows.push(d); }
    }
    return { explainedById: byId, explainedRows: rows };
  }, [genuineOnly, summaryAdjustments, padding, deletedIds]);

  // Rows within the user's exact date range are the ones worth investigating.
  // Rows outside it are just padding artifacts (the DB fetch extends ±Nd to
  // catch posting-date drift, so they exist in the DB but aren't on this statement).
  // Explained rows are pulled out into their own section, not counted as discrepancies.
  const inRangeOnly = genuineOnly.filter((d) => d.date >= fromDate && d.date <= toDate && !deletedIds.has(d.id) && !explainedById.has(d.id));
  const edgeOnly    = genuineOnly.filter((d) => (d.date < fromDate || d.date > toDate) && !deletedIds.has(d.id) && !explainedById.has(d.id));

  // Split the "missing" list into two real buckets:
  //  • inFeed       — the charge is already sitting in the business bank feed
  //                   (pending or excluded), just not categorized into the books
  //                   yet. Adding it would duplicate; the fix is to categorize it.
  //  • trulyMissing — not in the books AND not in the feed → genuinely absent,
  //                   so the "Add" button is the right tool.
  // Matched by absolute amount + date (±padding), the same way reconcile matches,
  // and each feed row is claimed at most once. (feedRows is empty in personal
  // mode, so every missing line falls through to trulyMissing — unchanged.)
  const feedStatusByIdx = useMemo(() => {
    const map = new Map<number, "pending" | "excluded">();
    if (feedRows.length === 0) return map;
    const used = new Set<number>();
    missing.forEach((m, i) => {
      const s = m.statement;
      // Best candidate: payee overlap first, then the closest date. A same-
      // amount row a few days off with nothing in common is a different charge,
      // so it needs the payee to agree; within a day the amount alone will do.
      let best: { k: number; score: number } | null = null;
      for (let k = 0; k < feedRows.length; k++) {
        if (used.has(k)) continue;
        const f = feedRows[k];
        if (Math.sign(f.amount) !== Math.sign(s.amount)) continue;
        if (Math.abs(Math.abs(f.amount) - Math.abs(s.amount)) > 0.005) continue;
        const days = dateDiffDays(s.date, f.date);
        if (days > padding) continue;
        const payee = payeeScore(s.payee, f.name ?? "");
        if (payee <= 0 && days > 1) continue;
        const score = payee * 20 - days;
        if (!best || score > best.score) best = { k, score };
      }
      if (best) {
        used.add(best.k);
        map.set(i, feedRows[best.k].status);
      }
    });
    return map;
  }, [missing, feedRows, padding]);

  // A row added/skipped THIS session shows up in feedRows after onFeedRefresh,
  // which would otherwise reclassify it into the "already in your bank feed"
  // section and overwrite its green "✓ added" feedback. Keep such rows in the
  // trulyMissing bucket so the ✓ stands; only never-touched rows fall to inFeed.
  const settledIdx = (i: number) => added.has(i) || skipped.has(i);
  const trulyMissingIdx = missing.map((_, i) => i).filter((i) => settledIdx(i) || !feedStatusByIdx.has(i));
  const inFeedIdx = missing.map((_, i) => i).filter((i) => !settledIdx(i) && feedStatusByIdx.has(i));

  async function addTransactions(indices: number[]) {
    if (indices.length === 0) return;
    if (!userId || !accountId) {
      setAddError("Pick an account above before adding.");
      return;
    }
    setAdding(true);
    setAddError(null);

    // Business mode: push to the business bank feed (pending, un-reviewed) via
    // an API route that dedups against existing feed rows and tags each row so
    // a later Plaid sync supersedes it cleanly. The personal `transactions`
    // table is the wrong target for business statements.
    if (mode === "business") {
      const payload = indices.map((i) => {
        const s = missing[i].statement;
        return { date: s.date, payee: s.payee, amount: s.amount };
      });
      try {
        const res = await fetch("/api/business/statement-import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountPath: accountName, transactions: payload }),
        });
        const json = (await res.json().catch(() => null)) as
          | { results?: ("added" | "skipped" | "invalid")[]; error?: string }
          | null;
        if (!res.ok) {
          setAddError(json?.error ? `Couldn't add: ${json.error}` : `Couldn't add (server error ${res.status}).`);
          return;
        }
        const results = json?.results;
        if (results && results.length === indices.length) {
          // Mark each row by what the server actually did with it.
          const newAdded = indices.filter((_, k) => results[k] === "added");
          const newSkipped = indices.filter((_, k) => results[k] === "skipped");
          setAdded((prev) => new Set([...prev, ...newAdded]));
          setSkipped((prev) => new Set([...prev, ...newSkipped]));
        } else {
          // Older/unknown response shape — fall back to marking all as added.
          setAdded((prev) => new Set([...prev, ...indices]));
        }
        // The added rows now live in the bank feed. Refetch it so the summary
        // counts ("Missing in app" / "in feed") and the buckets update right
        // away — otherwise the row shows ✓ while the top counter still says it's
        // missing until a manual re-Check (looks like the Add didn't take).
        await onFeedRefresh();
      } catch (e) {
        setAddError(e instanceof Error ? `Couldn't add: ${e.message}` : "Couldn't add — network error.");
      } finally {
        setAdding(false);
      }
      return;
    }

    // Two REAL same-day, same-amount statement lines hash identically
    // (statementSourceHash ignores the payee), so ON CONFLICT DO NOTHING
    // would silently drop the second while the UI checkmarked both. Each line
    // takes the lowest suffix (":1", ":2"…) not already in the app — the same
    // as the business statement import. Counting only this click used to make
    // the second of two lines impossible to add once the first was in.
    const taken = new Set<string>();
    const bases = [...new Set(indices.map((i) => statementSourceHash(accountName, missing[i].statement.date, missing[i].statement.amount)))];
    for (const base of bases) {
      const { data: existing, error: exErr } = await supabase
        .from("transactions")
        .select("source_hash")
        .eq("user_id", userId)
        .like("source_hash", `${base}%`);
      if (exErr) {
        setAddError(`Couldn't add: ${exErr.message}`);
        setAdding(false);
        return;
      }
      for (const r of existing ?? []) {
        const h = String(r.source_hash);
        if (h === base || h.startsWith(`${base}:`)) taken.add(h);
      }
    }
    const rows = indices.map((i) => {
      const s = missing[i].statement;
      // App and parser share the same sign convention: positive = money in,
      // negative = money out. The earlier code negated `s.amount` based on a
      // mistaken claim that the app stored charges as positive — but Plaid
      // sync (lib/plaid-sync.ts) writes credit-card charges as NEGATIVE, and
      // the rest of the personal overview treats negative as spending
      // everywhere. Pass the parser's amount through unchanged so a $30
      // charge lands as -30 and a $290 autopay credit lands as +290.
      const amount = s.amount;
      // A balance transfer between your own cards ("BAL TRAN TO CAPITAL ONE") is
      // money-movement, not spending. Tag it "Transfer" so personal reports never
      // count it as an expense (isTransferCategory matches /^transfer/i), and mark
      // it un-reviewed so it's flagged for audit — Chris can rename it to the
      // specific destination card (e.g. "Transfer:Capital One"). Non-transfer rows
      // keep the existing behavior (uncategorized, default reviewed).
      const isBT = isBalanceTransferPayee(s.payee);
      const baseHash = statementSourceHash(accountName, s.date, amount);
      let occ = 0;
      while (taken.has(occ === 0 ? baseHash : `${baseHash}:${occ}`)) occ++;
      taken.add(occ === 0 ? baseHash : `${baseHash}:${occ}`);
      return {
        user_id: userId,
        date: s.date,
        payee: s.payee,
        amount,
        account: accountName,
        plaid_account_id: accountId,
        status: "Cleared",
        ...(isBT ? { category: "Transfer", reviewed: false } : {}),
        source_hash: occ === 0 ? baseHash : `${baseHash}:${occ}`,
      };
    });
    const { data: insertedRows, error } = await supabase
      .from("transactions")
      .upsert(rows, { onConflict: "user_id,source_hash", ignoreDuplicates: true })
      .select("source_hash");
    if (error) {
      setAddError(`Couldn't add: ${error.message}`);
    } else {
      // With ignoreDuplicates, .select() returns only rows that actually
      // inserted — only checkmark those, and say so if any were dropped.
      const landed = new Set((insertedRows ?? []).map((r) => r.source_hash as string));
      const okIndices = indices.filter((_, k) => landed.has(rows[k].source_hash));
      setAdded((prev) => new Set([...prev, ...okIndices]));
      const dropped = indices.length - okIndices.length;
      if (dropped > 0) {
        setAddError(
          `${dropped} row${dropped !== 1 ? "s were" : " was"} already in the app (same account, date, and amount) and skipped.`,
        );
      }
    }
    setAdding(false);
  }

  if (
    result.matches.length === 0 &&
    result.onlyInApp.length === 0
  ) {
    return (
      <div className="px-4 py-3 bg-surface border border-border rounded-xl text-sm text-muted">
        No transactions found in the app for this account in this period.
      </div>
    );
  }

  const showMatched  = activeFilter === null || activeFilter === "matched";
  const showMismatch = activeFilter === null || activeFilter === "mismatch";
  const showMissing  = activeFilter === null || activeFilter === "missing";
  const showOnly     = activeFilter === null || activeFilter === "only";

  // Every in-app transaction currently rendered that can be bulk-edited.
  const selectableIds = [...new Set<string>([
    ...excludedMatches.map((m) => m.db!.id),
    ...(activeFilter === "matched" ? matched.map((m) => m.db!.id) : []),
    ...(showMismatch ? mismatched.map((m) => m.db?.id).filter((x): x is string => !!x) : []),
    ...(showOnly ? inRangeOnly.map((d) => d.id) : []),
    ...(showOnly ? edgeOnly.map((d) => d.id) : []),
  ])];
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));

  return (
    <div className="space-y-3">
      {/* Summary tiles — click to filter */}
      <div className="grid grid-cols-4 gap-2">
        <ResultTile
          label="Matched"
          count={matched.length}
          color="text-pos"
          sub={excludedMatches.length > 0 ? `${excludedMatches.length} excluded` : undefined}
          active={activeFilter === "matched"}
          onClick={() => toggleFilter("matched")}
        />
        <ResultTile label="Mismatch" count={mismatched.length} color="text-warn" active={activeFilter === "mismatch"} onClick={() => toggleFilter("mismatch")} />
        <ResultTile
          label="Missing in app"
          count={trulyMissingIdx.length}
          color={trulyMissingIdx.length === 0 ? "text-pos" : "text-neg"}
          sub={(() => {
            const parts: string[] = [];
            if (inFeedIdx.length > 0) parts.push(`${inFeedIdx.length} in feed`);
            const pairs = preAuthGroups.length + splitChildGroups.length;
            if (pairs > 0) parts.push(`+${pairs} split pairs`);
            return parts.length > 0 ? parts.join(" · ") : undefined;
          })()}
          active={activeFilter === "missing"}
          onClick={() => toggleFilter("missing")}
        />
        <ResultTile
          label="Only in app"
          count={inRangeOnly.length}
          color={inRangeOnly.length === 0 ? "text-pos" : "text-muted"}
          sub={(() => {
            const parts: string[] = [];
            if (splitCandidates.length > 0) parts.push(`+${splitCandidates.length} splits`);
            if (explainedRows.length > 0) parts.push(`+${explainedRows.length} explained`);
            if (edgeOnly.length > 0) parts.push(`+${edgeOnly.length} edge`);
            return parts.length > 0 ? parts.join(" · ") : undefined;
          })()}
          active={activeFilter === "only"}
          onClick={() => toggleFilter("only")}
        />
      </div>
      {activeFilter && (
        <p className="text-[10px] text-faint text-center">Showing {activeFilter} only — click tile again to clear</p>
      )}

      {/* Select-all for bulk editing of in-app rows */}
      {selectableIds.length > 0 && (
        <div className="flex items-center justify-between px-1">
          <button
            onClick={() =>
              setSelected((prev) => {
                if (allSelected) {
                  const next = new Set(prev);
                  selectableIds.forEach((id) => next.delete(id));
                  return next;
                }
                return new Set([...prev, ...selectableIds]);
              })
            }
            className="text-[11px] font-medium text-muted hover:text-foreground"
          >
            {allSelected ? "Clear selection" : `Select all editable (${selectableIds.length})`}
          </button>
          {selected.size > 0 && (
            <span className="text-[11px] text-faint">{selected.size} selected</span>
          )}
        </div>
      )}
      {bulkMsg && (
        <p className="text-[11px] text-pos text-center font-medium">{bulkMsg}</p>
      )}

      {/* Excluded-match warning — always visible when present */}
      {excludedMatches.length > 0 && (
        <DetailsSection
          title={`${excludedMatches.length} matched — but hidden from your reports`}
          color="amber"
          action={<span className="text-[10px] text-warn font-normal">on statement + in app, but marked Excluded</span>}
        >
          {excludedMatches.map((m) => (
            <DbTxnLine
              key={m.db!.id}
              id={m.db!.id}
              payee={m.statement.payee}
              date={m.statement.date}
              amount={m.statement.amount}
              mode={mode}
              selected={selected.has(m.db!.id)}
              onToggle={() => toggleSelect(m.db!.id)}
              badge={<span className="text-[9px] bg-warn/10 text-warn px-1 py-0.5 rounded font-medium">Excluded</span>}
            />
          ))}
          <li className="py-2 text-[10px] text-faint">
            If these were excluded intentionally (e.g. tracked in QuickBooks), ignore this. Otherwise tick them and hit <span className="font-medium">Include</span> below, or click one to open it.
          </li>
        </DetailsSection>
      )}

      {/* Mismatch details */}
      {mismatched.length > 0 && showMismatch && (
        <DetailsSection title="Amount mismatches" color="amber">
          {mismatched.map((m) => (
            <DbTxnLine
              key={m.db!.id}
              id={m.db!.id}
              payee={m.statement.payee}
              date={m.statement.date}
              amount={m.statement.amount}
              mode={mode}
              selected={selected.has(m.db!.id)}
              onToggle={() => toggleSelect(m.db!.id)}
              right={
                <div className="text-right">
                  <p className="text-foreground">Statement: ${fmt(Math.abs(m.statement.amount))}</p>
                  <p className="text-faint">App: ${fmt(Math.abs(m.db!.amount))}</p>
                </div>
              }
            />
          ))}
        </DetailsSection>
      )}

      {/* On statement, already in your bank feed (business) — not booked yet.
          These need categorizing, NOT adding (adding would duplicate). */}
      {inFeedIdx.length > 0 && showMissing && (
        <DetailsSection
          title="On statement, already in your bank feed"
          color="slate"
          action={<span className="text-[10px] text-muted font-normal">not booked yet — categorize in Bank Feed</span>}
        >
          {inFeedIdx.map((i) => {
            const m = missing[i];
            const st = feedStatusByIdx.get(i);
            return (
              <li key={i} className="py-2 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground truncate">{m.statement.payee}</p>
                  <p className="text-faint">{fmtDate(m.statement.date)}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <AmountText amount={m.statement.amount} className="font-semibold" />
                  {st === "excluded" ? (
                    <span
                      className="text-[9px] bg-warn/10 text-warn px-1 py-0.5 rounded font-medium"
                      title="In your bank feed but marked Excluded — un-exclude it, then categorize"
                    >
                      excluded
                    </span>
                  ) : (
                    <span
                      className="text-[9px] bg-teal-100 text-teal-700 px-1 py-0.5 rounded font-medium"
                      title="In your bank feed, waiting to be categorized"
                    >
                      in feed
                    </span>
                  )}
                </div>
              </li>
            );
          })}
          <li className="py-2 text-[10px] text-faint">
            These are already in MoneyApp — open <span className="font-medium">Business → Bank Feed</span> to categorize them
            (un-exclude the amber ones first). Don&apos;t use Add — it would create duplicates.
          </li>
        </DetailsSection>
      )}

      {/* On statement, truly missing — not in the books AND not in the feed.
          The Add button is the right tool here. */}
      {trulyMissingIdx.length > 0 && showMissing && (
        <DetailsSection
          title="On statement, missing from MoneyApp"
          color="red"
          action={(() => {
            const resolvedCount = trulyMissingIdx.filter((i) => added.has(i) || skipped.has(i)).length;
            if (resolvedCount < trulyMissingIdx.length) {
              return (
                <button
                  onClick={() =>
                    addTransactions(trulyMissingIdx.filter((i) => !added.has(i) && !skipped.has(i)))
                  }
                  disabled={adding}
                  className="text-[10px] font-semibold text-neg hover:text-neg disabled:opacity-50 px-2 py-0.5 rounded border border-neg/30 hover:bg-neg/10 transition-colors"
                >
                  {adding ? "Adding…" : `Add all (${trulyMissingIdx.length - resolvedCount})`}
                </button>
              );
            }
            // Everything resolved — tell the truth about added vs. already-present.
            return (
              <span className="text-[10px] font-semibold text-pos">
                {skipped.size > 0
                  ? `${added.size} added · ${skipped.size} already in feed`
                  : "All added ✓"}
              </span>
            );
          })()}
        >
          {addError && (
            <li className="py-2 text-[11px] text-neg font-medium">{addError}</li>
          )}
          {trulyMissingIdx.map((i) => {
            const m = missing[i];
            return (
              <li key={i} className="py-2 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-foreground truncate">{m.statement.payee}</p>
                  <p className="text-faint">{fmtDate(m.statement.date)}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <AmountText amount={m.statement.amount} className="font-semibold" />
                  {added.has(i) ? (
                    <span className="text-pos font-bold" title="Added to your bank feed">✓</span>
                  ) : skipped.has(i) ? (
                    <span
                      className="text-[9px] bg-surface text-muted px-1 py-0.5 rounded font-medium"
                      title="Already in your bank feed — nothing to add"
                    >
                      in feed
                    </span>
                  ) : (
                    <button
                      onClick={() => addTransactions([i])}
                      disabled={adding}
                      className="w-5 h-5 rounded-full bg-neg/10 hover:bg-red-200 text-neg font-bold flex items-center justify-center disabled:opacity-40 transition-colors"
                      title="Add to MoneyApp"
                    >
                      +
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </DetailsSection>
      )}

      {/* Pre-auth / split charge pairs — always visible, no filter */}
      {(preAuthGroups.length > 0 || splitChildGroups.length > 0) && (
        <DetailsSection
          title={`Possible split charges (${preAuthGroups.length + splitChildGroups.length})`}
          color="violet"
          action={<span className="text-[10px] text-violet-700 font-normal">2+ app txns sum to 1 statement charge</span>}
        >
          {[...preAuthGroups, ...splitChildGroups].map((g, i) => (
            <li key={i} className="py-2 space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-medium text-foreground truncate">{g.statement.payee}</p>
                <p className="text-violet-700 font-semibold shrink-0">${fmt(Math.abs(g.statement.amount))} on statement</p>
              </div>
              {g.dbTxns.map((d) => (
                <div key={d.id} className="flex items-center justify-between pl-3 border-l-2 border-violet-500/40">
                  <a href={txnHref(mode, d.id)} target="_blank" rel="noopener noreferrer" className="text-muted truncate hover:text-foreground hover:underline" title="Open in MoneyApp (new tab)">{d.payee || "—"} · {fmtDate(d.date)}</a>
                  <p className="text-muted shrink-0">${fmt(Math.abs(d.amount))}</p>
                </div>
              ))}
            </li>
          ))}
        </DetailsSection>
      )}

      {/* Likely split halves — always visible, no filter */}
      {splitCandidates.length > 0 && (
        <DetailsSection
          title={`Likely split halves (${splitCandidates.length})`}
          color="purple"
          action={<span className="text-[10px] text-purple-700 font-normal">partial amounts of matched charges</span>}
        >
          {splitCandidates.map((sc, i) => (
            <li key={i} className="py-2 space-y-1 text-xs">
              <div className="flex items-center justify-between">
                <p className="font-medium text-foreground truncate">{sc.matchedStatement.payee}</p>
                <p className="text-purple-700 font-semibold shrink-0">${fmt(Math.abs(sc.matchedStatement.amount))} on statement</p>
              </div>
              <div className="flex items-center justify-between pl-3 border-l-2 border-purple-500/40">
                <a href={txnHref(mode, sc.db.id)} target="_blank" rel="noopener noreferrer" className="text-muted truncate hover:text-foreground hover:underline" title="Open in MoneyApp (new tab)">{sc.db.payee || "—"} · {fmtDate(sc.db.date)}</a>
                <div className="flex items-center gap-1.5 shrink-0">
                  <p className="text-muted">${fmt(Math.abs(sc.db.amount))}</p>
                  <SourceBadge via={sc.db.created_via} />
                </div>
              </div>
            </li>
          ))}
        </DetailsSection>
      )}

      {/* Only in app — within the statement date range, genuinely unexplained */}
      {inRangeOnly.length > 0 && showOnly && (
        <DetailsSection title={`In app, not on statement (${inRangeOnly.length})`} color="slate">
          {inRangeOnly.map((d) => (
            <DbTxnLine
              key={d.id}
              id={d.id}
              payee={d.payee}
              date={d.date}
              amount={d.amount}
              mode={mode}
              selected={selected.has(d.id)}
              onToggle={() => toggleSelect(d.id)}
              extra={<SourceBadge via={d.created_via} />}
            />
          ))}
        </DetailsSection>
      )}

      {/* Explained by statement summary — interest/fees/credits the bank reports
          in the summary box (not as dated line-items), matched by amount + period. */}
      {explainedRows.length > 0 && showOnly && (
        <DetailsSection
          title={`Explained by statement summary (${explainedRows.length})`}
          color="slate"
          action={<span className="text-[10px] text-faint font-normal">matched to summary interest/fees/credits — not a discrepancy</span>}
          startClosed
        >
          {explainedRows.map((d) => (
            <DbTxnLine
              key={d.id}
              id={d.id}
              payee={d.payee}
              date={d.date}
              amount={d.amount}
              mode={mode}
              selected={selected.has(d.id)}
              onToggle={() => toggleSelect(d.id)}
              extra={<span className="text-[10px] text-faint">{explainedById.get(d.id)}</span>}
            />
          ))}
        </DetailsSection>
      )}

      {/* Edge rows — outside date range, pulled in by the tolerance padding */}
      {edgeOnly.length > 0 && showOnly && (
        <DetailsSection
          title={`Outside your date range (${edgeOnly.length})`}
          color="slate"
          action={<span className="text-[10px] text-faint font-normal">fetched by ±{padding}d tolerance — not on this statement</span>}
          startClosed
        >
          {edgeOnly.map((d) => (
            <DbTxnLine
              key={d.id}
              id={d.id}
              payee={d.payee}
              date={d.date}
              amount={d.amount}
              mode={mode}
              selected={selected.has(d.id)}
              onToggle={() => toggleSelect(d.id)}
              extra={<SourceBadge via={d.created_via} />}
            />
          ))}
        </DetailsSection>
      )}

      {/* Matched — shown last, collapsed by default; click to expand */}
      {matched.length > 0 && showMatched && (
        <DetailsSection
          title={`Matched (${matched.length})`}
          color="slate"
          action={
            excludedMatches.length > 0
              ? <span className="text-[10px] text-warn font-normal">{excludedMatches.length} excluded</span>
              : <span className="text-[10px] text-pos font-normal">all good ✓</span>
          }
          startClosed
        >
          {matched.map((m) => (
            <DbTxnLine
              key={m.db!.id}
              id={m.db!.id}
              payee={m.statement.payee}
              date={m.statement.date}
              amount={m.statement.amount}
              mode={mode}
              selected={selected.has(m.db!.id)}
              onToggle={() => toggleSelect(m.db!.id)}
            />
          ))}
        </DetailsSection>
      )}

      {/* Floating bulk-edit bar — appears once any in-app row is ticked */}
      {selected.size > 0 && (
        <div className="fixed bottom-[calc(var(--tab-bar-h)_+_1rem)] left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center justify-center gap-2 px-4 py-2.5 rounded-2xl bg-inverted text-white shadow-2xl max-w-[calc(100vw-2rem)]">
          <span className="text-xs font-semibold">{selected.size} selected</span>
          <div className="ml-auto flex items-center gap-1.5">
            <button
              onClick={() => bulkSetExclusion(false)}
              disabled={bulkBusy}
              className="px-2.5 py-1 rounded-lg bg-surface hover:bg-surface text-xs font-semibold disabled:opacity-40 transition-colors"
              title="Include these in your reports/budget"
            >
              Include
            </button>
            <button
              onClick={() => bulkSetExclusion(true)}
              disabled={bulkBusy}
              className="px-2.5 py-1 rounded-lg bg-surface hover:bg-surface text-xs font-semibold disabled:opacity-40 transition-colors"
              title="Exclude these from your reports/budget"
            >
              Exclude
            </button>
            {mode === "personal" && (
              <select
                value=""
                disabled={bulkBusy || categories.length === 0}
                onChange={(e) => { const v = e.target.value; e.target.value = ""; if (v) bulkSetCategory(v); }}
                className="px-2 py-1 rounded-lg bg-card text-foreground text-xs font-medium disabled:opacity-40 cursor-pointer max-w-[140px]"
                title="Set a category on the selected transactions"
              >
                <option value="">Categorize…</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}
            <button
              onClick={() => bulkSetFlag(true)}
              disabled={bulkBusy}
              className="px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-800 text-xs font-semibold disabled:opacity-40 transition-colors"
              title="Flag these for review"
            >
              ⚑ Flag
            </button>
            <button
              onClick={() => bulkDelete()}
              disabled={bulkBusy}
              className="px-2.5 py-1 rounded-lg bg-red-500/80 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-40 transition-colors"
              title="Permanently delete these from MoneyApp"
            >
              Delete
            </button>
            <button
              onClick={() => setSelected(new Set())}
              disabled={bulkBusy}
              className="px-2 py-1 rounded-lg hover:bg-surface text-xs text-white/70 hover:text-white disabled:opacity-40 transition-colors"
              title="Clear selection"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SourceBadge({ via }: { via: string | null }) {
  if (!via || via === "plaid") return null;
  const map: Record<string, { label: string; cls: string }> = {
    csv:    { label: "CSV",    cls: "bg-accent/10 text-accent" },
    split:  { label: "Split",  cls: "bg-purple-50 text-purple-700" },
    manual: { label: "Manual", cls: "bg-warn/10 text-warn" },
    stmt:   { label: "Stmt",   cls: "bg-teal-50 text-teal-700" },
  };
  const key = Object.keys(map).find((k) => via.startsWith(k));
  if (!key) return <span className="px-1 py-0.5 rounded text-[9px] font-medium bg-surface text-muted">{via}</span>;
  const { label, cls } = map[key];
  return <span className={`px-1 py-0.5 rounded text-[9px] font-medium ${cls}`}>{label}</span>;
}

function ResultTile({ label, count, color, sub, active, onClick }: { label: string; count: number; color: string; sub?: string; active?: boolean; onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-xl border p-3 text-center w-full transition-colors ${active ? "border-ring bg-surface ring-1 ring-ring" : "border-border hover:border-ring hover:bg-surface"}`}
    >
      <p className={`text-2xl font-bold ${color}`}>{count}</p>
      {sub && <p className="text-[9px] text-faint font-medium">{sub}</p>}
      <p className="text-[10px] text-muted uppercase tracking-wide mt-0.5">
        {label}
      </p>
    </button>
  );
}

function DetailsSection({
  title,
  color,
  action,
  startClosed,
  children,
}: {
  title: string;
  color: "amber" | "red" | "slate" | "violet" | "purple";
  action?: React.ReactNode;
  startClosed?: boolean;
  children: React.ReactNode;
}) {
  const colors: Record<string, string> = {
    amber: "border-warn/30 bg-warn/10",
    red: "border-neg/30 bg-neg/10",
    slate: "border-border bg-surface",
    violet: "border-violet-500/30 bg-violet-500/10",
    purple: "border-purple-500/30 bg-purple-500/10",
  };
  return (
    <details className={`rounded-xl border ${colors[color]} px-3 py-2`} open={!startClosed}>
      <summary className="text-xs font-semibold text-foreground cursor-pointer flex items-center justify-between">
        <span>{title}</span>
        {action && <span onClick={(e) => e.preventDefault()}>{action}</span>}
      </summary>
      <ul className="mt-1 divide-y divide-border">{children}</ul>
    </details>
  );
}