import type Stripe from "stripe";

// Descriptions that clearly indicate a guest pass / drop-in — highest priority bucket
const GUEST_PASS_KEYWORDS =
  /\b(drop.?in|day\s*pass|guest\s*pass|walk.?in|trial)\b/i;

// Descriptions that clearly indicate a one-time purchase (non-guest-pass)
const ONE_TIME_KEYWORDS =
  /\b(workshop|event|single\s*class|one.?time|punch\s*card|paid.?in.?full|pif|lump.?sum|upfront|initiation|registration|assessment|founder)\b/i;

// Descriptions that suggest recurring when no invoice is present
const RECURRING_KEYWORDS =
  /\b(membership|monthly|annual|weekly|recurring|renewal|subscription|dues|unlimited|plan|retainer|commitment|rounds)\b/i;

// Guest passes / drop-ins are SMALL charges (typically $10–$30 at the gym). A
// short access window alone does NOT make a guest pass: PushPress also bills
// real memberships with partial/short windows (e.g. Marla Hudnall's $299
// charges for a Jul 9–29 window when a plan starts or changes mid-cycle).
// Anything above this ceiling is priced like a membership, so the span rule
// must fall through to the membership rules instead of returning Guest Pass.
// $75 sits safely between observed passes (≤ $30) and the cheapest membership ($99).
const GUEST_PASS_MAX_USD = 75;

// A membership bill covers one billing cycle: 28 days, or a calendar month at
// most. A charge covering more than this was paid up front for the whole
// stretch — a 6-week challenge (42 days), a 6- or 12-month prepaid plan — and
// is a one-time sale, not a monthly membership, even though PushPress stamps
// it with the same subscription fields (start_date_1, sometimes next_charge_1
// equal to the start date) as a real first monthly bill.
const PREPAID_MIN_PERIOD_DAYS = 35;

// Days of membership a charge pays for, from PushPress's billing_periods_v1
// stamp: {"v":1,"p":{"sub_…":["2026-10-14","2026-11-25"]}}. Stamped on every
// PushPress charge since 2026-09-20; null on older charges, which keep the
// rules below unchanged. The longest period wins if one charge pays several.
function billingPeriodDays(raw: string | undefined): number | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { p?: Record<string, unknown> };
    let longest: number | null = null;
    for (const period of Object.values(parsed.p ?? {})) {
      if (!Array.isArray(period) || period.length < 2) continue;
      const from = Date.parse(`${String(period[0]).slice(0, 10)}T00:00:00Z`);
      const to = Date.parse(`${String(period[1]).slice(0, 10)}T00:00:00Z`);
      if (isNaN(from) || isNaN(to)) continue;
      const days = Math.round((to - from) / 86_400_000);
      if (longest === null || days > longest) longest = days;
    }
    return longest;
  } catch {
    return null;
  }
}

// The date a membership charge's paid period ends, from billing_periods_v1
// (latest end if one charge pays several periods). "YYYY-MM-DD" or null.
function billingPeriodEndYmd(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { p?: Record<string, unknown> };
    let latest: string | null = null;
    for (const period of Object.values(parsed.p ?? {})) {
      if (!Array.isArray(period) || period.length < 2) continue;
      const end = String(period[1]).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) continue;
      if (latest === null || end > latest) latest = end;
    }
    return latest;
  } catch {
    return null;
  }
}

/**
 * When a MEMBERSHIP charge's member is next billed, "YYYY-MM-DD", or null.
 *
 * next_charge_1 alone is not enough. On a member's signup charge PushPress
 * stamps next_charge_1 with the plan START date (Sandra Arriaza paid Nov 1 for
 * Nov 2–30 with next_charge_1 = Nov 2; the Malik and Del Rio kids paid Oct 29
 * with next_charge_1 = Oct 29), and some renewals carry no next_charge_1 at all
 * (Vartan Tolmoyan, Isaiah Quijada, Oct 2026). Both read as "no bill this
 * month" or as a phantom bill on a day already paid for, so the Projected P&L
 * ran ~$1k under the gym dashboard's PushPress schedule. The paid period's end
 * in billing_periods_v1 IS the next bill date, so take the later of the two.
 * Falls back to paid_until_1 for charges from before billing_periods_v1.
 * Only meaningful for Recurring / New Recurring charges.
 */
