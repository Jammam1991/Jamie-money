// "Debt Added" — actual new borrowing only (new draws/disbursements), NOT
// interest accrual and NOT forbearance deferral.
//
// This used to live inline in /personal/page.tsx. It moved here when /global
// grew the same card and computed it a second, weaker way (month-over-month
// deltas out of `debt_history` alone), which reads $0 for the current month
// because that month's statement snapshot doesn't exist yet. One engine, two
// callers, so the two cards can't drift apart again.
//
// Growth is MEASURED, never guessed: the month sits between two balances we
// actually know, so the real change is spread across the days it spans — with
// one exception, a payoff (balance to zero, payment recorded), which is a dated
// event and lands wholly on its own day. See the payoff branch below. The
// known balances are every debt_history row plus, for a Plaid-linked account,
// today's live balance (syncLiabilities keeps it current even when no
// statement was ever applied). Spreading matters: two readings three months
// apart say the balance moved, not that it moved on the day of the second
// reading. An account with no reading covering a given month simply
// contributes nothing for that month.
//
// There used to be a second source — an ACCRUED estimate of rate × balance ×
// days/365 for months no reading covered — but that invented "debt" out of
// interest that was never actually borrowed: a HELOC serviced monthly (no
// real growth to estimate) and a mortgage in forbearance (interest
// capitalising into an already-on-the-books balance, not new money) both
// showed up here as if they'd taken on new debt. Neither is a new draw, so
// neither belongs on this card.
//
// Paydowns DO offset an account's own later (or earlier) growth — a card that
// charged up and got paid back down within the period nets to ~0, not to the
// sum of every up-month with the down-months thrown away. What paydowns still
// can't do is offset a DIFFERENT account's growth: each account nets against
// itself, and only accounts that come out net-positive count toward the total.
//
// The one thing gross growth gets wrong on its own is a refinance: pay off a
// line with borrowed money and the debt moved rather than grew, but both
// accounts report growth. `payoffs` (the debt_payoffs table) records those
// links so the total can be split into new money vs. shuffle.

import type { NewDebtAccountRow, NewDebtMonthBar } from "@/components/NewDebtAddedCard";
import type { DebtTxsByAccount } from "@/components/DebtAccountList";
import { YTD_SNAPSHOT_NOTE } from "@/lib/debt";

const MONTH_LABEL = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

/** One hue per account for the stacked chart; the 7th+ account folds to "Other". */
const HUES = ["#3987e5", "#199e70", "#c98500", "#9085e9", "#e66767", "#d95926"];

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

/** Where a debt_history row's balance came from, in words for the breakdown. */
function readingSource(note: string | null): string {
  const n = (note ?? "").trim();
  if (/^monthly cr update/i.test(n)) return "Credit report";
  if (/^auto:balance/i.test(n)) return "Bank balance";
  if (/paid off/i.test(n)) return "Payoff";
  if (/origination|loan funding/i.test(n)) return "Loan opened";
  if (/statement/i.test(n)) return "Statement";
  return "Recorded balance";
}

/**
 * A PAYOFF IS A DATED EVENT, NOT A DRIFT: a reading that lands at zero with a
 * recorded payment covering the whole drop. See the payoff branch in
 * buildDebtAdded for why it matters.
 */
function isPayoffSegment(
  prev: { balance: number },
  cur: { balance: number; payment: number },
): boolean {
  const change = cur.balance - prev.balance;
  return change < 0 && cur.balance <= 1 && cur.payment > 0 && cur.payment >= Math.abs(change) * 0.95;
}

/**
 * How close a bank or statement reading must sit, on each side, for a credit
 * report between them to be dropped as stale. See readingsFor.
 */
const CR_SHADOW_DAYS = 31;

/** How many charges / payments one account's breakdown carries to the page. */
const EXPLAIN_TX_CAP = 40;

/**
 * The first and last day buildDebtAdded measures for a selected range — whole
 * months, with "All Time" (no start) meaning the trailing 12. Exported so a
 * caller can fetch the matching transactions for the breakdown.
 */
export function debtAddedRangeDays(
  rangeStart: string | null,
  rangeEnd: string | null,
  now: Date,
): { start: string; end: string } {
  const startKey = rangeStart?.slice(0, 7);
  const endKey = rangeEnd?.slice(0, 7);
  const trailingStart = new Date(now.getFullYear(), now.getMonth() - 11, 1);
  const [sy, sm] = startKey && endKey
    ? startKey.split("-").map(Number)
    : [trailingStart.getFullYear(), trailingStart.getMonth() + 1];
  const [ey, em] = startKey && endKey ? endKey.split("-").map(Number) : [now.getFullYear(), now.getMonth() + 1];
  const last = new Date(ey, em, 0).getDate();
  return { start: `${sy}-${pad2(sm)}-01`, end: `${ey}-${pad2(em)}-${pad2(last)}` };
}

export type DebtAddedAccount = {
  id: string;
  name: string;
  balance: number;
  interest_rate: number;
  opened_date: string | null;
  plaid_account_id: string | null;
  /**
   * When `balance` was last written (debt_accounts.updated_at). The live
   * balance counts as a reading taken THEN, not today — otherwise a feed that
   * died in June reports "grew $0" every month since, which reads as good news
   * when the truth is that nobody looked.
   */
  balance_as_of?: string | null;
  /**
   * Growth here is a restructuring of an obligation Chris already had, not new
   * borrowing, so this card must ignore it. Set on forbearance / deferral
   * buckets: the balance climbs because payments were postponed and
   * capitalised onto the end of the loan, and no new money was ever advanced.
   */
  excluded_from_debt_added?: boolean | null;
};

