// Recorded interest for a date range, decided month by month, shared by
// /personal and lib/personal-totals.ts (Global's Total).
//
// Per account and month the recorded figure is the larger of the debt_history
// interest and the matched interest transactions — they describe the same
// charge, so adding them double-counts. A statement's `__ytd_snapshot__` row
// (cumulative interest, dated Jan 1) covers January through the statement's
// month: it only adds what the months it covers don't already show, and those
// months never get an estimate. Deciding per month keeps a year's figure equal
// to the sum of its months.

import { YTD_SNAPSHOT_NOTE } from "@/lib/debt";
import { issuerKey } from "@/lib/credit-account-match";

export type InterestHistoryRow = {
  account_id: string;
  date: string;
  interest_charged: number;
  balance?: number | null;
  note: string | null;
};

/** An interest transaction already tied to its debt account; amount positive. */
export type MatchedInterestTx = { accountId: string; date: string; amount: number };

export type AccountPeriodInterest = {
  /** Recorded interest in the range. */
  interest: number;
  /** The part with no transaction row behind it (history / snapshot only). */
  historyOnly: number;
  /** In-range day spans with nothing recorded — the only days an estimate may cover. */
  unrecordedSpans: Array<{ start: string; end: string }>;
};

/** Principal is the balance going down, never interest — even under "Debt & Interest:…". */
export const isPrincipalCategory = (category: string | null | undefined) =>
  !!category && /\bprincipal\b/i.test(category);

const INTEREST_TXN_RE = /\b(interest|finance\s*charge)\b/i;
// Plaid's catch-all "Debt & Interest" category (and its parent segment) holds
// payments as well as charges, so the word "interest" there proves nothing —
// only a leaf like "Debt & Interest:Loan Interest" counts.
const GENERIC_DEBT_CATEGORY_RE = /^\s*debt\s*&\s*interest\s*(:|$)/i;

/** True when a transaction's payee or category says it is an interest / finance charge. */
export const isInterestChargeTxn = (t: { payee?: string | null; category?: string | null }) => {
  if (isPrincipalCategory(t.category)) return false;
  if (INTEREST_TXN_RE.test(t.payee ?? "")) return true;
  const leaf = (t.category ?? "").replace(GENERIC_DEBT_CATEGORY_RE, "");
  return INTEREST_TXN_RE.test(leaf);
};

const pad2 = (n: number) => String(n).padStart(2, "0");
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${pad2(new Date(y, m, 0).getDate())}`;
};
const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${pad2(m + 1)}`;
};
/**
 * Months a loan payment dated `date` pays for: its own, plus any that ended
 * ≤35 days before it (interest is paid in arrears — Jan's lands ~Feb 2).
 */
export function monthsCoveredByPayment(date: string): string[] {
  const paidOn = Date.parse(date + "T00:00:00Z");
  const months = [date.slice(0, 7)];
  for (let m = date.slice(0, 7), back = 1; back < 3; back++) {
    const [y, mo] = m.split("-").map(Number);
    m = mo === 1 ? `${y - 1}-12` : `${y}-${pad2(mo - 1)}`;
    if (paidOn > Date.parse(monthEnd(m) + "T00:00:00Z") + 35 * 86400000) break;
    months.push(m);
  }
  return months;
}
/** Sentinel for a squashed name two accounts share — never a real id, so a
 * lookup that lands on it is treated as "no confident match" and the account
 * falls back to its estimate rather than being handed someone else's charge. */
const AMBIGUOUS = "\u0000ambiguous";
const normalizeAccName = (s: string) =>
  s.toLowerCase().replace(/[®™]/g, "").replace(/\s*[•·*]+\d{4}\s*$/g, "")
    .replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();

export type InterestMatchTx = {
  category: string | null;
  payee: string | null;
  account: string | null;
  plaid_account_id?: string | null;
};

/**
 * Which debt account an interest charge belongs to. One matcher for /personal
 * and lib/personal-totals.ts, so both screens tie a charge to the same loan.
 * `debtAccountIdByPlaidAccountId` maps a transaction's plaid_account_id to the
 * linked debt account.
 */
