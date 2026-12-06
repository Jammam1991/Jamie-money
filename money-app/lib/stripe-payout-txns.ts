import type Stripe from "stripe";

const EXPAND = ["data.source", "data.source.invoice", "data.source.customer"];

// Balance-transaction types that describe the payout itself rather than money
// earned. They never belong in a revenue split.
const PAYOUT_META_TYPES = new Set(["payout", "payout_cancel", "payout_failure", "payout_minimum_balance_hold", "payout_minimum_balance_release"]);

export type PayoutTxnsResult =
  | { ok: true; data: Stripe.BalanceTransaction[]; reconstructed: boolean }
  // A rebuild that failed its reconciliation check still carries the candidate
  // rows it found, so a read-only view can show who is in there. `ok: false`
  // means "never book this" — it does NOT mean "nothing to look at".
  | { ok: false; reason: string; data?: Stripe.BalanceTransaction[]; gapCents?: number };

async function listAll(
  stripe: Stripe,
  params: Stripe.BalanceTransactionListParams,
  maxPages = 25,
): Promise<Stripe.BalanceTransaction[]> {
  const out: Stripe.BalanceTransaction[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const p: Stripe.ApiList<Stripe.BalanceTransaction> = await stripe.balanceTransactions.list({
      ...params,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
      expand: EXPAND,
    });
    out.push(...p.data);
    if (!p.has_more || p.data.length === 0) break;
    startingAfter = p.data[p.data.length - 1]!.id;
  }
  return out;
}

const fmt = (c: number) => `$${(c / 100).toFixed(2)}`;

/** A payout that actually took money out of the balance (failed/canceled ones
 *  hand it straight back, so they consume nothing). */
function consumesBalance(p: Stripe.Payout): boolean {
  return p.status !== "failed" && p.status !== "canceled" && p.amount > 0;
}

// ─── Manual payouts: first-in, first-out allocation ─────────────────────────
//
// A manual payout is just "send $X of my available balance to the bank". Stripe
// records no link between it and the charges that funded it. When every manual
// payout swept the whole balance (the old near-daily routine) the grouping was
// obvious: everything that became available since the last sweep. Once payouts
// are taken only when money is needed — for a round number, a few times a
// month — the balance is never drained, and that rule finds nothing that adds
// up, so the deposit used to be refused and left un-split.
//
// The fix treats the Stripe balance as a queue. Money joins it when it becomes
// available (`available_on`), oldest first, and every payout drains it from the
// front, in the order the payouts were made. A payout that stops part-way
// through a charge takes that fraction of it (gross, fee and net scaled
// together, net exact to the cent) and the rest of that charge rides on to the
// next payout. Refunds, disputes and Stripe's own fees are drawn as soon as
// they are reached, so they land on the payout that actually absorbed them.
//
// Because it consumes exactly the payout amount, every split ties out to the
// cent, and a full sweep gives the same answer as before. The queue starts at
// the most recent AUTOMATIC payout (Stripe's own grouping is authoritative up
// to there) or, on an account that has always been manual, at the most recent
// manual payout that left the balance at zero.

type ManualAllocation = {
  /** payout id → the (possibly fractional) balance transactions it carried */
  byPayout: Map<string, Stripe.BalanceTransaction[]>;
  /** payout id → cents the queue could not cover (missing history) */
  shortBy: Map<string, number>;
};

// One rebuild serves every payout up to the newest one asked about, so a page
// listing a month of deposits doesn't replay the history twenty times. Kept
// briefly: a new payout or late refund changes the answer.
const CACHE_TTL_MS = 5 * 60 * 1000;
const allocationCache = new Map<string, { at: number; promise: Promise<ManualAllocation | { error: string }> }>();

// How far back to look for a clean starting point. Tried in order: most
// rebuilds find one in the first window and never read further.
const LOOKBACK_WINDOWS_DAYS = [60, 180, 400];
// Balance-transaction pages to read when replaying the queue (100 per page).
const MAX_BT_PAGES = 400;
// Card funds settle ~2 days after the charge, ACH up to a week; 45 days of
// created-date slack catches anything that became available after the anchor.
const CREATED_SLACK_SECONDS = 45 * 86400;