export type DebtAddedHistoryRow = {
  account_id: string;
  date: string;
  balance: number;
  /**
   * What was paid at this reading. Only used to recognise a payoff — a balance
   * that lands at zero on the day a payment of the same size was recorded is a
   * dated EVENT, not a drift to be spread. See the payoff branch below.
   */
  payment_made?: number | null;
  /** Needed to drop `__ytd_snapshot__` rows — see the filter in buildDebtAdded. */
  note?: string | null;
};

/** One "debt B paid off debt A" link, from the `debt_payoffs` table. */
export type DebtAddedPayoffRow = {
  from_debt_id: string;
  to_debt_id: string | null;
  amount: number;
  date: string;
};

/**
 * A payment to undo: the balance reads as though it was never made, from its
 * own day on. The "S" switch uses it for paydowns the severance paid for
 * (lib/severance-debt.ts).
 */
export type DebtAddedAddBack = {
  account_id: string;
  date: string;
  amount: number;
  /**
   * The bank account the payment left (plaid_accounts.id) and the day it left,
   * when it was paid from a `cashSources` account. Lets the engine rebuild that
   * account's balance without the severance (see DebtAddedCashSource).
   */
  from?: string | null;
  paid_on?: string;
  /**
   * The bank-side transaction (transactions.id) that made the payment. The
   * cash-flow figures use it to take the severance-funded Large Paydowns out
   * alongside the severance (lib/severance-debt.ts severancePaidByTx).
   */
  tx_id?: string;
};

/**
 * A bank account a severance deposit landed in. With the "S" switch on, the
 * deposit comes out of every figure and the debt payments it made go back on
 * the debt balances (`addBack`) — but whatever ELSE that money paid for still
 * happened. Rent, the car payment, a card payment the debt side never showed:
 * without the severance, those would have overdrawn the account, i.e. been
 * borrowed. The engine adds that overdraft as its own row so the card's total
 * lines up with the cash-flow shortfall instead of quietly dropping it.
 * (Chris, 2026-11-27: "How can I be behind so much but only added smaller
 * amount of debt??" — $15,195 behind, $6,448 added, and BOA 5788 would have
 * sat ~$3,500 overdrawn without the severance.)
 */
export type DebtAddedCashSource = {
  /** plaid_accounts.id — what `DebtAddedAddBack.from` names. */
  id: string;
  name: string;
  href: string;
  /** The account's live balance today. */
  balance: number;
  /**
   * Every posting on the account from the first of the first deposit's month
   * on, signed as the feed stores it (split children left out). The balance at
   * the end of any day since is `balance` minus what posted after it.
   */
  ledger: Array<{ date: string; amount: number }>;
  /** The severance deposits that landed here. */
  deposits: Array<{ date: string; amount: number }>;
};

/**
 * Behind a cash-source row: how the account's balance would read without the
 * severance, at the end of the period.
 */
export type DebtAddedCashExplain = {
  /** The row figure: how much the would-be overdraft grew in the period. */
  total: number;
  account: string;
  /** The day the balance is read for (the period's last day, or today). */
  date: string;
  /** The real balance that day. */
  balance: number;
  /** Severance deposited by then. */
  severance: number;
  /** Debt payments it made by then, already put back on the debt rows. */
  putBack: number;
  /** balance − severance + putBack. */
  without: number;
  /** Overdraft the account really had that day (not the severance's doing). */
  realShort: number;
  /** Would-be overdraft already there before the period began. */
  shortBefore: number;
  href: string;
};

/**
 * One transaction posted to a debt account's own feed (a card or loan's Plaid
 * account). Sign as the feed stores it: negative = a charge or draw (the debt
 * went UP), positive = a payment or credit (it went DOWN).
 */
export type DebtAddedPosting = {
  account_id: string;
  id: string;
  date: string;
  payee: string | null;
  amount: number;
};

/** A balance the engine actually used, with where it came from. */
export type DebtAddedReading = { date: string; balance: number; source: string };

/** One line in the "what went on it" / "payments" lists, signed as debt: + grew it, − shrank it. */
export type DebtAddedExplainTx = {
  date: string;
  payee: string | null;
  amount: number;
  href?: string;
  /** This payment is one the "S" switch put back (the severance paid it). */
  severance?: boolean;
};

/**
 * Where one account's number on the card came from, step by step:
 *
 *   start balance → end balance = change
 *   + payments the severance made (put back when the S switch is on)
 *   = the figure on the row
 *
 * …plus the transactions that hit the account in the period, so "+$2,606" can
 * be traced to the charges behind it. The row used to expand to one line,
 * "Balance grew 11/01/2026 +$2,606", which explained nothing — on Citi in
 * November 2026 the balance actually FELL $898, and the +$2,606 was entirely
 * the $3,504 of severance-paid payments the switch put back.
 *
 * Whole dollars, and built so that `end − start + addedBack === total` exactly:
 * `start` is derived from the others rather than interpolated separately, so the
 * sum on screen always adds up.
 */
export type DebtAddedExplain = {
  total: number;
  start: {
    /** The day the balance is read for. */
    date: string;
    balance: number;
    /**
     * reading      — a balance on record that day (or the last one before it)
     * estimated    — between two readings; `between` names them
     * first-record — nothing on record before this; the first balance we have
     * before-open  — the loan didn't exist yet ($0)
     */
    how: "reading" | "estimated" | "first-record" | "before-open";
    source?: string;
    between?: [string, string];
  };
  end: {
    date: string;
    balance: number;
    how: "reading" | "estimated" | "first-record";
    source?: string;
    between?: [string, string];
  };
  /** end − start. */
  change: number;
  /** The loan's opened_date, when it opened inside the period (the whole balance is new). */
  openedInPeriod: string | null;
  /** Severance-paid payments put back on this account (S switch). */
  addedBack: Array<{ date: string; amount: number }>;
  addedBackTotal: number;
  /** The balances that bracket and fall inside the period, oldest first. */
  readings: DebtAddedReading[];
  /**
   * Charges/draws (debt up) and payments/credits (debt down) posted to the
   * account's own feed in the period, biggest first, capped — the totals and
   * counts cover every one. Null when the account has no feed to read.
   */
  /** Why `postings` is null: the account has no feed, or its transactions live in the business ledger. */
  noPostingsReason?: "no-feed" | "business-ledger";
  postings: {
    charges: DebtAddedExplainTx[];
    chargesTotal: number;
    chargesCount: number;
    payments: DebtAddedExplainTx[];
    paymentsTotal: number;
    paymentsCount: number;
  } | null;
  href: string;
};

