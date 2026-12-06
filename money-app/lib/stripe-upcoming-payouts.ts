import Stripe from "stripe";
import { buildMemberSchedules, expandSchedules } from "./stripe-member-schedule";
import { createServiceClient } from "./supabase/server";
import {
  cleanStripePayoutSetting,
  DEFAULT_STRIPE_PAYOUT_SETTING,
  STRIPE_PAYOUT_SETTING_KEY,
  type StripePayoutSetting,
} from "./stripe-payout-mode";

export type PayoutMember = {
  name: string;
  amount: number;   // net dollars this member contributes to the batch
  date: string;     // YYYY-MM-DD the member is charged
};

export type UpcomingPayout = {
  id: string;
  arrival_date: string; // YYYY-MM-DD
  amount: number;       // dollars, net (positive)
  status: "pending" | "in_transit" | "projected" | "incoming" | "paid";
  txCount?: number;     // projected member charges in this batch
  members?: PayoutMember[]; // the individual charges batched into this payout
};

/**
 * Money sitting in Stripe that nobody has sent to the bank yet. Reported only
 * while payouts are manual: then nothing reaches the bank until Chris pays it
 * out, so the cash-flow page shows this beside the estimated deposits.
 */
export type StripeHeld = {
  /** Spendable right now — could be paid out today. */
  availableNow: number;
  /** Already charged, still settling (becomes available in a few days). */
  settling: number;
  /** Member charges scheduled between today and the forecast horizon. */
  scheduled: number;
  /** The horizon `scheduled` runs to (YYYY-MM-DD). */
  through: string;
};

export type StripeForecast = {
  /** Every expected deposit: Stripe's own schedule while payouts are
   *  automatic; while they're manual, an estimate of the member money
   *  (charges already made + scheduled renewals) landing on the payout day. */
  all: UpcomingPayout[];
  /** Set only while payouts are manual. */
  held: StripeHeld | null;
  payouts: {
    /** What Chris picked on the Cash Flow page. */
    setting: StripePayoutSetting;
    /** What the forecast is actually doing (the setting, or Stripe's if "auto"). */
    manual: boolean;
    /** Stripe's own answer; null when it couldn't be read. */
    stripeSaysManual: boolean | null;
  };
};

