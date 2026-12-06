// Exact forward billing schedule for PushPress memberships.
//
// The gym bills through PushPress, which pushes one-off charges into Stripe.
// PushPress has no billing API, but it stamps `next_charge_1` on every
// membership charge: the literal date it will next auto-process that member's
// card. That metadata — not an average, not a run-rate — is the schedule.
//
// This module turns those stamps into a per-member forward schedule:
//
//   • one line per FUTURE `next_charge_1` (a member on two plans has two)
//   • cycle length measured per member as (next_charge_1 − charge date), so a
//     28-day plan stays 28 days and a monthly/annual plan keeps its own period
//   • rolled forward on that cycle, which is what produces two charges in the
//     calendar months where a 28-day cycle lands twice
//
// Live Stripe Subscription objects are read too, and correct a stamp that a
// rescheduled or pre-paid plan has left stale. Their ABSENCE is never read as
// cancellation, though: plenty of legitimate members have none, and treating
// absence as proof would empty the forecast.
//
// Members with no future `next_charge_1` are dropped, not guessed: a lapsed or
// cancelled member must not appear in the cash-flow forecast. Nothing here is
// speculative — every emitted charge is one Stripe is already scheduled to run.

import Stripe from "stripe";
import { classifyCharge, nextMembershipBillYmd, type ChargeClass } from "./stripe-classify";

/** One scheduled future charge on a member's card. */
export type ScheduledCharge = {
  /** YYYY-MM-DD the card gets charged. */
  date: string;
  /** Net dollars after Stripe fees — what actually lands in the bank. */
  net: number;
  name: string;
  customerId?: string;
  /** Which occurrence this is: 1 = the next one, 2 = one cycle later, … */
  occurrence: number;
};

/** A member's billing line: one plan, one cadence, one next charge date. */
export type MemberSchedule = {
  key: string;
  name: string;
  customerId?: string;
  /** YYYY-MM-DD — PushPress's literal next auto-charge date. */
  nextCharge: string;
  /** Days between charges, measured from this member's own metadata. */
  cycleDays: number;
  /** Net dollars per cycle (all charges sharing this next_charge_1, summed). */
  net: number;
  /** YYYY-MM-DD of the charge the schedule was read from. */
  lastCharge: string;
  source: "pushpress" | "subscription";
};

// Fallback cadence when a member's metadata doesn't yield a sane interval.
// PushPress bills memberships every 28 DAYS, not calendar-monthly.
const DEFAULT_CYCLE_DAYS = 28;
// Plausible bounds for a real membership cadence. Outside these the derived
// interval is metadata noise (a mis-stamped or pre-paid date), so fall back.
const MIN_CYCLE_DAYS = 6;
const MAX_CYCLE_DAYS = 400;
// How far back to read charges. One 28-day cycle plus slack, so every active
// member has at least one charge in the window carrying a live next_charge_1.
const LOOKBACK_DAYS = 45;
const MAX_PAGES = 10; // 1000 balance transactions — gym runs 300+ charges/month

function isoUTC(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function isoFromTs(sec: number): string {
  return isoUTC(sec * 1000);
}

function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

/**
 * PushPress stores dates as either Unix timestamps (integer strings) or ISO
 * date strings. Returns YYYY-MM-DD, or undefined when unparseable.
 */
function toIsoDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const asInt = parseInt(raw, 10);
  if (!isNaN(asInt) && asInt > 1_000_000_000 && String(asInt) === raw.trim()) {
    return isoFromTs(asInt);
  }
  const ms = Date.parse(raw);
  if (isNaN(ms)) return undefined;
  return isoUTC(ms);
}

type Group = {
  key: string;
  name: string;
  customerId?: string;
  nextCharge: string;
  net: number;
  lastCharge: string;
};

/** A charge that did NOT make it into the forward schedule, and why. */
export type DroppedCharge = {
  name: string;
  amount: number;
  date: string;
  /** Computed (or overridden) charge classification. */
  classification: ChargeClass;
  /** PushPress's own "will bill again" stamp — absent means no schedule to read. */
  nextChargeStamp: string | null;
  plan: string | null;
  reason: "not-recurring-class" | "no-next-charge-date" | "non-positive-net";
};