export type DebtAddedResult = {
  /** Total growth inside the selected range. Gate the card on `> 1`. */
  totalInPeriod: number;
  /**
   * How much of `addBack` landed inside the range and is already counted in
   * `totalInPeriod`. 0 when nothing was passed.
   */
  addedBackInPeriod: number;
  /**
   * How much of `totalInPeriod` is a `cashSources` account running short
   * without the severance. 0 when none were passed or none ran short.
   */
  shortfallInPeriod: number;
  /** Breakdown behind each cash-source row, keyed by row name. */
  cashExplainByAccount: Record<string, DebtAddedCashExplain>;
  /**
   * The slice of `totalInPeriod` that only MOVED — borrowed on one account to
   * pay off another, per the recorded payoff links. Not new money owed.
   */
  movedInPeriod: number;
  /** `totalInPeriod` minus the shuffle: what the household actually took on. */
  newMoneyInPeriod: number;
  accounts: NewDebtAccountRow[];
  monthBars: NewDebtMonthBar[];
  series: { key: string; color: string }[];
  stack: Record<string, number | string>[];
  txsByAccount: DebtTxsByAccount;
  /**
   * Per-account "how this number was figured", keyed by account name (the
   * same key the By account rows and txsByAccount use).
   */
  explainByAccount: Record<string, DebtAddedExplain>;
  /**
   * How much of the picture this number could actually see. An account with no
   * balance reading covering the selected range contributes exactly $0 — so a
   * period that predates most of the statement history reports a total far
   * below the truth. Without this the card silently claims to cover "every
   * account" while measuring a fraction of them.
   */
  coverage: {
    /** Accounts with at least one reading covering a month in the range. */
    measured: number;
    /** Accounts handed to the engine for this scope. */
    total: number;
    /** Today's balance on the accounts we could NOT measure over the range. */
    unmeasuredBalance: number;
  };
};

