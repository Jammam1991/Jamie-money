// Stripe recurring-membership MRR computation. Shared by /api/stripe/mrr
// (browser-fed by the in-app budget page) and by lib/business-budget-data.ts
// (server-fed by /api/business/budget for external consumers like the gym
// dashboard). Same numbers, two callers.
//
// Algorithm: walk the last ~35 days of Stripe balance transactions, identify
// PushPress recurring charges by the `next_charge_1` / `start_date_1`
// metadata, and bucket them into "already billed this calendar month" vs
// "still coming this calendar month."

import Stripe from "stripe";
import { classifyCharge, nextMembershipBillYmd, type ChargeClass } from "./stripe-classify";
import { fetchPayoutBalanceTransactions, preloadPayoutBalanceTransactions } from "./stripe-payout-txns";

// One individual charge inside a member's monthly row. `alreadyPaidDetails`
// merges every charge a member made in the deposit month into a single amount —
// correct for "what did this member pay this month", but WRONG as a per-cycle
// due, because PushPress bills every 28 days and a member can legitimately be
// charged twice in one calendar month (see project_pushpress_28day_billing).
// The deposit forecast needs the individual charges to recover one cycle's dues.
export type StripeChargeSlice = {
  date: string;       // YYYY-MM-DD the card was charged
  amount: number;     // gross, net of refunds
  netAmount: number;  // after Stripe fees, net of refunds
  recurring: boolean; // classified Recurring / New Recurring (vs one-time, guest pass, product)
};

export type StripeMrrDetail = {
  name: string;
  amount: number;        // gross (what the card was charged)
  netAmount?: number;    // after Stripe fees (actual payout); estimated for upcoming charges
  nextChargeDate: string;
  charges?: StripeChargeSlice[]; // the individual charges merged into `amount`, newest first
  invoiceIds?: string[]; // PushPress invoice IDs on this charge — used for parent/child billing match
  email?: string;        // billing email — used to link parent payer ↔ child member
  note?: string;         // secondary name (child member name when parent is payer) or charge description
  customerId?: string;   // Stripe customer id (cus_…) — used to deep-link to the customer's Stripe profile
};

export type StripeMrrResult = {
  upcomingThisMonth: number;        // already + stillComing for current calendar month
  stillComingTotal: number;          // charges expected before end of month
  chargeHistoryMonthly: number;      // 3-month rolling avg (fallback)
  stillComingDetails: StripeMrrDetail[];
  alreadyPaidDetails: StripeMrrDetail[];   // Recurring Memberships (renewals + first charges)
  newRecurringPaidDetails: StripeMrrDetail[]; // subset of alreadyPaidDetails: first-ever membership charges
  oneTimePaidDetails: StripeMrrDetail[];   // One-Time charges
  guestPassPaidDetails: StripeMrrDetail[]; // Guest Passes
  productsPaidDetails: StripeMrrDetail[];  // Product sales (only via charge-class overrides)
  // Categorized pending amounts (for projection breakdown by income type)
  recurringGross: number;           // already-paid recurring membership charges (for expected monthly total)
  recurringPending: number;
  newRecurringGross: number;        // already-paid first-time membership charges
  newRecurringPending: number;
  oneTimePending: number;
  guestPassPending: number;
  productsPending: number;
};