/** Most recent first, every payout created in [since, before). */
async function listPayoutsBetween(stripe: Stripe, since: number, before: number): Promise<Stripe.Payout[]> {
  const out: Stripe.Payout[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 50; page++) {
    const p: Stripe.ApiList<Stripe.Payout> = await stripe.payouts.list({
      limit: 100,
      created: { gte: since, lt: before },
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    out.push(...p.data);
    if (!p.has_more || p.data.length === 0) break;
    startingAfter = p.data[p.data.length - 1]!.id;
  }
  return out;
}

/** Plain (unexpanded) listing — fast, used to replay the balance. */
async function listPlain(stripe: Stripe, params: Stripe.BalanceTransactionListParams): Promise<Stripe.BalanceTransaction[]> {
  const out: Stripe.BalanceTransaction[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < MAX_BT_PAGES; page++) {
    const p: Stripe.ApiList<Stripe.BalanceTransaction> = await stripe.balanceTransactions.list({
      ...params,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    out.push(...p.data);
    if (!p.has_more || p.data.length === 0) break;
    startingAfter = p.data[p.data.length - 1]!.id;
  }
  return out;
}

/** Copy of a balance transaction carrying only `netCents` of it. */
function slice(bt: Stripe.BalanceTransaction, netCents: number): Stripe.BalanceTransaction {
  if (netCents === bt.net) return bt;
  const ratio = bt.net === 0 ? 0 : netCents / bt.net;
  const fee = Math.round(bt.fee * ratio);
  return { ...bt, net: netCents, fee, amount: netCents + fee };
}

/** When a transaction can first be paid out by this payout. Instant payouts can
 *  draw on funds that haven't settled yet; standard ones only on available funds. */
function eligibleFor(bt: Stripe.BalanceTransaction, payout: Stripe.Payout): boolean {
  return payout.method === "instant" ? bt.created <= payout.created : bt.available_on <= payout.created;
}

type Start = { windowStart: number; excludeIds: Set<string>; payouts: Stripe.Payout[] };

/**
 * Where the queue can safely start, within the payouts and balance rows loaded:
 * the newest automatic payout (Stripe's grouping is exact up to there), else the
 * newest manual payout that provably swept the balance to zero — the money that
 * became available since the payout before it adds up to it exactly. Every
 * payout from the old near-daily routine passes that test, so the start sits at
 * the last sweep before payouts became occasional. Null when neither is found.
 */
async function findStart(
  stripe: Stripe,
  target: Stripe.Payout,
  history: Stripe.Payout[], // newest first, all created before target
  rows: Stripe.BalanceTransaction[],
): Promise<Start | null> {
  const manual: Stripe.Payout[] = [];
  for (const p of history) {
    if (p.automatic) {
      if (!consumesBalance(p)) continue;
      const ids = new Set((await listPlain(stripe, { payout: p.id })).map((bt) => bt.id));
      return { windowStart: p.created, excludeIds: ids, payouts: [...manual.reverse(), target].filter(consumesBalance) };
    }
    if (consumesBalance(p)) manual.push(p);
  }
  const ordered = manual.reverse(); // oldest first
  const spendable = rows.filter((bt) => !PAYOUT_META_TYPES.has(bt.type));
  for (let k = ordered.length - 1; k >= 1; k--) {
    const p = ordered[k]!;
    if (p.method === "instant") continue;
    const prev = ordered[k - 1]!.created;
    const sum = spendable
      .filter((bt) => bt.available_on > prev && bt.available_on <= p.created)
      .reduce((s, bt) => s + bt.net, 0);
    if (sum === p.amount) {
      return { windowStart: p.created, excludeIds: new Set(), payouts: [...ordered.slice(k + 1), target] };
    }
  }
  return null;
}

async function buildManualAllocation(stripe: Stripe, target: Stripe.Payout): Promise<ManualAllocation | { error: string }> {
  // 1. Find a point where the balance's contents are known, widening the
  //    search only if the nearer window doesn't hold one.
  let start: Start | null = null;
  let rows: Stripe.BalanceTransaction[] = [];
  for (const days of LOOKBACK_WINDOWS_DAYS) {
    const since = target.created - days * 86400;
    const history = await listPayoutsBetween(stripe, since, target.created);
    rows = await listPlain(stripe, { created: { gte: since - CREATED_SLACK_SECONDS, lte: target.created } });
    start = await findStart(stripe, target, history, rows);
    if (start) break;
  }
  if (!start) {
    return { error: "Couldn't find an earlier payout where the Stripe balance was known, so this one can't be split." };
  }

  // 2. Every balance movement since then, in the order it became spendable.
  const { windowStart, excludeIds, payouts } = start;
  const queue = rows
    .filter((bt) => !PAYOUT_META_TYPES.has(bt.type) && !excludeIds.has(bt.id) && bt.available_on > windowStart && bt.net !== 0)
    .sort((a, b) => a.available_on - b.available_on || a.created - b.created || a.id.localeCompare(b.id));

  // 3. Drain it payout by payout, oldest payout first.
  const byPayout = new Map<string, Stripe.BalanceTransaction[]>();
  const shortBy = new Map<string, number>();
  const remaining = queue.map((bt) => bt.net); // unpaid net of each queued row
  for (const payout of payouts) {
    const taken: Stripe.BalanceTransaction[] = [];
    let need = payout.amount;
    for (let i = 0; i < queue.length && need > 0; i++) {
      const left = remaining[i]!;
      if (left === 0) continue;
      const bt = queue[i]!;
      if (!eligibleFor(bt, payout)) continue;
      if (left < 0 || left <= need) {
        // Debits always go in full; credits go in full while they fit.
        taken.push(slice(bt, left));
        need -= left;
        remaining[i] = 0;
      } else {
        taken.push(slice(bt, need));
        remaining[i] = left - need;
        need = 0;
      }
    }
    if (need !== 0) shortBy.set(payout.id, need);
    byPayout.set(payout.id, taken);
  }
  return { byPayout, shortBy };
}

/**
 * The replay reads balance rows without expansions (fast over months of
 * history). Callers need each row's charge, invoice and customer, so re-read
 * just the stretch this payout's rows span, expanded, and swap them in —
 * keeping each row's (possibly fractional) amounts.
 */
async function expandRows(stripe: Stripe, rows: Stripe.BalanceTransaction[]): Promise<Stripe.BalanceTransaction[]> {
  if (rows.length === 0) return rows;
  const created = rows.map((bt) => bt.created);
  const full = await listAll(
    stripe,
    { created: { gte: Math.min(...created), lte: Math.max(...created) } },
    MAX_BT_PAGES,
  );
  const byId = new Map(full.map((bt) => [bt.id, bt]));
  return rows.map((bt) => {
    const f = byId.get(bt.id);
    return f ? { ...f, amount: bt.amount, fee: bt.fee, net: bt.net } : bt;
  });
}

async function manualAllocationFor(stripe: Stripe, payout: Stripe.Payout): Promise<ManualAllocation | { error: string }> {
  const now = Date.now();
  for (const [key, entry] of allocationCache) {
    if (now - entry.at > CACHE_TTL_MS) { allocationCache.delete(key); continue; }
    // A cached rebuild that already covers this payout answers it.
    const hit = await entry.promise;
    if (!("error" in hit) && hit.byPayout.has(payout.id)) return hit;
  }
  const promise = buildManualAllocation(stripe, payout);
  allocationCache.set(payout.id, { at: now, promise });
  promise.catch(() => allocationCache.delete(payout.id));
  return promise;
}

/**
 * Warm the manual-payout rebuild for a batch of payouts in one pass. Call it
 * before looping `fetchPayoutBalanceTransactions` over many payouts: the
 * newest manual one is rebuilt once and every earlier one is answered from it.
 */
export async function preloadPayoutBalanceTransactions(stripe: Stripe, payouts: Stripe.Payout[]): Promise<void> {
  const newest = payouts.filter((p) => !p.automatic).sort((a, b) => b.created - a.created)[0];
  if (newest) await manualAllocationFor(stripe, newest).catch(() => undefined);
}

/**
 * The balance transactions that make up a payout.
 *
 * For an AUTOMATIC payout Stripe stores the grouping, so `payout: <id>` returns
 * it directly.
 *
 * For a MANUAL payout it doesn't — `balanceTransactions.list({payout})` is
 * documented "for automatic Stripe payouts only". The grouping is rebuilt by
 * draining the balance first-in, first-out (see the notes above), which works
 * whether the payout swept everything or only took part of the balance. Rows
 * may be FRACTIONS of a charge when a payout stopped part-way through one; their
 * amount/fee/net are scaled so the set sums to the payout exactly.
 *
 * If the history we can see doesn't hold enough money to cover the payout, the
 * rows found are returned under `ok: false` for LOOKING ONLY. Callers that write
 * to the books must branch on `ok` and refuse.
 */
export async function fetchPayoutBalanceTransactions(
  stripe: Stripe,
  payout: Stripe.Payout,
): Promise<PayoutTxnsResult> {
  if (payout.automatic) {
    return { ok: true, data: await listAll(stripe, { payout: payout.id }), reconstructed: false };
  }
  if (!consumesBalance(payout)) {
    return { ok: false, reason: `This payout is ${payout.status}, so no money left Stripe in it.` };
  }

  const alloc = await manualAllocationFor(stripe, payout);
  if ("error" in alloc) return { ok: false, reason: alloc.error };
  const data = await expandRows(stripe, alloc.byPayout.get(payout.id) ?? []);
  const gap = alloc.shortBy.get(payout.id) ?? 0;
  if (gap !== 0) {
    const found = payout.amount - gap;
    return {
      ok: false,
      data,
      gapCents: gap,
      reason:
        `This was a manual payout, so Stripe doesn't record which charges it contains. ` +
        `Working through the Stripe balance oldest-first found only ${fmt(found)} of the ` +
        `${fmt(payout.amount)} it paid out — ${fmt(Math.abs(gap))} of older history is out of reach. ` +
        `The list below is a best guess for reference only — don't book from it.`,
    };
  }
  return { ok: true, data, reconstructed: true };
}