export function buildDebtAdded({
  accounts,
  history,
  payoffs = [],
  now,
  rangeStart,
  rangeEnd,
  hrefFor,
  addBack = [],
  cashSources = [],
  postings = [],
  postingHref,
  postingAccountIds,
}: {
  accounts: DebtAddedAccount[];
  history: DebtAddedHistoryRow[];
  /** Refinance links. Safe to omit — the card just can't split new vs moved. */
  payoffs?: DebtAddedPayoffRow[];
  /**
   * Payments to undo (see DebtAddedAddBack). Each lands whole on its own day,
   * and only on an account whose readings cover that month: a payment the
   * balances never saw isn't in the measured change, so putting it back would
   * invent debt.
   */
  addBack?: DebtAddedAddBack[];
  /**
   * Bank accounts a severance deposit landed in (see DebtAddedCashSource).
   * Pass them with `addBack`; each one that would run short without the
   * severance becomes a row of its own.
   */
  cashSources?: DebtAddedCashSource[];
  now: Date;
  /** Selected range, ISO dates. Null start/end falls back to the trailing 12. */
  rangeStart: string | null;
  rangeEnd: string | null;
  hrefFor: (accountId: string) => string;
  /**
   * Transactions on the accounts' own feeds (loadDebtPostings). Only used for
   * the per-account breakdown — the numbers themselves come from balances.
   * An account with no plaid_account_id has no feed, and its breakdown says
   * so rather than showing an empty list.
   */
  postings?: DebtAddedPosting[];
  /** Link for one posting in the breakdown. */
  postingHref?: (postingId: string) => string;
  /**
   * The accounts whose transactions `postings` actually covers. Defaults to
   * every account with a feed. /global narrows it: a business card's
   * transactions live in the business ledger, not this table, so an empty
   * list there would claim "nothing posted" when it means "not read".
   */
  postingAccountIds?: Set<string>;
}): DebtAddedResult {
  const accountIds = new Set(accounts.map((a) => a.id));

  type Point = { date: string; balance: number; payment: number; source: string };
  const histByAcc = new Map<string, Point[]>();
  for (const h of history) {
    if (!accountIds.has(h.account_id) || !h.date) continue;
    // A `__ytd_snapshot__` row is not a balance reading. apply-statement writes
    // one dated Jan 1 purely to carry the statement's cumulative YTD interest,
    // and stamps it with the balance as of the STATEMENT — so a June statement
    // leaves a row claiming June's balance was already owed on January 1st.
    // Read as history it invents a huge jump in the first days of the year.
    if (h.note === YTD_SNAPSHOT_NOTE) continue;
    const point: Point = {
      date: h.date,
      balance: h.balance,
      payment: Number(h.payment_made ?? 0),
      source: readingSource(h.note ?? null),
    };
    const list = histByAcc.get(h.account_id);
    if (list) list.push(point);
    else histByAcc.set(h.account_id, [point]);
  }
  for (const list of histByAcc.values()) list.sort((a, b) => (a.date < b.date ? -1 : 1));

  const dayStr = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const parseDay = (s: string) => new Date(`${s}T00:00:00`);
  const addDays = (s: string, n: number) => {
    const d = parseDay(s);
    d.setDate(d.getDate() + n);
    return dayStr(d);
  };
  const daysApart = (a: string, b: string) =>
    Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86400000);

  const todayStr = dayStr(now);

  // Every balance we actually KNOW for an account, oldest first. A Plaid-linked
  // account gets one more reading appended — today's live balance, which
  // syncLiabilities keeps current even in months where no statement was ever
  // applied. Same-day rows collapse to the last one written (a statement
  // applied on top of a credit-report row that morning wins).
  const readingsFor = (acc: DebtAddedAccount) => {
    let raw: Point[] = [...(histByAcc.get(acc.id) ?? [])];
    if (acc.plaid_account_id) {
      const asOf = acc.balance_as_of ? acc.balance_as_of.slice(0, 10) : null;
      const stamp = asOf && asOf < todayStr ? asOf : todayStr;
      if (raw.length === 0 || raw[raw.length - 1].date < stamp) {
        raw.push({ date: stamp, balance: acc.balance, payment: 0, source: "Live from bank" });
      }
      // A CREDIT REPORT LAGS THE BANK. It reprints the last statement balance,
      // often a month old, so on an account with its own feed it can disagree
      // with the bank by thousands. PenFed was paid off 09/18/2026, yet the
      // 09/29 credit report still listed $19,497 — read as a reading, that is
      // $19.5k "borrowed" in September and $17.5k "paid down" in October
      // (Chris, 2026-11-30: "Where did I get that much money to pay down 17k
      // debt??"). Barclays did the same for $5.2k. When bank or statement
      // readings sit within CR_SHADOW_DAYS on both sides (the same day counts
      // as both), the bank already saw that stretch and the credit report adds
      // only stale noise, so it is dropped. A credit report in a gap the feed
      // never covered still counts. Accounts with no feed keep every one —
      // there the credit report IS the source.
      const bankDates = raw.filter((p) => p.source !== "Credit report").map((p) => p.date);
      raw = raw.filter((p) => {
        if (p.source !== "Credit report") return true;
        const before = bankDates.some((d) => d <= p.date && daysApart(d, p.date) <= CR_SHADOW_DAYS);
        const after = bankDates.some((d) => d >= p.date && daysApart(p.date, d) <= CR_SHADOW_DAYS);
        return !(before && after);
      });
    }
    const pts: Point[] = [];
    for (const r of raw) {
      if (pts.length > 0 && pts[pts.length - 1].date === r.date) pts[pts.length - 1] = { ...r };
      else pts.push({ ...r });
    }
    return pts;
  };

  // Growth per month, spread across the gap it actually happened over.
  //
  // Two readings three months apart tell you the balance moved — they do NOT
  // tell you it moved on the day of the second reading. Dumping the whole
  // change into that one month invents a spike and leaves the two months
  // before it looking like nothing happened (which is where the rate estimate
  // then fabricates an identical bar, month after month). So each pair of
  // consecutive readings is treated as a segment and its change is spread
  // across the days it spans. Paydowns are kept (as negative growth), not
  // discarded — a card that's charged up and paid back down within the same
  // period must net to ~0, not read as pure growth. Aggregation across a
  // range sums these signed per-account changes, which telescopes to exactly
  // (last known balance − first known balance) for that account.
  //
  // `covered` is the set of months a real reading has something to say about.
  // A month outside it simply contributes nothing.
  const spreadByAcc = new Map<string, { growth: Map<string, number>; covered: Set<string> }>();
  const addBackByAcc = new Map<string, DebtAddedAddBack[]>();
  for (const p of addBack) {
    const list = addBackByAcc.get(p.account_id);
    if (list) list.push(p);
    else addBackByAcc.set(p.account_id, [p]);
  }
  const addedBack: Array<{ key: string; amount: number }> = [];
  // Add-backs that actually landed and came out of a cash source. Only these
  // count when rebuilding that account's balance: a payment the debt side
  // didn't put back stays spent, so the account can't have it back either.
  const appliedAddBacks: DebtAddedAddBack[] = [];
  // What the breakdown needs per account: the readings, whether the first one
  // is a loan's opening principal, the growth WITHOUT the add-backs (so the
  // balance at any month end can be rebuilt), and the add-backs that landed.
  const detailByAcc = new Map<
    string,
    { pts: Point[]; originated: boolean; opened: string | null; measured: Map<string, number>; addBacks: DebtAddedAddBack[] }
  >();
  for (const acc of accounts) {
    // Deferral buckets never contribute. Their balance grows because payments
    // were postponed and added to the end of the loan — the obligation was
    // reshaped, not increased by fresh lending — so counting it here would
    // report borrowing that never happened.
    if (acc.excluded_from_debt_added) {
      spreadByAcc.set(acc.id, { growth: new Map(), covered: new Set() });
      continue;
    }
    const pts = readingsFor(acc);
    const growth = new Map<string, number>();
    const covered = new Set<string>();

    // ORIGINATION. Growth is measured BETWEEN two readings, so the jump from
    // "no such debt" to the first recorded balance is invisible — the biggest
    // single act of borrowing there is, silently worth $0. That's why AmPac's
    // $50,000 draw and Dad's $55,289 never reached this card, and why the SoFi
    // refinance read as a $50k paydown (the old loan's payoff was visible, the
    // new loan's principal was not).
    //
    // A loan that STARTED inside the window is different from one MoneyApp
    // merely began tracking then, and only `opened_date` can tell them apart —
    // which is exactly why guessing here would be wrong. With no opened_date we
    // keep the old, conservative behaviour and skip the first reading.
    const opened = acc.opened_date ? acc.opened_date.slice(0, 10) : null;
    const first = pts[0];
    if (opened && first && opened <= first.date) {
      // Take the earliest reading as the principal, but only credit it to the
      // month the loan actually opened — not the month the first statement
      // happened to land.
      const k = opened.slice(0, 7);
      if (first.balance > 1) growth.set(k, (growth.get(k) ?? 0) + first.balance);
      covered.add(k);
    }

    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const start = addDays(prev.date, 1); // the interval is (prev, cur]
      const span = daysApart(start, cur.date) + 1;
      if (span <= 0) continue;
      const daysInMonth = new Map<string, number>();
      for (let d = 0; d < span; d++) {
        const k = addDays(start, d).slice(0, 7);
        daysInMonth.set(k, (daysInMonth.get(k) ?? 0) + 1);
        covered.add(k);
      }
      const change = cur.balance - prev.balance;
      if (change === 0) continue;
      // A PAYOFF IS A DATED EVENT, NOT A DRIFT. Spreading assumes we don't know
      // which day inside the gap the balance moved, which is right for a
      // statement cycle and wrong for a loan someone cleared in one payment: a
      // balance does not wander to exactly zero. When the reading lands at zero
      // AND records a payment that covers the whole drop, we know the day, so
      // the whole change belongs to it.
      //
      // Without this the card accuses you of borrowing. Chris drew $10,186 on
      // the Key Bank LOC on 08/31/2026 and cleared the Jun-2024 401k loan with
      // it on 09/01. The LOC's readings sat inside September so its whole
      // +$10,218 landed there, while the loan's last reading before the payoff
      // was 08/26 — a six-day gap with ONE day in September, so five sixths of
      // the offsetting −$10,274 was filed under August. September showed the
      // borrowing without the repayment and read +$6,077 of new debt for a
      // month that actually ended $2,485 down.
      //
      // Only the DATE moves, never the amount: a range containing the whole
      // segment still telescopes to (last balance − first balance).
      if (isPayoffSegment(prev, cur)) {
        const k = cur.date.slice(0, 7);
        growth.set(k, (growth.get(k) ?? 0) + change);
        continue;
      }
      for (const [k, days] of daysInMonth) {
        growth.set(k, (growth.get(k) ?? 0) + change * (days / span));
      }
    }
    const measured = new Map(growth);
    const accAddBacks: DebtAddedAddBack[] = [];
    for (const p of addBackByAcc.get(acc.id) ?? []) {
      const k = p.date.slice(0, 7);
      if (!covered.has(k) || !(p.amount > 0)) continue;
      growth.set(k, (growth.get(k) ?? 0) + p.amount);
      addedBack.push({ key: k, amount: p.amount });
      accAddBacks.push(p);
      if (p.from) appliedAddBacks.push(p);
    }
    spreadByAcc.set(acc.id, { growth, covered });
    detailByAcc.set(acc.id, {
      pts,
      originated: !!(opened && first && opened <= first.date),
      opened,
      measured,
      addBacks: accAddBacks,
    });
  }

  // ── Cash sources: what the severance paid for besides debt (see
  // DebtAddedCashSource). Each one is a row keyed `cash:<id>`, whose "balance"
  // is how far the account would be overdrawn without the severance:
  //
  //   without(day) = real balance − severance deposited + debt payments put back
  //   short(day)   = overdraft(without) − overdraft(real balance)
  //
  // The real overdraft is taken off so only the severance's share counts. Read
  // at month ends (today for the current month), like every other row, so a
  // range telescopes to short(end) − short(start).
  const lastDayOf = (key: string) => {
    const [y, m] = key.split("-").map(Number);
    return `${key}-${pad2(new Date(y, m, 0).getDate())}`;
  };
  const prevKey = (key: string) => {
    const [y, m] = key.split("-").map(Number);
    return m === 1 ? `${y - 1}-12` : `${y}-${pad2(m - 1)}`;
  };
  const nextKey = (key: string) => {
    const [y, m] = key.split("-").map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${pad2(m + 1)}`;
  };
  const monthEnd = (key: string) => {
    const last = lastDayOf(key);
    return last < todayStr ? last : todayStr;
  };
  type CashRow = {
    source: DebtAddedCashSource;
    firstDeposit: string;
    at: (day: string) => { balance: number; severance: number; putBack: number; without: number; realShort: number; short: number };
  };
  const cashRows = new Map<string, CashRow>();
  for (const src of cashSources) {
    const deposits = src.deposits.filter((d) => d.amount > 0 && d.date);
    if (deposits.length === 0) continue;
    const firstDeposit = deposits.reduce((m, d) => (d.date < m ? d.date : m), deposits[0].date);
    const paid = appliedAddBacks.filter((p) => p.from === src.id);
    const at = (day: string) => {
      const balance = src.balance - src.ledger.reduce((s, r) => (r.date.slice(0, 10) > day ? s + r.amount : s), 0);
      const severance = deposits.reduce((s, d) => (d.date <= day ? s + d.amount : s), 0);
      const putBack = paid.reduce((s, p) => ((p.paid_on ?? p.date) <= day ? s + p.amount : s), 0);
      const without = balance - severance + putBack;
      const realShort = Math.max(0, -balance);
      const short = day < firstDeposit ? 0 : Math.max(0, Math.max(0, -without) - realShort);
      return { balance, severance, putBack, without, realShort, short };
    };
    const id = `cash:${src.id}`;
    const growth = new Map<string, number>();
    const covered = new Set<string>();
    // Nothing can change before the first deposit or after today, so only the
    // months in between carry a figure.
    const thisMonth = todayStr.slice(0, 7);
    for (let k = firstDeposit.slice(0, 7); k <= thisMonth; k = nextKey(k)) {
      covered.add(k);
      const g = at(monthEnd(k)).short - at(monthEnd(prevKey(k))).short;
      if (g !== 0) growth.set(k, g);
    }
    if (growth.size === 0) continue;
    spreadByAcc.set(id, { growth, covered });
    cashRows.set(id, { source: src, firstDeposit, at });
  }
  // Every row the card can show: the debt accounts, then the cash sources.
  const rowIds = [...accounts.map((a) => a.id), ...cashRows.keys()];

  // Trailing 12 months for the chart, oldest first.
  const window = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (11 - i), 1);
    return {
      key: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`,
      label: MONTH_LABEL[d.getMonth()],
      year: d.getFullYear(),
      month0: d.getMonth(),
    };
  });

  const monthFor = (key: string) => {
    const row = new Map<string, number>();
    for (const id of rowIds) {
      const spread = spreadByAcc.get(id);
      if (!spread?.covered.has(key)) continue;
      const amount = spread.growth.get(key) ?? 0;
      if (Math.abs(amount) > 1) row.set(id, amount);
    }
    return row;
  };

  const byMonthAcc = new Map<string, Map<string, number>>();
  for (const { key } of window) {
    byMonthAcc.set(key, monthFor(key));
  }

  // Headline is scoped to the selected range, at whole-month granularity (the
  // snapshots are monthly, so a part-month slice can't be honoured). "All Time"
  // has no start, so it falls back to the same trailing-12 window as the chart
  // rather than walking every year of history.
  const rangeKeys = (() => {
    const startKey = rangeStart?.slice(0, 7);
    const endKey = rangeEnd?.slice(0, 7);
    if (!startKey || !endKey) return window.map((w) => w.key);
    const keys: string[] = [];
    const [sy, sm] = startKey.split("-").map(Number);
    const [ey, em] = endKey.split("-").map(Number);
    for (let y = sy, m = sm; y < ey || (y === ey && m <= em); m === 12 ? ((m = 1), y++) : m++) {
      keys.push(`${y}-${pad2(m)}`);
    }
    return keys;
  })();

  const byAcc = new Map<string, number>();
  for (const key of rangeKeys) {
    const row = byMonthAcc.get(key) ?? monthFor(key);
    for (const [accId, amount] of row) {
      byAcc.set(accId, (byAcc.get(accId) ?? 0) + amount);
    }
  }

  // Coverage — how many accounts this range could actually be measured over.
  // An account whose statement history starts after the range (most of them,
  // for a year before the balance-snapshot job existed) contributes $0, which
  // reads as "borrowed nothing" when the truth is "nobody recorded it".
  const rangeMonthSet = new Set(rangeKeys);
  let measured = 0;
  let considered = 0;
  let unmeasuredBalance = 0;
  for (const acc of accounts) {
    // An excluded deferral bucket is not "unmeasured" — we know exactly what
    // it did and deliberately do not count it, so it belongs in neither tally.
    if (acc.excluded_from_debt_added) continue;
    considered++;
    const covered = spreadByAcc.get(acc.id)?.covered;
    const hasReading = covered ? [...rangeMonthSet].some((k) => covered.has(k)) : false;
    if (hasReading) measured++;
    else unmeasuredBalance += Math.abs(Number(acc.balance) || 0);
  }

  // Net per account first, THEN sum every account's net — a paydown on one
  // card still can't cancel out real growth on a DIFFERENT card (each account
  // nets against itself above), but a net-negative account (a refinance that
  // paid off a card with borrowed money) must offset the headline total, or
  // a shuffle reads as pure new debt instead of debt that just moved.
  const totalInPeriod = [...byAcc.values()].reduce((s, x) => s + x, 0);
  const addedBackInPeriod = addedBack.reduce((s, p) => (rangeKeys.includes(p.key) ? s + p.amount : s), 0);

  // What only moved. A payoff funded by an account we're counting means that
  // slice of its growth is an old debt wearing a new name, not new money owed —
  // and without this the same dollars land in the total twice: once when the
  // old line grew, again when the new one grew to clear it.
  const rangeMonths = new Set(rangeKeys);
  const movedInPeriod = payoffs
    .filter((p) => accountIds.has(p.from_debt_id) && rangeMonths.has((p.date ?? "").slice(0, 7)))
    .reduce((s, p) => s + Number(p.amount ?? 0), 0);
  // A payoff whose paid-off account is ALSO in this list, with a reading for
  // the payoff month, is already netted: that account's drop sits in
  // totalInPeriod and cancels the funding line's growth. Subtracting it again
  // took the same dollars off twice ($10,000 moved + $6,000 of new card debt
  // read "$0 new money"). Only a payoff the list can't see comes off here.
  const nettedMoved = payoffs
    .filter((p) => {
      if (!accountIds.has(p.from_debt_id)) return false;
      const month = (p.date ?? "").slice(0, 7);
      if (!rangeMonths.has(month) || !p.to_debt_id || !accountIds.has(p.to_debt_id)) return false;
      return spreadByAcc.get(p.to_debt_id)?.covered.has(month) === true;
    })
    .reduce((s, p) => s + Number(p.amount ?? 0), 0);
  // Floored at zero: a payoff bigger than the growth we could measure (an
  // account whose statements never landed) must not read as negative new debt.
  const newMoneyInPeriod = Math.max(0, totalInPeriod - (movedInPeriod - nettedMoved));

  const cashName = (row: CashRow) => `${row.source.name} · short without severance`;
  const accName = (id: string) => {
    const cash = cashRows.get(id);
    if (cash) return cashName(cash);
    return accounts.find((a) => a.id === id)?.name ?? id;
  };
  const rowHref = (id: string) => cashRows.get(id)?.source.href ?? hrefFor(id);

  const accountRows: NewDebtAccountRow[] = [...byAcc.entries()]
    .filter(([, amount]) => Math.abs(amount) > 1)
    .sort((a, b) => b[1] - a[1])
    .map(([id, amount]) => ({
      name: accName(id),
      amount: Math.round(amount),
      href: rowHref(id),
    }));

  // Stacked chart: one hue per account (top 6 by trailing-12 growth), the rest
  // folded into a muted "Other" so the legend can't grow unbounded.
  const windowTotals = new Map<string, number>();
  for (const { key } of window) {
    for (const [accId, amount] of byMonthAcc.get(key) ?? []) {
      windowTotals.set(accId, (windowTotals.get(accId) ?? 0) + amount);
    }
  }
  const topAccIds = [...windowTotals.entries()]
    .filter(([, v]) => v > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, HUES.length)
    .map(([id]) => id);
  const hasOther = [...windowTotals.keys()].some((id) => !topAccIds.includes(id));
  const series = [
    ...topAccIds.map((id, i) => ({ key: accName(id), color: HUES[i] })),
    ...(hasOther ? [{ key: "Other", color: "#64748b" }] : []),
  ];
  const stack: Record<string, number | string>[] = window.map(({ key, label }) => {
    const row: Record<string, number | string> = { month: label };
    for (const s of series) row[s.key] = 0;
    for (const [accId, amount] of byMonthAcc.get(key) ?? []) {
      const k = topAccIds.includes(accId) ? accName(accId) : "Other";
      row[k] = ((row[k] as number) ?? 0) + Math.round(amount);
    }
    return row;
  });

  const monthBars: NewDebtMonthBar[] = window.map(({ key, label }, i) => {
    const amount = Math.round(
      [...(byMonthAcc.get(key)?.values() ?? [])].reduce((s, x) => s + x, 0),
    );
    // Running total, re-summed rather than accumulated in a mutable local
    // (react-hooks/immutability); the window is 12 entries.
    const total = window.slice(0, i + 1).reduce(
      (sum, w) =>
        sum + Math.round([...(byMonthAcc.get(w.key)?.values() ?? [])].reduce((s, x) => s + x, 0)),
      0,
    );
    return { month: label, amount, total };
  });

  // Per-account drill-down: which months grew, biggest first.
  const txsByAccount: DebtTxsByAccount = {};
  for (const [accId, total] of byAcc) {
    // A cash-source row opens to its own breakdown (cashExplainByAccount).
    if (total <= 1 || cashRows.has(accId)) continue;
    const rows = rangeKeys
      .map((key) => ({ key, amount: byMonthAcc.get(key)?.get(accId) }))
      .filter((r): r is { key: string; amount: number } => r.amount !== undefined)
      .map((r) => ({
        date: `${r.key}-01`,
        name: r.amount > 0 ? "Balance grew" : "Balance paid down",
        amount: Math.round(r.amount),
        href: hrefFor(accId),
      }))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    if (rows.length > 0) {
      txsByAccount[accName(accId)] = { txs: rows, more: 0 };
    }
  }

  // ── The breakdown behind each row (see DebtAddedExplain).
  const firstKey = rangeKeys[0];
  const lastKey = rangeKeys[rangeKeys.length - 1];
  const rangeFirstDay = `${firstKey}-01`;
  const rangeLastDay = (() => {
    const [y, m] = lastKey.split("-").map(Number);
    return `${lastKey}-${pad2(new Date(y, m, 0).getDate())}`;
  })();
  const dayBeforeRange = addDays(rangeFirstDay, -1);

  const postingsByAcc = new Map<string, DebtAddedPosting[]>();
  for (const p of postings) {
    const d = (p.date ?? "").slice(0, 10);
    if (!accountIds.has(p.account_id) || d < rangeFirstDay || d > rangeLastDay) continue;
    const list = postingsByAcc.get(p.account_id);
    if (list) list.push(p);
    else postingsByAcc.set(p.account_id, [p]);
  }

  type Detail = NonNullable<ReturnType<typeof detailByAcc.get>>;
  type At = {
    date: string;
    balance: number;
    how: "reading" | "estimated" | "first-record" | "before-open";
    source?: string;
    between?: [string, string];
  };
  // The balance at the END of `day`, exactly as the engine's month buckets see
  // it: a reading that day (or the last one before, when nothing follows), a
  // straight line between two readings (the same day-weighted spread the
  // growth uses), and a payoff segment holding the old balance until its own
  // month. Only ever asked about month ends, which is all the engine resolves.
  const balanceAt = (det: Detail, day: string): At => {
    const { pts, originated, opened } = det;
    if (originated && opened && day < opened) return { date: day, balance: 0, how: "before-open" };
    let i = -1;
    for (let j = 0; j < pts.length && pts[j].date <= day; j++) i = j;
    if (i === -1) {
      const f = pts[0];
      return f
        ? { date: f.date, balance: f.balance, how: "first-record", source: f.source }
        : { date: day, balance: 0, how: "first-record" };
    }
    const before = pts[i];
    const after = pts[i + 1];
    if (!after || before.date === day || isPayoffSegment(before, after)) {
      return { date: before.date, balance: before.balance, how: "reading", source: before.source };
    }
    const span = daysApart(before.date, after.date);
    const elapsed = daysApart(before.date, day);
    return {
      date: day,
      balance: before.balance + (after.balance - before.balance) * (span > 0 ? elapsed / span : 1),
      how: "estimated",
      between: [before.date, after.date],
    };
  };

  const explainByAccount: Record<string, DebtAddedExplain> = {};
  for (const [accId, rawTotal] of byAcc) {
    if (Math.abs(rawTotal) <= 1) continue;
    const det = detailByAcc.get(accId);
    const acc = accounts.find((a) => a.id === accId);
    if (!det || !acc) continue;

    const total = Math.round(rawTotal);
    const addBacks = det.addBacks
      .filter((p) => rangeMonthSet.has(p.date.slice(0, 7)))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    const addedBackTotal = Math.round(addBacks.reduce((s, p) => s + p.amount, 0));
    const change = total - addedBackTotal;

    // One side is read straight off the balances; the other is whatever makes
    // the sum on screen add up (the engine drops sub-$1 months and rounds, so
    // reading both independently can leave the arithmetic a dollar out). The
    // derived side is the estimated one when there is one, so a real reading
    // is never shown off by a dollar.
    const startAt = balanceAt(det, dayBeforeRange);
    const endAt = balanceAt(det, rangeLastDay);
    let startBal: number;
    let endBal: number;
    if (endAt.how === "estimated" && startAt.how !== "estimated") {
      startBal = Math.round(startAt.balance);
      endBal = startBal + change;
    } else {
      endBal = Math.round(endAt.balance);
      startBal = endBal - change;
    }

    const lo = (() => {
      let i = 0;
      for (let j = 0; j < det.pts.length && det.pts[j].date <= dayBeforeRange; j++) i = j;
      return i;
    })();
    const hiIdx = det.pts.findIndex((p) => p.date > rangeLastDay);
    const hi = hiIdx === -1 ? det.pts.length - 1 : hiIdx;
    // Today's live balance is appended as a reading of its own, so on a quiet
    // feed it repeats the last bank reading to the cent ("11/26 $9,465.39 Bank
    // balance", "11/27 $9,465.39 Live from bank"). Keep the live one — it's the
    // end balance — unless the earlier one is where the start was read.
    const span = det.pts.slice(lo, hi + 1);
    const readings: DebtAddedReading[] = span
      .filter((p, i) => {
        const next = span[i + 1];
        const dupOfLive =
          next && next.source === "Live from bank" && Math.abs(next.balance - p.balance) < 0.005;
        return !dupOfLive || (startAt.how === "reading" && startAt.date === p.date);
      })
      .map((p) => ({ date: p.date, balance: Math.round(p.balance * 100) / 100, source: p.source }));

    let postingsOut: DebtAddedExplain["postings"] = null;
    if (acc.plaid_account_id && (!postingAccountIds || postingAccountIds.has(accId))) {
      const rows = postingsByAcc.get(accId) ?? [];
      // Tag the payments the S switch put back. An add-back is dated on the
      // debt side, the day the payment credited, so it pairs with a payment
      // here by day and amount — or by day alone when the severance only
      // covered part of it (the pool ran out mid-payment).
      const unmatched = [...addBacks];
      const toTx = (p: DebtAddedPosting): DebtAddedExplainTx => {
        const amount = -Number(p.amount);
        const date = p.date.slice(0, 10);
        let severance = false;
        if (amount < 0) {
          const paid = -amount;
          let k = unmatched.findIndex((a) => a.date === date && Math.abs(a.amount - paid) < 0.01);
          if (k === -1) k = unmatched.findIndex((a) => a.date === date && a.amount <= paid + 0.01);
          if (k !== -1) {
            severance = true;
            unmatched.splice(k, 1);
          }
        }
        return {
          date,
          payee: p.payee,
          amount,
          ...(postingHref ? { href: postingHref(p.id) } : {}),
          ...(severance ? { severance: true } : {}),
        };
      };
      const all = rows.map(toTx);
      const charges = all.filter((t) => t.amount > 0).sort((a, b) => b.amount - a.amount);
      const payments = all.filter((t) => t.amount < 0).sort((a, b) => a.amount - b.amount);
      postingsOut = {
        charges: charges.slice(0, EXPLAIN_TX_CAP),
        chargesTotal: Math.round(charges.reduce((s, t) => s + t.amount, 0) * 100) / 100,
        chargesCount: charges.length,
        payments: payments.slice(0, EXPLAIN_TX_CAP),
        paymentsTotal: Math.round(payments.reduce((s, t) => s + t.amount, 0) * 100) / 100,
        paymentsCount: payments.length,
      };
    }

    const openedInPeriod =
      det.originated && det.opened && det.opened >= rangeFirstDay && det.opened <= rangeLastDay ? det.opened : null;

    explainByAccount[accName(accId)] = {
      total,
      start: {
        date: startAt.how === "estimated" || startAt.how === "before-open" ? rangeFirstDay : startAt.date,
        balance: startBal,
        how: startAt.how,
        ...(startAt.source ? { source: startAt.source } : {}),
        ...(startAt.between ? { between: startAt.between } : {}),
      },
      end: {
        date: endAt.date,
        balance: endBal,
        how: endAt.how === "before-open" ? "first-record" : endAt.how,
        ...(endAt.source ? { source: endAt.source } : {}),
        ...(endAt.between ? { between: endAt.between } : {}),
      },
      change,
      openedInPeriod,
      addedBack: addBacks.map((p) => ({ date: p.date, amount: Math.round(p.amount * 100) / 100 })),
      addedBackTotal,
      readings,
      postings: postingsOut,
      ...(postingsOut == null
        ? { noPostingsReason: acc.plaid_account_id ? ("business-ledger" as const) : ("no-feed" as const) }
        : {}),
      href: hrefFor(accId),
    };
  }

  // ── The breakdown behind each cash-source row (see DebtAddedCashExplain).
  // `total` is the row's figure, so the panel's arithmetic always lands on it.
  const cashExplainByAccount: Record<string, DebtAddedCashExplain> = {};
  let shortfallInPeriod = 0;
  for (const [id, row] of cashRows) {
    const raw = byAcc.get(id) ?? 0;
    shortfallInPeriod += raw;
    if (Math.abs(raw) <= 1) continue;
    const endDay = rangeLastDay < todayStr ? rangeLastDay : todayStr;
    const end = row.at(endDay);
    const before = row.at(dayBeforeRange);
    const cents = (n: number) => Math.round(n * 100) / 100;
    cashExplainByAccount[cashName(row)] = {
      total: Math.round(raw),
      account: row.source.name,
      date: endDay,
      balance: cents(end.balance),
      severance: cents(end.severance),
      putBack: cents(end.putBack),
      without: cents(end.without),
      realShort: cents(end.realShort),
      shortBefore: cents(before.short),
      href: row.source.href,
    };
  }

  return {
    totalInPeriod,
    addedBackInPeriod,
    shortfallInPeriod,
    cashExplainByAccount,
    movedInPeriod,
    newMoneyInPeriod,
    accounts: accountRows,
    monthBars,
    series,
    stack,
    txsByAccount,
    explainByAccount,
    coverage: { measured, total: considered, unmeasuredBalance },
  };
}