/**
 * Read every member's scheduled next charge from the last {@link LOOKBACK_DAYS}
 * of Stripe balance transactions.
 *
 * `overrides` are the manual charge-classification corrections
 * (stripe_charge_overrides) — passing them keeps this schedule consistent with
 * how the books will actually split the payout.
 */
export async function buildMemberSchedules(
  stripe: Stripe,
  today: string,
  overrides?: Map<string, ChargeClass>,
  /**
   * Diagnostic sink. Every charge dropped from the schedule is pushed here with
   * the reason, so a member who is on the PushPress roster but missing from the
   * forecast can be traced to the exact charge and rule that excluded them.
   */
  dropped?: DroppedCharge[],
): Promise<MemberSchedule[]> {
  const windowStartSec = Math.floor(Date.parse(`${today}T00:00:00Z`) / 1000) - LOOKBACK_DAYS * 86400;

  // Keyed by `${customer}|${next_charge_1}` — one entry per plan cycle. A member
  // paying for two memberships that bill together shares one next_charge_1, so
  // their charges sum into a single line; two plans on different dates stay
  // separate lines. Earlier cycles of the SAME plan carry an already-past
  // next_charge_1 and are filtered out below.
  const groups = new Map<string, Group>();
  // Latest recurring charge date seen per customer — used to skip stale cycles
  // and to let callers avoid double-counting money already in flight.
  const latestChargeByCustomer = new Map<string, string>();

  let startingAfter: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await stripe.balanceTransactions.list({
      created: { gte: windowStartSec },
      limit: 100,
      expand: ["data.source"],
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });

    for (const bt of resp.data) {
      if (bt.type !== "charge" && bt.type !== "payment") continue;
      const source = bt.source as (Stripe.Charge & { metadata?: Record<string, string> }) | null;
      if (!source) continue;

      // Only scheduled memberships. Drop-ins, guest passes, merch and one-time
      // purchases are deliberately excluded — nobody has agreed to buy those
      // next month, so they are not part of an exact forecast.
      const cls: ChargeClass =
        (source.id ? overrides?.get(source.id) : undefined) ??
        classifyCharge(source as Stripe.Charge & { invoice?: Stripe.Invoice | string | null });

      const md = source.metadata ?? {};
      // Real next bill date: billing period end when next_charge_1 is missing
      // or is just the plan start date on a signup charge (nextMembershipBillYmd).
      const nextCharge =
        ((cls === "Recurring" || cls === "New Recurring") ? nextMembershipBillYmd(md) : null) ??
        toIsoDate(md.next_charge_1) ?? toIsoDate(md.paid_until_1);
      const net = bt.net / 100;
      const dropName =
        source.billing_details?.name?.trim() || md.customer_name?.trim() || "(unnamed)";
      const note = (reason: DroppedCharge["reason"]) => {
        dropped?.push({
          name: dropName,
          amount: round2(net),
          date: isoFromTs(bt.created),
          classification: cls,
          nextChargeStamp: nextCharge ?? null,
          plan: source.description ?? null,
          reason,
        });
      };

      if (cls !== "Recurring" && cls !== "New Recurring") { note("not-recurring-class"); continue; }
      if (net <= 0) { note("non-positive-net"); continue; }
      if (!nextCharge) { note("no-next-charge-date"); continue; }

      const customerId =
        typeof source.customer === "string"
          ? source.customer
          : source.customer && typeof source.customer === "object"
            ? (source.customer as Stripe.Customer).id
            : undefined;
      const billingName = source.billing_details?.name?.trim();
      const custKey = customerId || billingName || md.customer_name?.trim() || `anon-${bt.id}`;
      const name = billingName || md.customer_name?.trim() || custKey;
      const chargeDate = isoFromTs(bt.created);

      const prevLatest = latestChargeByCustomer.get(custKey);
      if (!prevLatest || chargeDate > prevLatest) latestChargeByCustomer.set(custKey, chargeDate);

      const key = `${custKey}|${nextCharge}`;
      const ex = groups.get(key);
      if (ex) {
        ex.net = round2(ex.net + net);
        if (chargeDate > ex.lastCharge) ex.lastCharge = chargeDate;
      } else {
        groups.set(key, { key, name, customerId, nextCharge, net: round2(net), lastCharge: chargeDate });
      }
    }

    if (!resp.has_more || resp.data.length === 0) break;
    startingAfter = resp.data[resp.data.length - 1].id;
  }

  // Live Stripe Subscription objects, fetched BEFORE the metadata lines are
  // emitted so they can correct them. A subscription's current billing schedule
  // is fresher than a `next_charge_1` stamped on an older charge: when a plan is
  // rescheduled, pre-paid, or pending activation, the old charge keeps carrying
  // a now-stale date.
  const subsByCustomer = await fetchLiveSubscriptions(stripe);

  const schedules: MemberSchedule[] = [];
  const covered = new Set<string>();

  // How many separate plan lines each customer has — a member on two plans must
  // not have both collapsed onto one subscription's date.
  const linesPerCustomer = new Map<string, number>();
  for (const g of groups.values()) {
    if (g.nextCharge < today) continue;
    const ck = g.key.slice(0, g.key.lastIndexOf("|"));
    linesPerCustomer.set(ck, (linesPerCustomer.get(ck) ?? 0) + 1);
  }

  for (const g of groups.values()) {
    // A next_charge_1 already in the past is a spent cycle (or a lapsed member).
    // Never roll it forward — that is exactly the guesswork this module avoids.
    if (g.nextCharge < today) continue;

    const custKeyRaw = g.key.slice(0, g.key.lastIndexOf("|"));
    // The cycle has already been billed: the member's newest charge is dated on
    // or after this line's scheduled date, so this stamp belongs to a cycle that
    // just ran. Its money is already settling into a payout (§2 of the forecast)
    // and the newer charge carries the real next date — keeping both would
    // count the same charge twice.
    const latest = latestChargeByCustomer.get(custKeyRaw);
    if (latest && g.nextCharge <= latest) continue;

    // The member's own cadence: how long PushPress scheduled between this
    // charge and the next one. A 28-day plan reads 28; a monthly plan reads
    // 30/31; an annual plan reads 365.
    const derived = daysBetween(g.lastCharge, g.nextCharge);
    let cycleDays =
      derived >= MIN_CYCLE_DAYS && derived <= MAX_CYCLE_DAYS ? derived : DEFAULT_CYCLE_DAYS;
    let nextCharge = g.nextCharge;
    let source: MemberSchedule["source"] = "pushpress";

    // Correct the stamp when a live subscription contradicts it. Only for a
    // member with exactly one plan line and one subscription — otherwise there
    // is no safe mapping between the two — and only when the subscription bills
    // LATER, which is the stale-metadata direction (rescheduled, pre-paid, or
    // pending activation). "No live subscription" is NOT read as cancellation:
    // most PushPress members legitimately have none, and treating absence as
    // proof of cancellation would empty the forecast.
    const liveSubs = g.customerId ? subsByCustomer.get(g.customerId) : undefined;
    if (liveSubs?.length === 1 && linesPerCustomer.get(custKeyRaw) === 1) {
      const live = liveSubs[0];
      if (live.nextCharge > nextCharge) {
        nextCharge = live.nextCharge;
        cycleDays = live.cycleDays;
        source = "subscription";
      }
    }

    covered.add(custKeyRaw);
    schedules.push({
      key: g.key,
      name: g.name,
      customerId: g.customerId,
      nextCharge,
      cycleDays,
      net: g.net,
      lastCharge: g.lastCharge,
      source,
    });
  }

  // Subscriptions for customers the charge metadata never covered — a member
  // whose recent charges carried no `next_charge_1`, or whose last charge fell
  // outside the look-back window. Added only when uncovered, so nothing doubles.
  for (const [customerId, subs] of subsByCustomer) {
    if (covered.has(customerId)) continue;
    for (const s of subs) {
      if (s.nextCharge < today || s.net <= 0) continue;
      schedules.push({
        key: `${customerId}|sub|${s.subId}`,
        name: s.name,
        customerId,
        nextCharge: s.nextCharge,
        cycleDays: s.cycleDays,
        net: s.net,
        lastCharge: addDaysIso(s.nextCharge, -s.cycleDays),
        source: "subscription",
      });
    }
  }

  return schedules.sort((a, b) => a.nextCharge.localeCompare(b.nextCharge) || b.net - a.net);
}

