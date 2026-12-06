/**
 * "Has anything about my bills changed?"
 *
 * Bill Pay is a list Chris keeps by hand, but the cards and banks behind it
 * are on live feeds. This reads the last few months of money going out and
 * compares it with the list, looking for five things:
 *
 *   • new      — something charging every month that isn't on Bill Pay yet
 *   • amount   — a bill that now costs a different amount
 *   • day      — an autopay bill that now comes out on a different day
 *   • account  — a bill that now comes out of a different card or bank
 *   • stopped  — a bill that used to show up and hasn't for two months
 *
 * Nothing here changes a bill. Each finding is a suggestion the page shows
 * with a Yes / No; "No" is remembered (see BILL_SCAN_DISMISS_PREFIX) so the
 * same suggestion doesn't come back.
 *
 * Deliberately quiet. A wrong suggestion costs a tap; a page that cries wolf
 * every month gets ignored. So every rule wants two months of agreement, or one
 * month against a steady history, before it speaks — see each rule below.
 *
 * Pure: no database access. `lib/bill-change-scan-load.ts` feeds it.
 */

import { addDaysISO, normalizePayee } from "@/lib/cashflow";
import {
  FEED_STOPWORDS,
  feedNameMatches,
  matchBillsToLedger,
  MATCH_DAYS_LATE,
  normalizeAccountName,
  type BillCandidate,
  type LedgerRow,
} from "@/lib/bill-ledger-match";

/** How many months back the scan looks, counting this one. */
export const SCAN_MONTHS = 5;

/** A bill as the scan needs it. Inactive (deleted) bills are passed too. */
export type ScanBill = {
  id: string;
  scope: "personal" | "business";
  payee_name: string;
  amount: number;
  due_day_of_month: number;
  autopay: boolean;
  pay_from_account: string | null;
  source_recurring_key: string | null;
  active: boolean;
  /** YYYY-MM-DD — a bill added last week can't have "stopped". */
  created_on: string | null;
};

/** One month's Bill Pay row, for "was it paid some other way?" */
export type ScanPayment = {
  bill_id: string;
  year: number;
  month: number;
  status: "paid" | "submitted" | "unpaid" | "skipped";
};

/** A posting the scan quotes back as evidence. */
export type ScanSeen = { date: string; amount: number; account: string | null; name: string | null };

type Base = {
  /** Stable id for this exact suggestion — what "No" is remembered under. */
  key: string;
  scope: "personal" | "business";
  /** Most recent first. */
  seen: ScanSeen[];
};

export type BillSuggestion =
  | (Base & {
      kind: "new";
      name: string;
      amount: number;
      due_day: number;
      /** Display name of the card/bank it comes out of, when known. */
      account: string | null;
      /** Account owner (personal profiles), for the person tabs. */
      owner: string | null;
    })
  | (Base & { kind: "amount"; bill_id: string; payee: string; from: number; to: number })
  | (Base & { kind: "day"; bill_id: string; payee: string; from: number; to: number })
  | (Base & { kind: "account"; bill_id: string; payee: string; from: string | null; to: string })
  | (Base & { kind: "stopped"; bill_id: string; payee: string; last_seen: string; amount: number });

/** A ledger row plus what the scan needs to know about it. */
export type ScanLedgerRow = LedgerRow & {
  /** True for moves between your own accounts — never a bill. */
  isTransfer?: boolean;
  /**
   * A split payment shows up as the whole (parent) and its parts (children,
   * "[Principal] …", "[Interest] …"). Bills are matched against the parts,
   * the same as Bill Pay's own matcher; "new" looks at the whole, so a loan
   * payment is suggested at its real size and not as its principal slice.
   */
  splitParent?: boolean;
  splitChild?: boolean;
};

export type ScanInput = {
  scope: "personal" | "business";
  today: string;
  /** Every bill of this scope (active and deleted). */
  bills: ScanBill[];
  /** Bills of the OTHER scope — a charge already billed there isn't "new" here. */
  otherBills: ScanBill[];
  payments: ScanPayment[];
  /** Money out, covering at least the last {@link SCAN_MONTHS} months. */
  ledger: ScanLedgerRow[];
  /** Canonical account key → the name Bill Pay shows ("Business Platinum Card®"). */
  accountName: Map<string, string>;
  /** Normalized account name → canonical key (see normalizeAccountName). */
  accountKeyByName: Map<string, string>;
  /** Canonical account key → owner ("chris", "jamie", …), personal only. */
  accountOwner?: Map<string, string>;
  /** Payees X'd on the Recurring page, normalized. Never suggested as new. */
  excludedPayees: Set<string>;
  /** Suggestion keys the user already said "No" to. */
  dismissed: Set<string>;
};