// How far back to look for payouts Stripe has already released (§1b). Past
// this, the bank has certainly posted them and the row would only be noise.
const SETTLED_LOOKBACK_DAYS = 6;

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDaysToIso(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

// Advance `count` business days from `d`.
function businessAdd(d: Date, count: number): Date {
  const r = new Date(d);
  let added = 0;
  while (added < count) {
    r.setDate(r.getDate() + 1);
    if (r.getDay() !== 0 && r.getDay() !== 6) added++;
  }
  return r;
}

// The dates on which Stripe money lands in the bank between tomorrow and the
// horizon. Automatic payouts follow Stripe's own schedule; `explicitWeekdays`
// overrides it — used for manual payouts, on the day(s) Chris says he pays out.
function generatePayoutDates(
  schedule: (Stripe.Account.Settings.Payouts.Schedule & { delay_days?: number }) | undefined,
  fromExclusive: Date,
  horizonEnd: Date,
  explicitWeekdays?: number[] | null,
): Date[] {
  const out: Date[] = [];
  const interval = schedule?.interval ?? "daily";
  const c = new Date(fromExclusive);
  c.setHours(0, 0, 0, 0);

  if (explicitWeekdays && explicitWeekdays.length > 0) {
    const set = new Set(explicitWeekdays);
    while (c < horizonEnd) {
      c.setDate(c.getDate() + 1);
      if (set.has(c.getDay()) && c <= horizonEnd) out.push(new Date(c));
    }
  } else if (interval === "weekly") {
    const dayMap: Record<string, number> = {
      sunday: 0, monday: 1, tuesday: 2, wednesday: 3,
      thursday: 4, friday: 5, saturday: 6,
    };
    const target = dayMap[schedule?.weekly_anchor ?? "friday"] ?? 5;
    while (c < horizonEnd) {
      c.setDate(c.getDate() + 1);
      if (c.getDay() === target && c <= horizonEnd) out.push(new Date(c));
    }
  } else if (interval === "monthly") {
    const anchor = Math.min(schedule?.monthly_anchor ?? 1, 28);
    const m = new Date(c.getFullYear(), c.getMonth(), anchor);
    while (m <= c) m.setMonth(m.getMonth() + 1);
    while (m <= horizonEnd) {
      const bd = new Date(m);
      while (bd.getDay() === 0 || bd.getDay() === 6) bd.setDate(bd.getDate() + 1);
      if (bd <= horizonEnd && bd > c) out.push(new Date(bd));
      m.setMonth(m.getMonth() + 1);
      m.setDate(anchor);
    }
  } else {
    // daily — every business day
    while (c < horizonEnd) {
      c.setDate(c.getDate() + 1);
      if (c.getDay() !== 0 && c.getDay() !== 6 && c <= horizonEnd) out.push(new Date(c));
    }
  }
  return out;
}

/**
 * Forecast Stripe bank deposits for the cash-flow projection.
 *
 * The gym is billed through PushPress, which pushes one-off charges into Stripe
 * rather than maintaining Stripe Subscription objects — so we cannot read future
 * dues from `subscriptions.list`. Instead we forecast from real money:
 *
 *   1. Confirmed payouts (pending + in_transit) — exact amount & date, plus
 *      payouts Stripe has already released (paid) that the bank feed has not
 *      caught up with yet, so a deposit is never invisible while Plaid lags.
 *   2. Unsettled balance transactions grouped by `available_on` — reproduces
 *      Stripe's EXACT upcoming payouts for the next few business days.
 *   3. Each member's SCHEDULED future charges, read from the `next_charge_1`
 *      date PushPress stamps on every membership charge (lib/stripe-member-
 *      schedule.ts), rolled forward on that member's own cycle and batched into
 *      payouts. Because the cycle is 28 days rather than calendar-monthly, this
 *      naturally produces the months where a member is charged TWICE.
 *
 * Everything here is money Stripe is already scheduled to move. Deliberately
 * excluded: drop-ins, guest passes, merch/product sales and any other one-time
 * revenue — nobody has committed to buying those, so forecasting them would
 * make the cash-flow projection a guess instead of a schedule. Lapsed members
 * (no future `next_charge_1`) drop off for the same reason, and there is no
 * trailing-average fallback.
 */
export async function getUpcomingStripePayouts(horizonDays = 90): Promise<UpcomingPayout[]> {
  return (await getStripeForecast(horizonDays)).all;
}

/** Automatic vs manual payouts, as picked on the Business Cash Flow page. */
export async function getStripePayoutSetting(): Promise<StripePayoutSetting> {
  try {
    const { data } = await createServiceClient()
      .from("money_settings")
      .select("value")
      .eq("key", STRIPE_PAYOUT_SETTING_KEY)
      .maybeSingle();
    return cleanStripePayoutSetting(data?.value);
  } catch {
    return DEFAULT_STRIPE_PAYOUT_SETTING;
  }
}

/**
 * The forecast above, plus how Stripe money reaches the bank. Payouts are
 * either automatic (Stripe's schedule) or manual (Chris pays out himself) —
 * his pick on the Cash Flow page, or Stripe's own setting while that's "auto".
 *
 * Manual payouts still get deposits forecast: the money already charged and
 * every member's scheduled renewal, batched onto the day he says he pays out.
 * `held` then says how much is sitting in Stripe right now.
 */
export async function getStripeForecast(horizonDays = 90): Promise<StripeForecast> {
  const setting = await getStripePayoutSetting();
  const empty: StripeForecast = {
    all: [],
    held: null,
    payouts: { setting, manual: setting.mode === "manual", stripeSaysManual: null },
  };
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return empty;

  const stripe = new Stripe(key);
  const todayDate = new Date();
  todayDate.setHours(0, 0, 0, 0);
  const todaySec = Math.floor(todayDate.getTime() / 1000);
  const todayStr = isoDate(todayDate);
  const endStr = addDaysToIso(todayStr, horizonDays);
  const endDate = new Date(`${endStr}T00:00:00`);

  try {
    const fifteenAgoSec = todaySec - 15 * 86400;

    // Recent balance transactions — used to reconstruct Stripe's EXACT upcoming
    // payouts. Each charge carries `available_on` = the day its funds settle and
    // get swept into a payout, so grouping unsettled (status:"pending") txns by
    // that date reproduces the dashboard's "Upcoming" payout amounts precisely.
    // `expand: ["data.source"]` pulls the underlying charge inline (billing name +
    // PushPress metadata) so each date's bucket can list its member charges.
    //
    // MUST paginate: the gym runs 300+ charges a month, so a single 100-row page
    // silently truncates the window and drops real settling deposits.
    const fetchRecentBalanceTxns = async () => {
      const rows: Stripe.BalanceTransaction[] = [];
      let after: string | undefined;
      for (let page = 0; page < 10; page++) {
        const resp = await stripe.balanceTransactions.list({
          limit: 100,
          created: { gte: fifteenAgoSec },
          expand: ["data.source"],
          ...(after ? { starting_after: after } : {}),
        });
        rows.push(...resp.data);
        if (!resp.has_more || resp.data.length === 0) break;
        after = resp.data[resp.data.length - 1].id;
      }
      return rows;
    };

    const [pending, inTransit, recentPaid, accountRes, btRows, balanceRes] = await Promise.all([
      stripe.payouts.list({ limit: 100, status: "pending" }),
      stripe.payouts.list({ limit: 100, status: "in_transit" }),
      // Already released by Stripe — see §1b for why these are needed.
      stripe.payouts.list({
        limit: 100,
        status: "paid",
        arrival_date: { gte: todaySec - SETTLED_LOOKBACK_DAYS * 86400 },
      }),
      fetch("https://api.stripe.com/v1/account", {
        headers: { Authorization: `Bearer ${key}` },
      }).then((r) =>
        r.json() as Promise<{
          settings?: { payouts?: { schedule?: Stripe.Account.Settings.Payouts.Schedule & { delay_days?: number } } };
        }>,
      ),
      fetchRecentBalanceTxns(),
      stripe.balance.retrieve(),
    ]);

    // ── 1. Confirmed payouts (exact amounts + dates from Stripe) ──────────────
    // The pending and in_transit lists are fetched in parallel, so a payout
    // flipping pending → in_transit mid-request can come back in BOTH — it then
    // rendered as two identical "Stripe payout" rows and double-counted the
    // deposit (reported 11/27/2026: two $3,491.76 rows for one payout). One row
    // per payout id; in_transit wins since it's the newer status.
    const byId = new Map<string, Stripe.Payout>();
    for (const p of [...pending.data, ...inTransit.data]) byId.set(p.id, p);
    const real: UpcomingPayout[] = [...byId.values()]
      .filter((p) => p.arrival_date >= todaySec)
      .map((p) => ({
        id: p.id,
        arrival_date: new Date(p.arrival_date * 1000).toISOString().slice(0, 10),
        amount: round2(p.amount / 100),
        status: p.status as "pending" | "in_transit",
      }));
    const coveredDates = new Set(real.map((p) => p.arrival_date));

    // ── 1b. Sent by Stripe, not yet visible at the bank ──────────────────────
    // Stripe flips a payout to "paid" the moment it releases the money — often
    // the morning it lands — while Plaid re-reads most banks only once a day.
    // In between, the deposit is described by NOTHING: dropped from the pending
    // and in_transit lists above, its balance transactions no longer "pending"
    // so §2 skips it, and §3 only ever projects future dates. The Cash Flow page
    // then loses both the row and the balance it should have moved — reported
    // 08/28/2026, a $944.85 payout sitting in the bank while the page still
    // showed the pre-deposit balance.
    //
    // These are always dated today or earlier, so they land in the page's
    // "waiting to clear" group, which drops any the bank feed has since posted.
    // That match is what stops a synced deposit being counted twice, so the
    // lookback stays short: every extra day is another chance for a stale row
    // to shadow a real one.
    const settled: UpcomingPayout[] = recentPaid.data
      // Same race as above: a payout that just turned "paid" can still sit in
      // the in_transit list. Keep the one copy.
      .filter((p) => p.amount > 0 && !byId.has(p.id))
      .map((p) => ({
        id: p.id,
        arrival_date: new Date(p.arrival_date * 1000).toISOString().slice(0, 10),
        amount: round2(p.amount / 100),
        status: "paid" as const,
      }))
      .filter((p) => p.arrival_date <= todayStr);

    // ── 2. Exact upcoming payouts from unsettled balance transactions ─────────
    // Sum each pending txn's net (after Stripe fees) by the date it becomes
    // available. Skip money already moving out (payout/transfer types).
    const upcomingByDate = new Map<string, number>();
    // Per-date list of the individual charges batched into that day's deposit —
    // powers the "expand to see members" row on the Cash Flow page.
    const membersByDate = new Map<string, PayoutMember[]>();
    for (const bt of btRows) {
      if (bt.status !== "pending") continue;
      if (bt.type === "payout" || bt.type === "transfer") continue;
      if (!bt.available_on) continue;
      const ds = new Date(bt.available_on * 1000).toISOString().slice(0, 10);
      upcomingByDate.set(ds, (upcomingByDate.get(ds) ?? 0) + bt.net / 100);

      const source = bt.source as (Stripe.Charge & { metadata?: Record<string, string> }) | null;
      const name =
        source?.billing_details?.name?.trim() ||
        source?.metadata?.customer_name?.trim() ||
        (bt.type === "refund" ? "Refund" : bt.type === "charge" || bt.type === "payment" ? "Member" : bt.type);
      const list = membersByDate.get(ds) ?? [];
      list.push({ name, amount: round2(bt.net / 100), date: new Date(bt.created * 1000).toISOString().slice(0, 10) });
      membersByDate.set(ds, list);
    }

    const schedule = accountRes.settings?.payouts?.schedule;
    const delayDays: number = ((schedule as unknown as Record<string, unknown> | undefined)?.delay_days as number) ?? 2;
    const projected: UpcomingPayout[] = [];

    // Automatic or manual? Chris's pick wins; on "auto" it's Stripe's own
    // setting (unreadable counts as manual — Stripe then moves nothing itself).
    const stripeSaysManual = schedule ? schedule.interval === "manual" : null;
    const manual = setting.mode === "manual" || (setting.mode === "auto" && stripeSaysManual !== false);

    // Manual: deposits land on the day Chris pays out (every business day by
    // default). Automatic: Stripe's schedule — or every business day if he says
    // automatic while Stripe still reports manual.
    const payoutDates = manual
      ? generatePayoutDates(undefined, todayDate, endDate, setting.day === "daily" ? [1, 2, 3, 4, 5] : [setting.day])
      : generatePayoutDates(
          (stripeSaysManual !== false ? { interval: "daily" } : schedule) as Stripe.Account.Settings.Payouts.Schedule & { delay_days?: number },
          todayDate,
          endDate,
        );
    const payoutIsos = payoutDates.map((d) => isoDate(d));
    // First payout day on or after `iso` (never today — today's is past saying).
    const nextPayoutOnOrAfter = (iso: string) => payoutIsos.find((d) => d >= iso && d > todayStr);

    // Money that has ALREADY settled but hasn't gone out yet — e.g. a gap since
    // the last real payout let the available balance pile up. It rides out with
    // whichever payout runs next. Without this, a projected payout right after
    // such a gap silently undercounts: the per-day "money becoming available on
    // date X" sum has no way to see balance that became available on an earlier
    // day and is still unswept. (Confirmed live 2026-08-31: $159.00 sitting
    // available since the last payout on 08/28 was exactly the gap between our
    // $134.67 Sep-1 projection and Stripe's real $293.67 upcoming total.)
    const availableUsdCents = (balanceRes.available ?? [])
      .filter((b) => b.currency === "usd")
      .reduce((sum, b) => sum + b.amount, 0);
    const leftoverDollars = round2(availableUsdCents / 100);
    const LEFTOVER_LABEL = "Already available, not yet paid out";

    // ── 3. Each member's SCHEDULED charges ────────────────────────────────────
    // Read straight from the `next_charge_1` date PushPress stamps on every
    // membership charge, then rolled forward on that member's own cycle. A
    // 28-day cycle lands twice in some calendar months, and both occurrences
    // are emitted — that is the "double 28-day" month, not a duplicate.
    const schedules = await buildMemberSchedules(stripe, todayStr);
    const scheduledCharges = expandSchedules(schedules, todayStr, endStr);
    // Bank-arrival date of a scheduled charge: charge date + settlement delay,
    // landing on the next payout day. `net` is already net of Stripe fees.
    const arrivalOf = (chargeDate: string) => {
      const settle = isoDate(businessAdd(new Date(`${chargeDate}T00:00:00`), delayDays));
      return payoutIsos.find((d) => d >= settle) ?? settle;
    };

    const byDate = (a: UpcomingPayout, b: UpcomingPayout) => a.arrival_date.localeCompare(b.arrival_date);

    if (manual) {
      // Nothing is "locked in" by Stripe here: a payout Chris already started
      // took the balance it was made from, so everything below is money not in
      // any payout yet. All of it — available now, still settling, and the
      // scheduled renewals — goes out with the next payout day it's ready for.
      const buckets = new Map<string, { net: number; members: PayoutMember[]; count: number }>();
      const add = (ds: string | undefined, net: number, m: PayoutMember, isMember: boolean) => {
        if (!ds || ds > endStr) return;
        const b = buckets.get(ds) ?? { net: 0, members: [], count: 0 };
        b.net += net;
        b.members.push(m);
        if (isMember) b.count++;
        buckets.set(ds, b);
      };
      if (leftoverDollars > 0) {
        add(nextPayoutOnOrAfter(todayStr), leftoverDollars, { name: LEFTOVER_LABEL, amount: leftoverDollars, date: todayStr }, false);
      }
      for (const [ds, list] of membersByDate) {
        const target = nextPayoutOnOrAfter(ds);
        for (const m of list) add(target, m.amount, m, true);
      }
      for (const sc of scheduledCharges) {
        const ds = arrivalOf(sc.date);
        if (ds <= todayStr) continue;
        add(ds, sc.net, { name: sc.name, amount: round2(sc.net), date: sc.date }, true);
      }
      for (const [ds, { net, members, count }] of buckets) {
        if (net <= 0) continue;
        members.sort((a, b) => b.amount - a.amount);
        projected.push({
          id: `stripe-members-${ds}`,
          arrival_date: ds,
          amount: round2(net),
          status: "projected",
          txCount: count || undefined,
          members,
        });
      }

      const usd = (list: { currency: string; amount: number }[] | undefined) =>
        round2((list ?? []).filter((b) => b.currency === "usd").reduce((sum, b) => sum + b.amount, 0) / 100);
      return {
        all: [...real, ...settled, ...projected].sort(byDate),
        held: {
          availableNow: Math.max(0, usd(balanceRes.available)),
          settling: Math.max(0, usd(balanceRes.pending)),
          scheduled: round2(
            scheduledCharges
              .filter((sc) => sc.date > todayStr && sc.date <= endStr)
              .reduce((sum, sc) => sum + sc.net, 0),
          ),
          through: endStr,
        },
        payouts: { setting, manual, stripeSaysManual },
      };
    }

    // ── Automatic: Stripe runs the payouts ────────────────────────────────────
    // Fold any unswept balance into the earliest day not already locked in by
    // a real (pending/in_transit) payout.
    if (leftoverDollars > 0) {
      const leftoverTargetDate = [...new Set([...upcomingByDate.keys(), ...payoutIsos])]
        .filter((ds) => ds > todayStr && ds <= endStr && !coveredDates.has(ds))
        .sort()[0];
      if (leftoverTargetDate) {
        upcomingByDate.set(leftoverTargetDate, (upcomingByDate.get(leftoverTargetDate) ?? 0) + leftoverDollars);
        const list = membersByDate.get(leftoverTargetDate) ?? [];
        list.push({ name: LEFTOVER_LABEL, amount: leftoverDollars, date: todayStr });
        membersByDate.set(leftoverTargetDate, list);
      }
    }

    // Emit the exact upcoming payouts (from §2). `coveredDates` marks days whose
    // deposit Stripe has already fixed — a confirmed payout or a settling batch.
    // Scheduled charges (§3) never land on those days anyway (they are charges
    // that have not happened yet), but the guard keeps the two sources from
    // ever describing the same deposit twice.
    for (const [ds, net] of upcomingByDate) {
      if (ds <= todayStr || ds > endStr || coveredDates.has(ds)) continue;
      if (net <= 0) continue;
      const members = (membersByDate.get(ds) ?? []).sort((a, b) => b.amount - a.amount);
      projected.push({
        id: `stripe-incoming-${ds}`,
        arrival_date: ds,
        amount: round2(net),
        status: "incoming",
        txCount: members.length || undefined,
        members: members.length ? members : undefined,
      });
      coveredDates.add(ds);
    }

    // Batch each scheduled charge into its bank-arrival date.
    const buckets = new Map<string, { net: number; members: PayoutMember[] }>();
    for (const sc of scheduledCharges) {
      const ds = arrivalOf(sc.date);
      if (ds <= todayStr || ds > endStr || coveredDates.has(ds)) continue;
      const b = buckets.get(ds) ?? { net: 0, members: [] };
      b.net += sc.net;
      b.members.push({ name: sc.name, amount: round2(sc.net), date: sc.date });
      buckets.set(ds, b);
    }
    for (const [ds, { net, members }] of buckets) {
      if (net <= 0) continue;
      members.sort((a, b) => b.amount - a.amount);
      projected.push({
        id: `stripe-members-${ds}`,
        arrival_date: ds,
        amount: round2(net),
        status: "projected",
        txCount: members.length,
        members,
      });
    }

    return {
      all: [...real, ...settled, ...projected].sort(byDate),
      held: null,
      payouts: { setting, manual, stripeSaysManual },
    };
  } catch {
    return empty;
  }
}