type LiveSub = {
  subId: string;
  name: string;
  nextCharge: string;
  cycleDays: number;
  net: number;
};

/**
 * Every subscription Stripe will actually bill, keyed by customer id.
 *
 * `current_period_end` lives on the subscription ITEM in the Basil API, not on
 * the subscription — reading the top-level field returns undefined and silently
 * drops every member.
 */
async function fetchLiveSubscriptions(stripe: Stripe): Promise<Map<string, LiveSub[]>> {
  const out = new Map<string, LiveSub[]>();
  try {
    for (const status of ["active", "trialing", "past_due"] as const) {
      let after: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const resp = await stripe.subscriptions.list({
          status,
          limit: 100,
          expand: ["data.customer"],
          ...(after ? { starting_after: after } : {}),
        });
        for (const sub of resp.data) {
          if (sub.pause_collection) continue; // paused → won't bill
          const item = sub.items.data[0];
          const nextTs = item?.current_period_end;
          if (!nextTs) continue;
          const customer = typeof sub.customer === "object" ? (sub.customer as Stripe.Customer) : null;
          if (!customer) continue;

          const gross =
            sub.items.data.reduce(
              (sum, it) => sum + (it.price?.unit_amount ?? 0) * (it.quantity ?? 1),
              0,
            ) / 100;
          if (gross <= 0) continue;
          // Stripe's standard US fee (2.9% + $0.30) — a subscription object
          // carries no fee, and this forecast is a net-to-bank number.
          const net = round2(gross - (gross * 0.029 + 0.3));

          const rec = item.price?.recurring;
          const unitDays =
            rec?.interval === "day" ? 1
            : rec?.interval === "week" ? 7
            : rec?.interval === "year" ? 365
            : 30;
          const cycleDays = Math.min(
            MAX_CYCLE_DAYS,
            Math.max(MIN_CYCLE_DAYS, (rec?.interval_count ?? 1) * unitDays),
          );

          const list = out.get(customer.id) ?? [];
          list.push({
            subId: sub.id,
            name: customer.name?.trim() || customer.email?.trim() || customer.id,
            nextCharge: isoFromTs(nextTs),
            cycleDays,
            net,
          });
          out.set(customer.id, list);
        }
        if (!resp.has_more || resp.data.length === 0) break;
        after = resp.data[resp.data.length - 1].id;
      }
    }
  } catch {
    // A supplement, not the source of truth — the PushPress schedule stands
    // on its own if this fails.
  }
  return out;
}

/**
 * Expand schedules into every individual charge falling on or before `endDate`.
 *
 * Rolling each line forward on its own cycle is what surfaces the double
 * 28-day months: a member next billed Aug 5 on a 28-day cycle is charged again
 * Sep 2 AND Sep 30, and both land in the forecast.
 */
export function expandSchedules(
  schedules: MemberSchedule[],
  today: string,
  endDate: string,
): ScheduledCharge[] {
  const out: ScheduledCharge[] = [];
  for (const s of schedules) {
    let d = s.nextCharge;
    // Guard only — nextCharge is already >= today by construction.
    let guard = 0;
    while (d < today && guard++ < 500) d = addDaysIso(d, s.cycleDays);
    for (let occurrence = 1; d <= endDate && occurrence <= 500; occurrence++) {
      out.push({ date: d, net: s.net, name: s.name, customerId: s.customerId, occurrence });
      d = addDaysIso(d, s.cycleDays);
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