// ─── small helpers ─────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");

function clampDay(year: number, month: number, day: number): number {
  const last = new Date(year, month, 0).getDate();
  return Math.min(Math.max(day, 1), last);
}

function ymShift(year: number, month: number, by: number): { y: number; m: number } {
  const idx = year * 12 + (month - 1) + by;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round(
    (Date.UTC(ay ?? 0, (am ?? 1) - 1, ad ?? 1) - Date.UTC(by ?? 0, (bm ?? 1) - 1, bd ?? 1)) / 86_400_000,
  );
}

/** Same money, give or take rounding: 50¢ or half a percent. */
function sameAmount(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.5, 0.005 * Math.max(Math.abs(a), Math.abs(b)));
}

const cents = (n: number) => Math.round(Math.abs(n) * 100);

function keyLabel(key: string | null): string | null {
  if (!key) return null;
  const i = key.indexOf("|");
  return i === -1 ? key : key.slice(i + 1);
}

function median(ns: number[]): number {
  const s = [...ns].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** What "No" is stored under. Exported so the page and the action agree. */
export const BILL_SCAN_DISMISS_PREFIX = "billscan|";

// ─── the scan ──────────────────────────────────────────────────────────────

type Hit = {
  /** Months back from this one: 0 = this month, 1 = last month… */
  back: number;
  due: string;
  date: string;
  amount: number;
  accountKey: string | null;
  name: string | null;
  via: "name" | "amount";
};

export function scanBillChanges(input: ScanInput): BillSuggestion[] {
  const { scope, today, accountName, accountKeyByName, dismissed } = input;
  const [ty, tm] = today.split("-").map(Number) as [number, number];

  const outgoingAll = input.ledger.filter((r) => r.amount < 0 && !!r.date && r.date <= today);
  const outgoing = outgoingAll.filter((r) => !r.splitParent);
  const rowById = new Map(outgoing.map((r) => [r.id, r]));
  const active = input.bills.filter((b) => b.active && b.amount > 0);
  const acctName = (k: string | null) => (k ? accountName.get(k) ?? null : null);

  // ── 1. Where each bill actually posted, month by month ────────────────────
  // The same matcher that ticks bills off, run once per month. A posting it
  // hands to a bill is that bill's — and is then off the table for "new".
  const hits = new Map<string, Hit[]>();
  const claimed = new Set<string>();
  for (let back = 0; back < SCAN_MONTHS; back++) {
    const { y, m } = ymShift(ty, tm, -back);
    const candidates: BillCandidate[] = active.map((b) => ({
      bill_id: b.id,
      payee_name: b.payee_name,
      source_recurring_key: b.source_recurring_key,
      amount: Math.abs(b.amount),
      due_date: `${y}-${pad(m)}-${pad(clampDay(y, m, b.due_day_of_month))}`,
      accountKey: accountKeyByName.get(normalizeAccountName(b.pay_from_account)) ?? null,
    }));
    const found = matchBillsToLedger(candidates, outgoing, today);
    for (const [billId, match] of found) {
      const row = rowById.get(match.tx_id);
      claimed.add(match.tx_id);
      const due = candidates.find((c) => c.bill_id === billId)!.due_date!;
      const list = hits.get(billId) ?? [];
      list.push({
        back, due, date: match.date, amount: match.amount,
        accountKey: row?.accountKey ?? null, name: match.name, via: match.via,
      });
      hits.set(billId, list);
    }
  }

  const seenOf = (h: Hit): ScanSeen => ({
    date: h.date, amount: h.amount, account: acctName(h.accountKey), name: h.name,
  });

  const out: BillSuggestion[] = [];
  const push = (s: BillSuggestion) => {
    if (!dismissed.has(s.key)) out.push(s);
  };

  const paymentStatus = new Map(
    input.payments.map((p) => [`${p.bill_id}|${p.year}-${pad(p.month)}`, p.status]),
  );

  for (const bill of active) {
    // Newest first. Only postings from the last ~45 days count as "now".
    const h = (hits.get(bill.id) ?? []).sort((a, b) => a.back - b.back);
    const latest = h[0];
    const recent = !!latest && daysBetween(today, latest.date) <= 45;
    const prev = h[1];
    // "In a row" means the month right before, not any older month.
    const prevInRow = !!prev && !!latest && prev.back === latest.back + 1;

    // ── amount ──────────────────────────────────────────────────────────
    // Two months in a row at the same new price, or one month off a price
    // that had held steady for the two months before it. A utility that
    // wanders every month satisfies neither, so it stays quiet.
    if (recent && latest && !sameAmount(latest.amount, bill.amount)) {
      const twoInRow = prevInRow && sameAmount(prev!.amount, latest.amount);
      const older = h[2];
      const steadyBefore =
        prevInRow && !!older && older.back === prev!.back + 1 &&
        sameAmount(prev!.amount, bill.amount) && sameAmount(older.amount, bill.amount);
      if (twoInRow || steadyBefore) {
        push({
          kind: "amount", scope, bill_id: bill.id, payee: bill.payee_name,
          from: bill.amount, to: latest.amount,
          key: `amount|${bill.id}|${cents(latest.amount)}`,
          seen: h.slice(0, 3).map(seenOf),
        });
      }
    }

    // ── day ─────────────────────────────────────────────────────────────
    // Autopay only: a bill paid by hand posts the day it was paid, which says
    // nothing about when it's due. Two months in a row, both at least 4 days
    // off the due day (more than a weekend can explain) and within 2 days of
    // each other.
    if (bill.autopay && recent && latest && prevInRow) {
      const o0 = daysBetween(latest.date, latest.due);
      const o1 = daysBetween(prev!.date, prev!.due);
      const newDay = Number(latest.date.slice(8, 10));
      if (
        Math.abs(o0) >= 4 && Math.abs(o1) >= 4 && Math.sign(o0) === Math.sign(o1) &&
        Math.abs(o0 - o1) <= 2 && newDay !== bill.due_day_of_month
      ) {
        push({
          kind: "day", scope, bill_id: bill.id, payee: bill.payee_name,
          from: bill.due_day_of_month, to: newDay,
          key: `day|${bill.id}|${newDay}`,
          seen: h.slice(0, 3).map(seenOf),
        });
      }
    }

    // ── account ─────────────────────────────────────────────────────────
    // Only a match found by NAME can disagree on account (the amount rule
    // requires the account to agree). Autopay doesn't wander between cards,
    // so one posting is enough there; a hand-paid bill needs two in a row on
    // the same new account, since paying once from savings isn't a change.
    if (recent && latest && latest.accountKey) {
      const toName = acctName(latest.accountKey);
      const billKey = accountKeyByName.get(normalizeAccountName(bill.pay_from_account)) ?? null;
      if (toName && billKey !== latest.accountKey) {
        const twoInRow = prevInRow && prev!.accountKey === latest.accountKey;
        const hasFrom = !!bill.pay_from_account?.trim();
        if ((bill.autopay && hasFrom) || twoInRow) {
          push({
            kind: "account", scope, bill_id: bill.id, payee: bill.payee_name,
            from: bill.pay_from_account?.trim() || null, to: toName,
            key: `account|${bill.id}|${normalizeAccountName(toName)}`,
            seen: h.slice(0, 3).map(seenOf),
          });
        }
      }
    }

    // ── stopped ─────────────────────────────────────────────────────────
    // It showed up in the feed in BOTH of the two months before, and in
    // neither of the last two finished months — and those two months weren't
    // ticked off by hand (paid some other way) or skipped. A bill that never
    // showed up in a feed (paid by check, say) can't trip this.
    {
      // A month is "finished" once its whole matching window has passed.
      const closed: number[] = [];
      for (let back = 0; back < SCAN_MONTHS && closed.length < 4; back++) {
        const { y, m } = ymShift(ty, tm, -back);
        const due = `${y}-${pad(m)}-${pad(clampDay(y, m, bill.due_day_of_month))}`;
        if (addDaysISO(due, MATCH_DAYS_LATE) < today) closed.push(back);
      }
      if (closed.length === 4 && (!bill.created_on || daysBetween(today, bill.created_on) > 100)) {
        const hitBack = new Set(h.map((x) => x.back));
        const [r0, r1, o0, o1] = closed as [number, number, number, number];
        const handled = [r0, r1].some((back) => {
          const { y, m } = ymShift(ty, tm, -back);
          const st = paymentStatus.get(`${bill.id}|${y}-${pad(m)}`);
          return st === "paid" || st === "submitted" || st === "skipped";
        });
        if (!hitBack.has(r0) && !hitBack.has(r1) && hitBack.has(o0) && hitBack.has(o1) && !handled) {
          const last = h.find((x) => x.back === o0)!;
          push({
            kind: "stopped", scope, bill_id: bill.id, payee: bill.payee_name,
            last_seen: last.date, amount: bill.amount,
            key: `stopped|${bill.id}|${last.date}`,
            seen: h.filter((x) => x.back === o0 || x.back === o1).map(seenOf),
          });
        }
      }
    }
  }

  // ── new ─────────────────────────────────────────────────────────────────
  // A split payment whose part a bill claimed is that bill's as a whole.
  const claimedSpot = new Set(
    outgoing.filter((r) => r.splitChild && claimed.has(r.id)).map((r) => `${r.date}|${r.accountKey}`),
  );
  const forNew = outgoingAll.filter(
    (r) => !r.splitChild && !(r.splitParent && claimedSpot.has(`${r.date}|${r.accountKey}`)),
  );
  out.push(...findNewBills(input, forNew, claimed));

  return out;
}

/**
 * Charges that come every month from the same place for about the same money,
 * aren't any bill's posting, and don't look like a bill Chris already has (or
 * deleted on purpose).
 */
function findNewBills(
  input: ScanInput,
  outgoing: ScanLedgerRow[],
  claimed: Set<string>,
): BillSuggestion[] {
  const { scope, today, accountName, accountKeyByName, dismissed, excludedPayees } = input;
  const allBills = [...input.bills, ...input.otherBills];

  // Group by who was paid.
  const groups = new Map<string, ScanLedgerRow[]>();
  for (const r of outgoing) {
    if (claimed.has(r.id) || r.isTransfer) continue;
    // A penalty that keeps happening (an overdraft fee most months) repeats
    // like a bill, but it's a problem to fix, not something to schedule.
    if (PENALTY_RX.test(`${r.name ?? ""} ${r.description ?? ""}`)) continue;
    const payee = normalizePayee(r.name || r.description);
    if (!payee) continue;
    const g = groups.get(payee) ?? [];
    g.push(r);
    groups.set(payee, g);
  }

  const out: BillSuggestion[] = [];
  for (const [payee, rows] of groups) {
    if (rows.length < 3) continue;
    if (excludedPayees.has(payee)) continue;
    const key = `new|${scope}|${payee}`;
    if (dismissed.has(key)) continue;

    // Chain the payee's charges month to month: each one joins a chain whose
    // last charge was 25–36 days earlier for about the same money, or starts
    // its own. One place billing two things (two Spectrum lines, two Apple
    // subscriptions) makes two chains; a one-off extra charge makes a chain
    // of one and drops out.
    const byDate = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
    const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(2, b * 0.1);
    const runs: ScanLedgerRow[][] = [];
    for (const r of byDate) {
      const amt = Math.abs(r.amount);
      let best: { run: ScanLedgerRow[]; score: number } | null = null;
      for (const run of runs) {
        const last = run[run.length - 1]!;
        const gap = daysBetween(r.date, last.date);
        if (gap < 25 || gap > 36 || !near(amt, Math.abs(last.amount))) continue;
        const score = Math.abs(amt - Math.abs(last.amount)) * 10 + Math.abs(gap - 30);
        if (!best || score < best.score) best = { run, score };
      }
      if (best) best.run.push(r);
      else runs.push([r]);
    }

    for (const run of runs) {
      // Monthly: three or more in a chain, the latest within the last 40 days
      // (still going).
      if (run.length < 3) continue;
      const last = run[run.length - 1]!;
      if (daysBetween(today, last.date) > 40) continue;
      // A place you pay often (a coffee shop, a drive-through) can line up
      // three visits a month apart by chance. Count EVERY charge there over
      // the chain's months, whatever the amount: two a month is the most a
      // real bill pattern explains (two lines at one company).
      const lo = addDaysISO(run[0]!.date, -5);
      const hi = addDaysISO(last.date, 5);
      const visits = rows.filter((r) => r.date >= lo && r.date <= hi).length;
      if (visits > run.length * 2) continue;

      const names = [...new Set(run.flatMap((r) => [r.name, r.description]).filter(Boolean))] as string[];
      const amount = Math.abs(last.amount);

      // Already on Bill Pay (either side), or deleted from it on purpose.
      // Matching on a shared word is broad — "Amazon Prime" keeps every Amazon
      // charge out — and that's the right way to be wrong here.
      const rawWords = new Set(names.flatMap(rawTokens));
      const known = allBills.some((b) => {
        if (feedNameMatches([b.payee_name, keyLabel(b.source_recurring_key)], names)) return true;
        // The feed's name cleaner drops a Zelle memo (for "Tesla pmt"), and
        // the memo is often the only place the bill's name appears.
        if ([b.payee_name, keyLabel(b.source_recurring_key)].flatMap(rawTokens).some((t) => rawWords.has(t))) return true;
        const sameAcct =
          !!last.accountKey &&
          accountKeyByName.get(normalizeAccountName(b.pay_from_account)) === last.accountKey;
        return sameAcct && sameAmount(Math.abs(b.amount), amount);
      });
      if (known) continue;

      const dueDay = Math.round(median(run.map((r) => Number(r.date.slice(8, 10)))));
      out.push({
        kind: "new", scope, key,
        name: prettyName(last.name || last.description || payee),
        amount,
        due_day: Math.min(Math.max(dueDay, 1), 31),
        account: last.accountKey ? accountName.get(last.accountKey) ?? null : null,
        owner: last.accountKey ? input.accountOwner?.get(last.accountKey) ?? null : null,
        seen: [...run].reverse().slice(0, 3).map((r) => ({
          date: r.date,
          amount: Math.abs(r.amount),
          account: r.accountKey ? accountName.get(r.accountKey) ?? null : null,
          name: r.name,
        })),
      });
    }
  }
  return out;
}

/** Distinctive words straight from the text, with nothing stripped first. */
function rawTokens(s: string | null | undefined): string[] {
  if (!s) return [];
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    // A card's last four ("US Bank Card 9380" vs "…WEB PYMT ID:****9380") is
    // as good as a name here, so 4-digit numbers count; other numbers don't.
    .filter((t) => (/^\d{4}$/.test(t) || (t.length >= 4 && !/^\d+$/.test(t))) && !FEED_STOPWORDS.has(t) && !RAW_STOPWORDS.has(t));
}
/** Words a raw bank line carries that the feed cleaner would have removed. */
const RAW_STOPWORDS = new Set(["zelle", "venmo", "posting", "date", "electronic", "transaction", "indn", "conf", "web", "ppd", "ccd"]);

const PENALTY_RX =/overdraft|\bnsf\b|insufficient funds|returned item|late fee|late charge|interest charge|finance charge/i;

/**
 * A starting name for a new bill — the user can edit it in the form.
 * Drops the parts of a bank description that change every month (confirmation
 * codes, dates) and calms down ALL-CAPS: "NETFLIX.COM LOS GATOS CA" →
 * "Netflix.com Los Gatos Ca".
 */
function prettyName(s: string): string {
  let t = s
    // ACH lines: everything from "DES:" / "ID:" / "INDN:" on is bank plumbing.
    .replace(/\s+(?:co\s+)?(?:des|id|indn|trn|rec):.*$/i, "")
    .replace(/;?\s*conf(?:irmation)?[\s#:]*\w+/gi, "")
    .replace(/;?\s*ref(?:erence)?[\s#:]+\w+/gi, "")
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[;,:\s-]+$/, "");
  if (!t) t = s.trim();
  if (t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

/** The order the page lists them in: changes to bills you have, then new ones. */
export function sortSuggestions(list: BillSuggestion[]): BillSuggestion[] {
  const rank: Record<BillSuggestion["kind"], number> = { amount: 0, account: 1, day: 2, stopped: 3, new: 4 };
  return [...list].sort((a, b) => rank[a.kind] - rank[b.kind] || (b.seen[0]?.date ?? "").localeCompare(a.seen[0]?.date ?? ""));
}