export function nextMembershipBillYmd(md: Stripe.Metadata | Record<string, string | undefined>): string | null {
  const next = pushPressYmd(md.next_charge_1);
  const periodEnd = billingPeriodEndYmd(md.billing_periods_v1);
  if (next && periodEnd) return next > periodEnd ? next : periodEnd;
  return next ?? periodEnd ?? pushPressYmd(md.paid_until_1);
}

// PushPress dates come as Unix seconds or ISO strings; "YYYY-MM-DD", gym time.
function pushPressYmd(raw: string | undefined): string | null {
  if (!raw) return null;
  const asInt = parseInt(raw, 10);
  if (!isNaN(asInt) && asInt > 1_000_000_000 && /^\d+$/.test(raw.trim())) {
    return new Date(asInt * 1000).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  }
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null;
}

// The same "paid up front" test for charges from before billing_periods_v1
// existed. Those carry the term in start_date_1 / end_date_1, but so does a
// commitment plan billed monthly (end_date_1 = when the commitment ends) —
// the difference is the next bill: a monthly plan always has next_charge_1
// AFTER its start, while a prepaid term has none, or one equal to the start
// date (Sean Stathatos's year, Guita Madadian's challenge). Returns the days
// covered for a prepaid-looking charge, else null.
function prepaidTermDays(md: Stripe.Metadata): number | null {
  const start = pushPressYmd(md.start_date_1);
  const end = pushPressYmd(md.end_date_1);
  if (!start || !end) return null;
  const next = pushPressYmd(md.next_charge_1);
  if (next && next > start) return null;
  return Math.round(
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000,
  );
}

// ── Recognising a Stripe payout in the bank feed ────────────────────────────
//
// The same Stripe payout can reach the bank under three different descriptors:
//   "STRIPE TRANSFER"            — the usual one
//   "PUSHPRESS"                  — the gym software, which processes via Stripe
//   "ACH CREDIT BOXING RX ..."   — BofA rendering the ACH with the MERCHANT name
// The third one (seen on the 08/07/2026 $477.80 payout into 4192) used to fall
// straight through the splitter and get stamped a plain "Transfer".
//
// canonical = descriptors that can ONLY be a Stripe payout. Those are held back
// from the generic rule engine entirely, so a blanket "Pushpress → Recurring
// Memberships" rule can never claim the whole deposit before the per-charge
// splitter sees it.
//
// The merchant-name alias is NOT canonical: an ACH credit labelled with the
// business name might genuinely be Chris moving money between his own accounts.
// Those still get a split ATTEMPT — which bails harmlessly when no Stripe payout
// matches that date + amount — and then fall through to the rules as normal.
const STRIPE_CANONICAL_DESCRIPTOR = /stripe|pushpress/i;
const STRIPE_MERCHANT_ALIAS = /boxing\s*rx/i;

/** Descriptor that can only be a Stripe payout (safe to withhold from the rule engine). */
export function isCanonicalStripeDescriptor(name?: string | null, merchantName?: string | null): boolean {
  return STRIPE_CANONICAL_DESCRIPTOR.test(`${name ?? ""} ${merchantName ?? ""}`);
}

/** Descriptor worth trying the payout splitter on, aliases included. */
export function looksLikeStripePayout(name?: string | null, merchantName?: string | null): boolean {
  const s = `${name ?? ""} ${merchantName ?? ""}`;
  return STRIPE_CANONICAL_DESCRIPTOR.test(s) || STRIPE_MERCHANT_ALIAS.test(s);
}

/**
 * Raw bank descriptors for a Stripe payout, i.e. a name/memo that is just what
 * the bank sent and carries no information a human put there — safe to overwrite
 * with "Stripe" + the member names in the payout.
 */
export const STRIPE_RAW_BANK_DESCRIPTOR =
  /STRIPE\s+DES:TRANSFER|ACH CREDIT (?:STRIPE|BOXING\s*RX) TRANSFER/i;

export type ChargeClass = "Recurring" | "New Recurring" | "One-Time" | "Guest Pass" | "Products" | "Hold Fee" | "PIF" | "PT";

/**
 * Classes that book to the One-Time income line. PIF (paid in full), PT and
 * Hold Fee can only be set by hand on the Stripe Cash Flow page; none of them is
 * a membership bill, so they book to One-Time — the same place the projection
 * (lib/stripe-mrr.ts) and the refund labels (classifyBt, applyChargeOverride)
 * already put them. They used to fall through to Recurring, which hid
 * paid-in-full and training sales inside Recurring Memberships.
 */