export function makeInterestAccountMatcher(
  accounts: Array<{ id: string; name: string }>,
  debtAccountIdByPlaidAccountId?: Map<string, string>,
): (t: InterestMatchTx) => string | undefined {
  const accountIds = new Set(accounts.map((a) => a.id));
  const debtByNorm = new Map<string, string>();
  // Space-squashed too, so a payee writing "KEYBANK N.A." still finds the
  // account stored as "Key Bank Preferred LOC".
  const debtBySquash = new Map<string, string>();
  for (const acc of accounts) {
    const n = normalizeAccName(acc.name);
    if (n.length < 4) continue;
    if (!debtByNorm.has(n)) debtByNorm.set(n, acc.id);
    const sq = n.replace(/\s+/g, "");
    // Only when unambiguous — two accounts squashing to the same string
    // would otherwise silently pick whichever was inserted first.
    if (debtBySquash.has(sq)) debtBySquash.set(sq, AMBIGUOUS);
    else debtBySquash.set(sq, acc.id);
  }

  // Which debt account does this interest charge belong to? In priority
  // order, most explicit first — the old version only ever looked at the
  // transaction's own account and payee, which meant:
  //   - a payment made FROM one account TOWARD a different loan (Chris pays
  //     his father's loan with the Amex) was filed under the Amex, or
  //   - nothing matched at all and the account fell back to an APR/12
  //     ESTIMATE even though the real charge was sitting right there
  //     ($3,065 of real interest in 2026 YTD).
  return (t: InterestMatchTx): string | undefined => {
    // 1. The category names the loan. Most explicit: it is Chris saying
    //    what this payment was FOR, which beats where it happened to post
    //    from. Segment-wise so "Private Loans:Fathers Loan:Interest" hits
    //    "Fathers Loan" without the whole string having to match.
    for (const seg of (t.category ?? "").split(":")) {
      const n = normalizeAccName(seg);
      if (n.length < 4) continue;
      const hit = debtByNorm.get(n) ?? debtBySquash.get(n.replace(/\s+/g, ""));
      if (hit && hit !== AMBIGUOUS) return hit;
    }
    // 2. The account it posted to, by ID. A card's own finance charge posts
    //    to that card, and the ID link is exact where names drift
    //    ("PLATINUM CARD ...9983" vs "Wells Fargo Card ...9983",
    //    "Preferred Credit Line" vs "Key Bank Preferred LOC").
    const linked = t.plaid_account_id
      ? debtAccountIdByPlaidAccountId?.get(String(t.plaid_account_id).replace(/^manual:/, ""))
      : undefined;
    if (linked && accountIds.has(linked)) return linked;
    // 3. The payee names the loan.
    const payeeNorm = normalizeAccName(t.payee ?? "");
    if (payeeNorm.length > 0) {
      for (const [normName, accId] of debtByNorm) {
        // Word-boundary, not bare substring: "amex" must not swallow
        // "AMEX Platinum Card®" out of an unrelated payee.
        if (new RegExp(`\\b${normName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(payeeNorm)) return accId;
      }
      const payeeSquash = payeeNorm.replace(/\s+/g, "");
      for (const [sq, accId] of debtBySquash) {
        if (accId !== AMBIGUOUS && sq.length >= 6 && payeeSquash.includes(sq)) return accId;
      }
    }
    // 4. Last resort — the transaction's own account name, the only test
    //    the original had. Kept so nothing that matched before stops.
    const txNorm = normalizeAccName(t.account ?? "");
    if (txNorm.length > 0) {
      for (const [normName, accId] of debtByNorm) {
        if (txNorm === normName || txNorm.includes(normName) || normName.includes(txNorm)) return accId;
      }
    }
    // 5. Lender alias, for a renamed lender ("[Interest] Berkshire Bank
    //    HELOC" / "BEACON BANK & TR" → Beacon HELOC).
    const keys = [t.payee ? issuerKey(t.payee) : null, t.account ? issuerKey(t.account) : null];
    return accounts.find((a) => {
      const k = issuerKey(a.name);
      return !!k && keys.includes(k);
    })?.id;
  };
}

const dayCount = (start: string, end: string) =>
  Math.round((Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / 86400000) + 1;

/**
 * `matchedLoadedFrom` / `matchedLoadedTo` bound the dates `matchedTxs` covers
 * (null = unbounded). A snapshot's months are compared against their
 * transactions only when all of them were loaded; otherwise the snapshot just
 * marks its months as recorded.
 */
export function periodInterestByAccount({
  accountIds,
  history,
  matchedTxs,
  start,
  end,
  matchedLoadedFrom,
  matchedLoadedTo = null,
}: {
  accountIds: Iterable<string>;
  history: InterestHistoryRow[];
  matchedTxs: MatchedInterestTx[];
  start: string | null;
  end: string | null;
  matchedLoadedFrom: string | null;
  matchedLoadedTo?: string | null;
}): Map<string, AccountPeriodInterest> {
  const inRange = (d: string) => (!start || d >= start) && (!end || d <= end);
  const result = new Map<string, AccountPeriodInterest>();

  for (const accId of accountIds) {
    const rows = history.filter((h) => h.account_id === accId);
    const txs = matchedTxs.filter((t) => t.accountId === accId);

    // month → { hist, txn } over ALL dates, and the in-range slice of each.
    const all = new Map<string, { hist: number; txn: number }>();
    const ranged = new Map<string, { hist: number; txn: number }>();
    const add = (m: Map<string, { hist: number; txn: number }>, month: string, k: "hist" | "txn", v: number) => {
      const e = m.get(month) ?? { hist: 0, txn: 0 };
      e[k] += v;
      m.set(month, e);
    };
    for (const h of rows) {
      if (h.note === YTD_SNAPSHOT_NOTE || !(h.interest_charged > 0)) continue;
      add(all, h.date.slice(0, 7), "hist", h.interest_charged);
      if (inRange(h.date)) add(ranged, h.date.slice(0, 7), "hist", h.interest_charged);
    }
    for (const t of txs) {
      add(all, t.date.slice(0, 7), "txn", t.amount);
      if (inRange(t.date)) add(ranged, t.date.slice(0, 7), "txn", t.amount);
    }

    let interest = 0;
    let historyOnly = 0;
    const recordedMonths = new Set<string>();
    for (const [month, e] of ranged) {
      const v = Math.max(e.hist, e.txn);
      if (v <= 0) continue;
      interest += v;
      historyOnly += Math.max(0, v - e.txn);
      recordedMonths.add(month);
    }

    // Snapshots, one per year (MAX: re-applied statements repeat the row).
    const byYear = new Map<string, { amount: number; balance: number | null }>();
    for (const h of rows) {
      if (h.note !== YTD_SNAPSHOT_NOTE) continue;
      const y = h.date.slice(0, 4);
      const prev = byYear.get(y);
      if (!prev || h.interest_charged > prev.amount) byYear.set(y, { amount: h.interest_charged, balance: h.balance ?? null });
    }
    for (const [year, snap] of byYear) {
      // The statement's own history row carries the same balance the snapshot
      // was stamped with; its month is how far the cumulative figure reaches.
      let found: string | null = null;
      for (const h of rows) {
        if (h.note === YTD_SNAPSHOT_NOTE || !h.date.startsWith(year) || snap.balance == null || h.balance == null) continue;
        if (Math.abs(h.balance - snap.balance) < 0.01 && (!found || h.date.slice(0, 7) > found)) found = h.date.slice(0, 7);
      }
      const through = found ?? `${year}-01`;
      const covered: string[] = [];
      for (let m = `${year}-01`; m <= through; m = nextMonth(m)) covered.push(m);
      for (const m of covered) {
        if ((!end || m + "-01" <= end) && (!start || monthEnd(m) >= start)) recordedMonths.add(m);
      }
      // Can't tell what the snapshot adds without every month it covers.
      if (
        (matchedLoadedFrom && matchedLoadedFrom > `${year}-01-01`) ||
        (matchedLoadedTo && matchedLoadedTo < monthEnd(through))
      ) continue;
      // No statement row to date it: only trust it when nothing else that year
      // is recorded, or it would re-add months the transactions already show.
      if (!found && [...all.keys()].some((m) => m.startsWith(year))) continue;
      const recordedCovered = covered.reduce((s, m) => {
        const e = all.get(m);
        return s + (e ? Math.max(e.hist, e.txn) : 0);
      }, 0);
      const remainder = Math.max(0, snap.amount - recordedCovered);
      if (remainder <= 0) continue;
      // Spread over the covered months by day, so any range gets its share.
      const coveredDays = dayCount(`${year}-01-01`, monthEnd(through));
      const lo = !start || start < `${year}-01-01` ? `${year}-01-01` : start;
      const hi = !end || end > monthEnd(through) ? monthEnd(through) : end;
      if (lo > hi) continue;
      const share = remainder * (dayCount(lo, hi) / coveredDays);
      interest += share;
      historyOnly += share;
    }

    const unrecordedSpans: Array<{ start: string; end: string }> = [];
    if (start && end) {
      for (let m = start.slice(0, 7); m <= end.slice(0, 7); m = nextMonth(m)) {
        if (recordedMonths.has(m)) continue;
        const s = m + "-01" < start ? start : m + "-01";
        const e = monthEnd(m) > end ? end : monthEnd(m);
        unrecordedSpans.push({ start: s, end: e });
      }
    }
    result.set(accId, { interest, historyOnly, unrecordedSpans });
  }
  return result;
}