// `overrides` = manual/auto classification corrections keyed by Stripe charge id
// (stripe_charge_overrides). The payout auto-split books with these applied, so
// passing them here keeps the per-bucket totals consistent with what the books
// will eventually show. Omitting them preserves the previous computed-only behavior.
export async function computeStripeMrr(
  now: Date = new Date(),
  overrides?: Map<string, ChargeClass>,
  // chargeId → "YYYY-MM": forces which month a charge's deposit is counted in,
  // overriding the settlement estimate below (manual corrections from the
  // Stripe Cash Flow page).
  depositOverrides?: Map<string, string>,
  // chargeClock: gate still-coming renewals on their CHARGE date instead of
  // their estimated deposit date — for the Earned basis, where a charge made
  // on the 30th belongs to this month even though its payout lands next month.
  // Only the still-coming gate moves; already-paid buckets stay deposit-dated.
  opts?: { chargeClock?: boolean },
): Promise<StripeMrrResult> {
  const empty: StripeMrrResult = {
    upcomingThisMonth: 0,
    stillComingTotal: 0,
    chargeHistoryMonthly: 0,
    stillComingDetails: [],
    alreadyPaidDetails: [],
    newRecurringPaidDetails: [],
    oneTimePaidDetails: [],
    guestPassPaidDetails: [],
    productsPaidDetails: [],
    recurringGross: 0,
    recurringPending: 0,
    newRecurringGross: 0,
    newRecurringPending: 0,
    oneTimePending: 0,
    guestPassPending: 0,
    productsPending: 0,
  };

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey) return empty;

  const stripe = new Stripe(stripeKey, { timeout: 20000 });

  // Start of today (not the exact moment) is the lower bound for "still coming".
  // PushPress next-charge dates are date-only (midnight); comparing against the
  // exact current time would drop a charge due TODAY the instant the clock ticks
  // past its midnight — so a member billing today (or tonight, once UTC rolls to
  // the next day) wrongly disappears from the projection until the charge posts.
  //
  // The calendar (today, this month) is California's: the server runs on UTC,
  // so after 4-5pm Pacific on a month's last day `now.getMonth()` already said
  // next month, and every "already paid / still coming" number jumped to next
  // month's window hours early. A caller's past-month "last moment" stays in
  // its own month and day when read this way.
  const cal = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const todayStart = Math.floor(new Date(cal.getFullYear(), cal.getMonth(), cal.getDate()).getTime() / 1000);
  const monthStart = Math.floor(new Date(cal.getFullYear(), cal.getMonth(), 1).getTime() / 1000);
  const monthEnd   = Math.floor(new Date(cal.getFullYear(), cal.getMonth() + 1, 0, 23, 59, 59).getTime() / 1000);
  // Look back 40 days: enough to cover a full month PLUS the ~2-business-day
  // settlement lag, so a late-prior-month charge that DEPOSITS early this month
  // is still fetched and correctly counted in this month (see settlementTs).
  const windowStart = Math.floor(new Date(now.getTime() - 40 * 86400 * 1000).getTime() / 1000);
  // Upper edge: a few days past the month. Stripe lists newest first and this
  // reads at most 1,000 rows, so a month three or more back used to be reached
  // only after every newer charge — never, at 300+ charges a month — and its
  // paid-member lists came back short or empty. Nothing charged after the
  // month ends can deposit inside it.
  const windowEnd = monthEnd + 5 * 86400;

  // Estimate when a charge's Stripe payout actually DEPOSITS into the bank.
  // Stripe US standard payouts arrive ~2 business days after the charge, and
  // weekend charges roll into the next business day's batch. Observed pattern
  // (Jul 2026): Thu/Fri charges → the following Tue deposit; Sat/Sun/Mon → the
  // following Wed deposit. We classify every charge by the month its CASH lands
  // — not the month it was billed — so it lines up with the books (which post
  // income when the payout deposit settles and gets auto-split). Without this,
  // a Jul 30 charge (deposits Aug) was counted in July, and a Jun 30 charge
  // (deposits Jul) was missed — the source of the "charges + deposits" double
  // count on the Projected P&L.
  const addBusinessDays = (ts: number, n: number): number => {
    const d = new Date(ts * 1000);
    let added = 0;
    while (added < n) {
      d.setDate(d.getDate() + 1);
      const dow = d.getDay();
      if (dow !== 0 && dow !== 6) added++;
    }
    return Math.floor(d.getTime() / 1000);
  };
  const settlementTs = (chargeTs: number): number => addBusinessDays(chargeTs, 2);
  const stillComingGateTs = (chargeTs: number): number =>
    opts?.chargeClock ? chargeTs : settlementTs(chargeTs);
  const currentMonthKey = `${cal.getFullYear()}-${String(cal.getMonth() + 1).padStart(2, "0")}`;

  let upcomingThisMonth = 0;
  let stillComingTotal = 0;
  type BucketEntry = { name: string; amount: number; netAmount: number; chargeDate: string; invoiceIds: string[]; email?: string; note?: string; customerId?: string; custKey?: string; charges: StripeChargeSlice[] };
  const stillComing        = new Map<string, { nextChargeTs: number; amountCents: number; name: string; customerId?: string }>();
  const alreadyThisMonth   = new Map<string, BucketEntry>();
  // Every customer with a Recurring / New Recurring charge anywhere in the
  // look-back window — regardless of which month that charge's payout DEPOSITS
  // in. This is what makes someone an existing member, and it is the right test
  // for "is this pending charge a renewal or a first charge". Deposit-month
  // membership is not: a member billed on the 20th of last month deposited last
  // month, yet their next charge is plainly a renewal.
  const recurringHistoryKeys = new Set<string>();
  // Newest real charge timestamp per customer. Used to drop a STALE
  // next_charge_1 stamp that names a billing cycle which has already run.
  const lastChargeTsByCust = new Map<string, number>();
  const newRecurringThisMonth = new Map<string, BucketEntry>();
  const oneTimeThisMonth   = new Map<string, BucketEntry>();
  const guestPassThisMonth = new Map<string, BucketEntry>();
  const productsThisMonth  = new Map<string, BucketEntry>();

  // The estimate above is only a guess, and it is wrong at month edges: Stripe
  // now pays out ON `available_on`, so the extra business day pushed every
  // charge paid out on the month's last business day into the next month.
  // Sep 2026: $2,464.50 that landed in the bank on Sep 30 (and was booked in
  // September) also showed in October's projection. Payouts that have already
  // arrived settle the question, so read the real dates for the ones near
  // either edge of the month — a handful of payouts, not the whole month's.
  const paidOutArrival = await loadEdgePayoutArrivals(stripe, monthStart, monthEnd);

  try {
    let hasMore = true;
    let startingAfter: string | undefined;
    let pages = 0;
    const MAX_PAGES = 10; // 1000 transactions max — gym has 300+ charges/month

    while (hasMore && pages < MAX_PAGES) {
      pages++;
      const page = await stripe.balanceTransactions.list({
        created: { gte: windowStart, lte: windowEnd },
        limit: 100,
        expand: ["data.source", "data.source.payment_intent"],
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });

      for (const bt of page.data) {
        if (bt.type !== "charge" && bt.type !== "payment") continue;
        const source = bt.source as (Stripe.Charge & { metadata?: Record<string, string> }) | null;
        if (!source) continue;
        // PushPress sometimes stamps member metadata (customer_name, invoice_id,
        // email) on the PaymentIntent only — the Charge created from it doesn't
        // automatically inherit it. Fall back to the PaymentIntent's metadata
        // whenever the Charge's own copy is missing a field.
        const piMetadata =
          source.payment_intent && typeof source.payment_intent === "object"
            ? (source.payment_intent as Stripe.PaymentIntent).metadata
            : undefined;
        const metadata = { ...piMetadata, ...source.metadata };

        // Real Stripe customer id (cus_…) when present — used to deep-link the
        // reconcile UI straight to the customer's Stripe dashboard profile.
        const customerId =
          typeof source.customer === "string" ? source.customer
          : (source.customer && typeof source.customer === "object") ? (source.customer as Stripe.Customer).id
          : undefined;

        let custKey: string;
        if (customerId) custKey = customerId;
        else custKey = source.billing_details?.name ?? metadata?.customer_name ?? `anon-${bt.id}`;

        const billingName    = (source.billing_details?.name as string | undefined)?.trim();
        const customerName   = (metadata?.customer_name as string | undefined)?.trim();
        const dispName = billingName || customerName || custKey;
        // When billing name (payer) differs from PushPress customer name (member),
        // surface the secondary as a note — common for parent paying for child's drop-in.
        const secondaryName  = billingName && customerName && billingName !== customerName ? customerName : undefined;

        // Classify the charge using the full shared logic (description + metadata + invoice).
        // A manual/auto override on the charge wins, same as the payout auto-split.
        const cls: ChargeClass =
          (source.id ? overrides?.get(source.id) : undefined) ??
          classifyCharge(source as Stripe.Charge & { invoice?: Stripe.Invoice | string | null });

        // Record membership + recency for EVERY charge in the window, not just
        // the ones depositing this month — see recurringHistoryKeys above.
        if (cls === "Recurring" || cls === "New Recurring") recurringHistoryKeys.add(custKey);
        const prevChargeTs = lastChargeTsByCust.get(custKey);
        if (prevChargeTs === undefined || bt.created > prevChargeTs) {
          lastChargeTsByCust.set(custKey, bt.created);
        }

        // Count this charge in the month its payout DEPOSITS, not the month it
        // was billed — matching how the books post Stripe income (by deposit).
        // Prefer Stripe's own `available_on` (when the funds become payable), plus
        // ~1 business day of payout transit to the bank; fall back to the
        // charge-date + 2-business-day estimate if available_on is missing.
        // A manual deposit-month override (from the Stripe Cash Flow page) wins
        // over the estimate entirely, forcing the charge into the chosen month.
        const depositMonthOverride = source.id ? depositOverrides?.get(source.id) : undefined;
        // A charge whose payout has already landed near a month edge uses the
        // payout's real arrival date instead (see loadEdgePayoutArrivals).
        const depositTs = paidOutArrival.get(bt.id) ?? (bt.available_on
          ? addBusinessDays(bt.available_on, 1)
          : settlementTs(bt.created));
        const depositsThisMonth = depositMonthOverride
          ? depositMonthOverride === currentMonthKey
          : depositTs >= monthStart && depositTs <= monthEnd;
        if (depositsThisMonth) {
          // PushPress stores the invoice ID in metadata.invoice_id for subscription charges,
          // but for guest checkouts it only appears in the description ("Invoice #inv_xxx…").
          const invoiceId =
            metadata?.invoice_id ||
            (source.description as string | undefined)?.match(/\binv_[a-zA-Z0-9]+/)?.[0];
          const chargeEmail =
            (source.billing_details?.email as string | undefined)?.toLowerCase().trim() ||
            (metadata?.email as string | undefined)?.toLowerCase().trim();
          // Net out refunds. A Stripe refund posts as its OWN balance transaction
          // (bt.type === "refund"), which the loop skips above — so without this the
          // projection would count a refunded charge at full gross. The expanded
          // source charge carries its current amount_refunded (reflects refunds made
          // any time up to now, even after the charge date), so subtract it here.
          const refundedCents =
            typeof source.amount_refunded === "number" ? source.amount_refunded : 0;
          const refundNote =
            refundedCents > 0 ? `Refunded $${(refundedCents / 100).toLocaleString()}` : undefined;
          const chargeNote =
            refundNote ?? secondaryName ?? (source.description as string | undefined)?.trim() ?? undefined;
          const chargeDate = new Date(bt.created * 1000).toISOString().slice(0, 10);
          const entry: BucketEntry = {
            name: dispName,
            amount: (bt.amount - refundedCents) / 100,
            netAmount: (bt.net - refundedCents) / 100,
            chargeDate,
            invoiceIds: invoiceId ? [invoiceId] : [],
            email: chargeEmail,
            note: chargeNote,
            customerId,
            custKey,
            charges: [{
              date: chargeDate,
              amount: (bt.amount - refundedCents) / 100,
              netAmount: (bt.net - refundedCents) / 100,
              recurring: cls === "Recurring" || cls === "New Recurring",
            }],
          };
          const merge = (ex: BucketEntry | undefined): BucketEntry => ({
            ...entry,
            amount:     (ex?.amount     ?? 0) + entry.amount,
            netAmount:  (ex?.netAmount  ?? 0) + entry.netAmount,
            // Balance transactions arrive newest-first, so without this the
            // merged row would end up stamped with the member's OLDEST charge.
            chargeDate: ex && ex.chargeDate > entry.chargeDate ? ex.chargeDate : entry.chargeDate,
            invoiceIds: [...(ex?.invoiceIds ?? []), ...entry.invoiceIds],
            charges:    [...(ex?.charges ?? []), ...entry.charges],
            email:      ex?.email ?? entry.email,
            note:       ex?.note ?? entry.note,
            customerId: ex?.customerId ?? entry.customerId,
          });
          if (cls === "Recurring" || cls === "New Recurring") {
            // Recurring = one logical subscription per member → merge a member's
            // multiple charges into a single monthly row (keyed by customer).
            alreadyThisMonth.set(custKey, merge(alreadyThisMonth.get(custKey)));
            // First-ever membership charges ALSO go into their own bucket so the
            // "New Recurring Memberships" P&L row can pull its numbers from Stripe.
            // Kept as a subset (not moved out) so alreadyPaidDetails / MRR totals
            // and the reconcile member list keep their existing semantics.
            if (cls === "New Recurring") {
              newRecurringThisMonth.set(custKey, merge(newRecurringThisMonth.get(custKey)));
            }
          } else if (cls === "Products") {
            // Product sales (merch/supplements) — keyed per-charge like one-time.
            productsThisMonth.set(bt.id, entry);
          } else if (cls === "Guest Pass") {
            // One-Time / Guest Pass = discrete purchases. Key per-charge (bt.id)
            // so each payment is its own row that reconciles 1:1 to a PushPress
            // charge — NOT summed into one misleading line (e.g. $150 + $450 = $600).
            guestPassThisMonth.set(bt.id, entry);
          } else {
            // One-Time (and any unrecognised class)
            oneTimeThisMonth.set(bt.id, entry);
          }
        }

        // Determine the upcoming charge date.
        // Primary:  next_charge_1 — PushPress sets this to the literal next billing date.
        // Fallback: paid_until_1  — when the current payment period expires; used when
        //           next_charge_1 is in the past (e.g. a pre-payment where plan start =
        //           next_charge_1 but no second charge was created on that date).
        const toTs = (raw: string | undefined): number => {
          if (!raw) return NaN;
          const asInt = parseInt(raw, 10);
          return !isNaN(asInt) && asInt > 1_000_000_000
            ? asInt
            : Math.floor(new Date(raw).getTime() / 1000);
        };
        // Membership charges read the real next bill date (billing period end
        // when next_charge_1 is missing or just the plan start — see
        // nextMembershipBillYmd). Other classes keep the raw stamp.
        const membershipNext =
          cls === "Recurring" || cls === "New Recurring" ? nextMembershipBillYmd(metadata) : null;
        const nextChargeTs1 = toTs(membershipNext ?? metadata?.next_charge_1);
        const paidUntilTs   = toTs(metadata?.paid_until_1);
        // Use next_charge_1 if it's today or later; otherwise fall back to paid_until_1.
        // (todayStart, not nowTs, so a charge due today still counts until it posts.)
        const upcomingTs = (!isNaN(nextChargeTs1) && nextChargeTs1 >= todayStart)
          ? nextChargeTs1
          : (!isNaN(paidUntilTs) && paidUntilTs >= todayStart ? paidUntilTs : NaN);
        // A still-coming charge counts this month only if its DEPOSIT lands this
        // month. A charge billed in the last ~2 business days deposits next month,
        // so exclude it (it will be counted then). Mirrors the deposit-date rule
        // used for already-posted charges above.
        if (!isNaN(upcomingTs) && stillComingGateTs(upcomingTs) <= monthEnd) {
          const ex = stillComing.get(custKey);
          if (!ex || upcomingTs > ex.nextChargeTs) {
            stillComing.set(custKey, { nextChargeTs: upcomingTs, amountCents: bt.amount, name: dispName, customerId });
          }
        }
      }

      hasMore = page.has_more;
      if (page.data.length > 0) startingAfter = page.data[page.data.length - 1].id;
    }

    // Reconcile one-time charges that have a future recurring charge — those
    // were just missing `next_charge_1` on the specific charge but ARE
    // recurring members. Move them to the recurring bucket (merged by customer).
    // One-time entries are keyed per-charge (bt.id) now, so match on the entry's
    // stored custKey and collapse all of a recurring member's charges together.
    for (const [chargeKey, entry] of oneTimeThisMonth.entries()) {
      const custKey = entry.custKey;
      if (custKey && stillComing.has(custKey)) {
        const ex = alreadyThisMonth.get(custKey);
        alreadyThisMonth.set(custKey, {
          name: entry.name,
          amount:     (ex?.amount     ?? 0) + entry.amount,
          netAmount:  (ex?.netAmount  ?? 0) + entry.netAmount,
          chargeDate: ex && ex.chargeDate > entry.chargeDate ? ex.chargeDate : entry.chargeDate,
          invoiceIds: [...(ex?.invoiceIds ?? []), ...entry.invoiceIds],
          // These slices stay flagged recurring:false — the deposit forecast
          // prefers the member's real recurring charges when deriving one
          // cycle's dues, so a folded-in drop-in can't inflate the projection.
          charges:    [...(ex?.charges ?? []), ...entry.charges],
          email:      ex?.email ?? entry.email,
          customerId: ex?.customerId ?? entry.customerId,
          custKey,
        });
        oneTimeThisMonth.delete(chargeKey);
      }
    }

    // Build an authoritative "next real charge" map from LIVE Stripe
    // subscriptions. A subscription's current billing schedule is fresher than
    // the next_charge_1 metadata stamped on an older charge: when a member's
    // plan is rescheduled, paused, or still pending activation, the old charge
    // keeps carrying a now-stale next_charge_1. The live subscription lets us
    // (a) DROP stale projections whose true next bill is in a later month, and
    // (b) FILL gaps for members whose recent charges lacked metadata.
    const subNext = new Map<string, { nextChargeTs: number; amountCents: number; name: string; customerId?: string }>();
    try {
      // trialing/past_due included so pending-activation and retrying members
      // are represented by their real schedule, not stale charge metadata.
      for (const status of ['active', 'trialing', 'past_due'] as const) {
        let subHasMore = true;
        let subAfter: string | undefined;
        while (subHasMore) {
          const subPage = await stripe.subscriptions.list({
            status,
            limit: 100,
            expand: ['data.customer'],
            ...(subAfter ? { starting_after: subAfter } : {}),
          });
          for (const sub of subPage.data) {
            // Pause-collected subscriptions won't actually bill — ignore them.
            if (sub.pause_collection) continue;
            // current_period_end lives on SubscriptionItem in this Stripe SDK
            // version; during a trial it equals the first real charge date.
            const nextTs = sub.items.data[0]?.current_period_end;
            if (!nextTs) continue;
            const customer = typeof sub.customer === 'object'
              ? (sub.customer as Stripe.Customer)
              : null;
            if (!customer) continue;
            const custKey = customer.id;
            const name = customer.name?.trim() || customer.email?.trim() || custKey;
            const amountCents = sub.items.data.reduce(
              (sum, item) => sum + (item.price?.unit_amount ?? 0) * (item.quantity ?? 1),
              0,
            );
            // Keep the SOONEST upcoming bill across a customer's subscriptions,
            // so a far-future plan never masks a real charge landing this month.
            const ex = subNext.get(custKey);
            if (!ex || nextTs < ex.nextChargeTs) {
              subNext.set(custKey, { nextChargeTs: nextTs, amountCents, name, customerId: customer.id });
            }
          }
          subHasMore = subPage.has_more;
          if (subPage.data.length > 0) subAfter = subPage.data[subPage.data.length - 1].id;
        }
      }
    } catch (subErr) {
      console.error('[stripe/mrr] subscription fetch failed:', subErr);
    }

    // (a) Drop stale metadata projections — but ONLY when a live subscription
    // actually contradicts them. PushPress pushes one-off charges into Stripe
    // rather than maintaining Stripe Subscription objects for member billing
    // (see lib/stripe-upcoming-payouts.ts), so this account carries at most a
    // small handful of real Subscription objects — "no live subscription" is
    // the NORMAL case for a legitimate PushPress member, not evidence they
    // cancelled. Treating it as cancellation-evidence previously deleted
    // nearly every stillComing projection (only ~1 live subscription exists
    // account-wide). So: drop only when a live subscription DOES exist and
    // proves the true next bill is in a later month (rescheduled / pending
    // activation / pre-paid). Actual cancelled/ex-members are cleared
    // manually via the reconcile view's "Cancelled / ex-member" action.
    for (const custKey of [...stillComing.keys()]) {
      const live = subNext.get(custKey);
      if (live && live.nextChargeTs > monthEnd) stillComing.delete(custKey);
    }

    // (b) Supplement: members whose live subscription bills this month but who
    // weren't already captured (charge lacked next_charge_1 metadata, or the
    // last charge fell outside the 35-day look-back window).
    for (const [custKey, live] of subNext) {
      // Same deposit-date rule: bill date must be today-or-later AND its payout
      // must deposit before month-end, else it belongs to next month.
      if (live.nextChargeTs < todayStart || stillComingGateTs(live.nextChargeTs) > monthEnd) continue;
      if (stillComing.has(custKey)) continue;
      stillComing.set(custKey, { nextChargeTs: live.nextChargeTs, amountCents: live.amountCents, name: live.name, customerId: live.customerId });
    }

    // De-dup by BILLING OCCURRENCE, not by member.
    //
    // The old rule deleted every member from "still coming" who already had a
    // charge DEPOSIT this month. That was wrong twice over:
    //   1. PushPress bills every 28 days, so a member is legitimately charged
    //      twice in one calendar month (Aug 1 and Aug 29) — and on a deposit
    //      basis a Jul 30 charge lands in August too. Those second charges are
    //      real money and were being dropped.
    //   2. The pending classification below tests those same two maps, so
    //      emptying them of every already-posted member forced `recurringPending`
    //      to exactly 0 on every single run since it was introduced. The Budget
    //      page's Recurring Memberships row is `max(actual, recurringGross) +
    //      recurringPending`, so it showed deposited-so-far only and gave no
    //      credit at all for the renewals still to bill that month.
    //
    // A charge already counted in `alreadyThisMonth` is in the PAST, and every
    // still-coming entry is dated today-or-later, so the two can never be the
    // same billing occurrence. The one genuine duplicate is a stale
    // next_charge_1 naming a cycle that has already run — drop only that.
    for (const [custKey, { nextChargeTs }] of [...stillComing]) {
      const lastChargeTs = lastChargeTsByCust.get(custKey);
      if (lastChargeTs !== undefined && lastChargeTs >= nextChargeTs) {
        stillComing.delete(custKey);
      }
    }

    let alreadyTotal = 0;
    for (const { amount } of alreadyThisMonth.values()) alreadyTotal += amount;
    let upcomingTotal = 0;
    for (const { amountCents } of stillComing.values()) upcomingTotal += amountCents / 100;
    stillComingTotal = Math.round(upcomingTotal);
    upcomingThisMonth = Math.round(alreadyTotal + upcomingTotal);
  } catch (err) {
    console.error("[stripe/mrr] expand loop failed:", err);
  }

  // Fallback rolling 3-mo avg.
  let chargeHistoryMonthly = 0;
  try {
    const threeMonthsAgoTs = Math.floor(new Date(cal.getFullYear(), cal.getMonth() - 3, 1).getTime() / 1000);
    const thisMonthStartTs = Math.floor(new Date(cal.getFullYear(), cal.getMonth(), 1).getTime() / 1000);
    let historicalTotal = 0;
    let hasMore = true;
    let startingAfter: string | undefined;
    while (hasMore) {
      const page = await stripe.balanceTransactions.list({
        created: { gte: threeMonthsAgoTs, lt: thisMonthStartTs },
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      for (const bt of page.data) {
        // Count charges/payments and subtract refunds (a refund posts as its own
        // bt with negative net) so the rolling-average fallback is also refund-aware.
        if (bt.type === "charge" || bt.type === "payment" || bt.type === "refund") historicalTotal += bt.net / 100;
      }
      hasMore = page.has_more;
      if (page.data.length > 0) startingAfter = page.data[page.data.length - 1].id;
    }
    chargeHistoryMonthly = Math.round(historicalTotal / 3);
  } catch (err) {
    console.error("[stripe/mrr] history loop failed:", err);
  }

  const stillComingDetails = [...stillComing.values()]
    .sort((a, b) => b.amountCents - a.amountCents)
    .map(({ name, amountCents, nextChargeTs, customerId }) => {
      const gross = Math.round(amountCents) / 100;
      // Estimated net for upcoming charges: standard Stripe rate 2.9% + $0.30
      const estimatedNet = Math.round((gross * 0.971 - 0.30) * 100) / 100;
      return {
        name,
        amount: gross,
        netAmount: estimatedNet,
        nextChargeDate: new Date(nextChargeTs * 1000).toISOString().slice(0, 10),
        customerId,
      };
    });

  const toDetails = (map: Map<string, BucketEntry>) =>
    [...map.values()]
      .sort((a, b) => b.amount - a.amount)
      .map(({ name, amount, netAmount, chargeDate, invoiceIds, email, note, customerId, charges }) => ({
        name,
        amount:    Math.round(amount    * 100) / 100,
        netAmount: Math.round(netAmount * 100) / 100,
        nextChargeDate: chargeDate,
        invoiceIds,
        email,
        note,
        customerId,
        charges: [...charges].sort((a, b) => b.date.localeCompare(a.date)),
      }));

  const alreadyPaidDetails      = toDetails(alreadyThisMonth);
  const newRecurringPaidDetails = toDetails(newRecurringThisMonth);
  const oneTimePaidDetails      = toDetails(oneTimeThisMonth);
  const guestPassPaidDetails    = toDetails(guestPassThisMonth);
  const productsPaidDetails     = toDetails(productsThisMonth);

  // Categorize pending (still-coming) charges by type.
  //
  // "Existing member" = the customer has a recurring charge somewhere in the
  // look-back window, so their next charge is a RENEWAL. It is NOT "one of their
  // charges deposited this month": most renewals due in the back half of a month
  // belong to members whose last charge deposited LAST month, and testing
  // deposit-month membership filed every one of them under "new" — which the
  // Budget page ignores entirely, so the money vanished off the P&L.
  // Only a customer with no recurring history at all (e.g. one surfaced solely by
  // the live-subscription sweep) is treated as a first-ever charge.
  let recurringPending = 0;
  let newRecurringPending = 0;
  for (const [custKey, { amountCents }] of stillComing) {
    const pending = Math.round(amountCents) / 100;
    if (recurringHistoryKeys.has(custKey)) {
      recurringPending += pending;
    } else {
      newRecurringPending += pending;
    }
  }

  // Calculate already-paid recurring gross from alreadyPaidDetails
  const recurringGross = Math.round(alreadyPaidDetails.reduce((sum, d) => sum + d.amount, 0));
  const newRecurringGross = Math.round(newRecurringPaidDetails.reduce((sum, d) => sum + d.amount, 0));

  return {
    upcomingThisMonth,
    stillComingTotal,
    chargeHistoryMonthly,
    stillComingDetails,
    alreadyPaidDetails,
    newRecurringPaidDetails,
    oneTimePaidDetails,
    guestPassPaidDetails,
    productsPaidDetails,
    recurringGross,
    recurringPending: Math.round(recurringPending),
    newRecurringGross,
    newRecurringPending: Math.round(newRecurringPending),
    oneTimePending: 0,  // one-time charges are paid immediately, no pending
    guestPassPending: 0,  // guest passes don't have pending; they're paid immediately
    productsPending: 0,   // products don't have pending; they're paid immediately
  };
}

// balance-transaction id → arrival time of the payout that carried it, for
// every PAID payout landing within a week of either edge of the
// month. Only the edges matter: a charge paid out mid-month is in the month on
// any clock, and one not paid out yet has no real date to read. Manual payouts
// are rebuilt from the balance (lib/stripe-payout-txns.ts); any failure
// returns what it has — the caller falls back to the estimate.
async function loadEdgePayoutArrivals(
  stripe: Stripe,
  monthStart: number,
  monthEnd: number,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const WEEK = 7 * 86400;
  const windows = [
    { gte: monthStart - WEEK, lt: monthStart + WEEK },
    { gte: monthEnd - WEEK, lt: monthEnd + WEEK },
  ];
  try {
    const payouts: Stripe.Payout[] = [];
    for (const arrival_date of windows) {
      for await (const p of stripe.payouts.list({ status: "paid", arrival_date, limit: 100 })) {
        if (!payouts.some((q) => q.id === p.id)) payouts.push(p);
      }
    }
    await preloadPayoutBalanceTransactions(stripe, payouts);
    await Promise.all(
      payouts.map(async (p) => {
        try {
          const txns = await fetchPayoutBalanceTransactions(stripe, p);
          if (!txns.ok) return;
          for (const bt of txns.data) {
            // A charge split across two manual payouts dates to the first.
            const prev = out.get(bt.id);
            if (prev === undefined || p.arrival_date < prev) out.set(bt.id, p.arrival_date);
          }
        } catch {
          // One payout's list failing just leaves its charges on the estimate.
        }
      }),
    );
  } catch {
    // Stripe unavailable — every charge keeps the estimate.
  }
  return out;
}