export const ONE_TIME_BOOKING_CLASSES: readonly string[] = ["One-Time", "PIF", "PT", "Hold Fee"];

export type StripeBookingBucket = "recurring" | "newRecurring" | "oneTime" | "guestPass" | "products";

/** The income line a charge class books to. The one rule every splitter uses. */
export function stripeBookingBucket(cls: ChargeClass): StripeBookingBucket {
  if (cls === "Guest Pass") return "guestPass";
  if (cls === "Products") return "products";
  if (cls === "New Recurring") return "newRecurring";
  if (ONE_TIME_BOOKING_CLASSES.includes(cls)) return "oneTime";
  return "recurring";
}

export type TxClass =
  | ChargeClass
  | "Refund (Recurring)"
  | "Refund (One-Time)"
  | "Refund (Guest Pass)"
  | "Refund"
  | "Adjustment"
  | "Other";

// Classify a charge (not a refund) based on its metadata.
export function classifyCharge(
  source: (Stripe.Charge & { invoice?: Stripe.Invoice | string | null }) | null,
): ChargeClass {
  if (!source) return "One-Time";

  const desc = source.description ?? "";
  const md = source.metadata ?? {};

  // PushPress stamps `last_charge_1` (the prior charge date) only once a
  // membership has billed at least once before. Its absence on a membership
  // charge means there is no prior charge → the member's very first payment →
  // a brand-new membership. Renewals always carry last_charge_1.
  const isFirstMembershipCharge = !md.last_charge_1;
  const recurringClass: ChargeClass = isFirstMembershipCharge ? "New Recurring" : "Recurring";

  // Guest pass keywords win first — separate bucket from generic one-time
  if (GUEST_PASS_KEYWORDS.test(desc)) return "Guest Pass";

  // PushPress: charges tied to a specific class on the calendar (drop-ins,
  // single class bookings) carry a calendarItemId. Members with memberships
  // don't pay per-class, so a charged calendarItemId = guest pass / drop-in.
  // Check before ONE_TIME_KEYWORDS so "Single Class" descriptions don't shadow it.
  // Guard: a new member who books their first class while signing up gets the
  // SAME calendarItemId stamped on their membership charge. next_charge_1 marks
  // it as a membership (Sandra Arriaza's $299 Nov 1 2026 VIP plan signup —
  // $59 registration + first 28 days — landed in Guest Passes without this).
  if (md.calendarItemId && !md.next_charge_1) return "Guest Pass";

  // PushPress billing_type "A" = appointment / class-booking charge (drop-in or
  // single-class purchase). Guard: if next_charge_1 is set the member has a
  // recurring appointment-based membership (e.g. PT or a semi-private plan billed
  // as appointments) — that's Recurring, not a guest pass.
  if (md.billing_type === "A" && !md.next_charge_1) return "Guest Pass";

  // One-time keywords, regardless of invoice or subscription
  if (ONE_TIME_KEYWORDS.test(desc)) return "One-Time";

  // Paid up front for more than one billing cycle → one-time sale. Checked
  // before next_charge_1 / customer_name + start_date_1 below, which both
  // read a prepaid plan as a brand-new membership: in Oct 2026 Sean
  // Stathatos's $2,069.60 year, and Abel Gallardo's and Guita Madadian's $599
  // 6-week challenges, all landed in New Recurring.
  const periodDays = billingPeriodDays(md.billing_periods_v1) ?? prepaidTermDays(md);
  if (periodDays !== null && periodDays > PREPAID_MIN_PERIOD_DAYS) return "One-Time";

  // PushPress recurring signal: next_charge_1 is set on every membership charge
  // (first charge and every renewal). New vs. renewal is decided by last_charge_1.
  if (md.next_charge_1) return recurringClass;

  // Description clearly signals a recurring membership (e.g. "UNLIMITED ROUNDS [6 Month Commitment]").
  // Check this BEFORE the end_date_1 catch-all so that commitment-plan charges — where PushPress sets
  // end_date_1 to the plan's expiry but does not set next_charge_1 on every cycle — aren't mislabeled
  // as One-Time. Use recurringClass (not hardcoded "Recurring") so first-time commitment-plan charges
  // correctly surface as "New Recurring" when last_charge_1 is absent.
  if (RECURRING_KEYWORDS.test(desc)) return recurringClass;

  // start_date_1 + end_date_1 (no next_charge_1): long spans = paid-in-full
  // membership → One-Time. Short spans are a guest pass / trial / drop-in ONLY
  // when the charge is also priced like one (≤ GUEST_PASS_MAX_USD) — PushPress
  // bills real memberships with short windows too (mid-cycle plan start/change),
  // and those must fall through to the membership rules below, not bin as a
  // pass on span alone.
  // PushPress stores end_date_1 as end-of-day (23:59:59), so a 7-day week pass
  // has a raw span of ~8.0 days, and a "KIDS BOXING - DROP IN" month pass has ~32d.
  // Use 45 days as the cutoff: real PIF memberships span months (180-225d+).
  // next_charge_1 guards against subscription first-charges reaching this
  // branch (they return recurringClass above).
  // PushPress stores dates as either Unix timestamps (int strings) or ISO date strings.
  if (source.metadata?.start_date_1 && source.metadata?.end_date_1) {
    const toTs = (raw: string): number => {
      const asInt = parseInt(raw, 10);
      return !isNaN(asInt) && asInt > 1_000_000_000
        ? asInt
        : Math.floor(new Date(raw).getTime() / 1000);
    };
    const spanDays =
      (toTs(source.metadata.end_date_1) - toTs(source.metadata.start_date_1)) / 86400;
    if (spanDays > 45) return "One-Time";
    const amountUsd = typeof source.amount === "number" ? source.amount / 100 : null;
    if (amountUsd === null || amountUsd <= GUEST_PASS_MAX_USD) return "Guest Pass";
    // Membership-priced charge with a short access window → fall through;
    // customer_name/start_date_1 below classify it as recurring.
  }

  // end_date_1 ALONE (no start) = class credits / punch card / limited package
  // with no access window. The !start_date_1 guard keeps the short-window
  // membership fall-through above from being swallowed here.
  if (source.metadata?.end_date_1 && !source.metadata?.start_date_1) return "One-Time";

  // billing_type "C" with no start_date_1 = standalone purchase (PIF, merch, service fee).
  // Membership first-charges have start_date_1; lump-sum one-offs don't.
  if (source.metadata?.billing_type === "C" && !source.metadata?.start_date_1) return "One-Time";

  // PushPress membership first charge: customer_name + start_date_1 = ongoing
  // membership. New vs. renewal decided by last_charge_1.
  if (md.customer_name && md.start_date_1) return recurringClass;

  // Unnamed charge with billing_type "C" = anonymous one-off (supplement, merch, etc.)
  if (md.billing_type === "C") return "One-Time";

  // start_date_1 alone (no customer_name): PushPress subscription, no name attached.
  if (md.start_date_1) return recurringClass;

  const invoice = source.invoice;
  if (invoice && typeof invoice === "object") {
    // In Stripe SDK v22+, invoice.parent.type === "subscription_details" is the
    // canonical way to tell if an invoice is backed by a subscription, regardless
    // of billing_reason. Check this first so "manual" subscription invoices don't
    // fall through to the One-Time default below.
    if (invoice.parent?.type === "subscription_details") {
      return invoice.billing_reason === "subscription_create" ? "New Recurring" : "Recurring";
    }
    // Fallback for older invoices where parent may not be populated.
    if (invoice.billing_reason === "subscription_create") return "New Recurring";
    if (
      invoice.billing_reason === "subscription_cycle" ||
      invoice.billing_reason === "subscription_update"
    )
      return "Recurring";
    // Manual invoice with no subscription parent = standalone charge (paid-in-full, etc.)
  }

  return "One-Time";
}

// Classify a balance transaction (charge OR refund).
// For refunds, caller passes the resolved underlying Charge as `source` so we can
// inherit the original classification.
export function classifyBt(
  bt: Stripe.BalanceTransaction,
  source: (Stripe.Charge & { invoice?: Stripe.Invoice | string | null }) | null,
): TxClass {
  if (bt.type === "refund") {
    if (!source || !source.metadata) return "Refund";
    const origClass = classifyCharge(source);
    if (origClass === "Recurring" || origClass === "New Recurring") return "Refund (Recurring)";
    if (origClass === "Guest Pass") return "Refund (Guest Pass)";
    return "Refund (One-Time)";
  }
  if (bt.type === "adjustment") return "Adjustment";
  if (bt.type !== "charge" && bt.type !== "payment") return "Other";
  return classifyCharge(source);
}
