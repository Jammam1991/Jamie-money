import Stripe from "stripe";
import { pacificMidnightUnix, pacificYmdFromUnix } from "@/lib/date-utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import { classifyCharge, stripeBookingBucket, type ChargeClass } from "./stripe-classify";
import { loadChargeOverrides } from "./stripe-overrides";

// ─── Earned-basis Stripe income ────────────────────────────────────────
//
// The Business budget's "Posted" actuals count Stripe income in the month the
// PAYOUT deposited to the bank (that's how splitStripePayout books a payout —
// one bank-dated transaction, income split into buckets). The "Earned" basis
// answers a different question: how much did Stripe actually CHARGE members in
// this calendar month, regardless of which payout batch settled it?
//
// This mirrors splitStripePayout's bucketing exactly (same classifyCharge, same
// override precedence, same stripeBookingBucket rule: PIF/Hold Fee/PT → One-Time) but iterates
// every balance transaction CREATED in the month instead of the ones tied to a
// single payout. Summed across every deposit month, the earned buckets and the
// posted buckets reconcile to the same dollars — only the month they land in
// changes.

export type EarnedCharge = {
  id: string;
  chargeDate: string; // YYYY-MM-DD — when the member was charged
  gross: number;
  net: number;
  fee: number;
  customer: string | null;
  description: string | null;
};

export type EarnedBucketKey =
  | "recurring"
  | "newRecurring"
  | "oneTime"
  | "guestPass"
  | "products";

export type EarnedStripeMonth = {
  recurringGross: number;
  newRecurringGross: number;
  oneTimeGross: number;
  guestPassGross: number;
  productsGross: number;
  fees: number;
  /**
   * Refunds, on their own — NOT netted into the bucket of the charge they
   * reversed. The posted books give refunds their own income account
   * ("Sales:Refunds"), so netting them into Recurring / One-Time here made the
   * earned view subtract the same refund twice: once inside the income row and
   * again on the Refunds row, which was left posted. July 2026 lost $2,099 that
   * way, August $348. Keeping them separate mirrors how the books present them.
   */
  refundsGross: number;
  // Per-bucket charge list (for the budget row drill-down). Charges only.
  charges: Record<EarnedBucketKey, EarnedCharge[]>;
  /** Drill-down list behind `refundsGross`. */
  refundCharges: EarnedCharge[];
};

function bucketOf(cls: ChargeClass): EarnedBucketKey {
  // The same rule splitStripePayout books with, so earned and posted agree.
  return stripeBookingBucket(cls);
}

function emptyMonth(): EarnedStripeMonth {
  return {
    recurringGross: 0,
    newRecurringGross: 0,
    oneTimeGross: 0,
    guestPassGross: 0,
    productsGross: 0,
    fees: 0,
    refundsGross: 0,
    charges: { recurring: [], newRecurring: [], oneTime: [], guestPass: [], products: [] },
    refundCharges: [],
  };
}

function customerOf(source: Stripe.Charge | null): string | null {
  if (!source) return null;
  if (source.customer && typeof source.customer === "object") {
    const c = source.customer as Stripe.Customer;
    const name = c.name?.trim() || c.email?.trim();
    if (name) return name;
  }
  return (
    source.billing_details?.name?.trim() ||
    (source.metadata?.customer_name as string | undefined)?.trim() ||
    source.billing_details?.email?.trim() ||
    (source as { receipt_email?: string | null }).receipt_email?.trim() ||
    null
  );
}

// Fetch the origin charge for every refund so a refund lands in the same bucket
// as the charge it reverses (identical to splitStripePayout).
async function fetchRefundOriginCharges(
  stripe: Stripe,
  balanceTxns: Stripe.BalanceTransaction[],
): Promise<Map<string, Stripe.Charge>> {
  const ids = new Set<string>();
  for (const bt of balanceTxns) {
    if (bt.type !== "refund") continue;
    const r = bt.source as Stripe.Refund | null;
    if (typeof r?.charge === "string") ids.add(r.charge);
    else if (r?.charge && typeof r.charge === "object" && (r.charge as Stripe.Charge).id)
      ids.add((r.charge as Stripe.Charge).id);
  }
  const map = new Map<string, Stripe.Charge>();
  if (ids.size === 0) return map;
  const results = await Promise.all(
    [...ids].map((id) => stripe.charges.retrieve(id, { expand: ["invoice", "customer"] }).catch(() => null)),
  );
  for (const c of results) if (c && c.id) map.set(c.id, c);
  return map;
}

// Compute earned-basis Stripe income for a single calendar month ("YYYY-MM").
// Returns null when Stripe is not configured (caller falls back to Posted).
export async function computeEarnedStripeMonth(
  supabase: SupabaseClient,
  month: string,
): Promise<EarnedStripeMonth | null> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const stripe = new Stripe(key);
  const overrides = await loadChargeOverrides(supabase);

  const [year, mon] = month.split("-").map(Number);
  // The month in California time (midnight to midnight), not UTC.
  const startTs = pacificMidnightUnix(year, mon);
  const endTs = pacificMidnightUnix(year, mon + 1); // exclusive

  const balanceTxnData: Stripe.BalanceTransaction[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const btPage = await stripe.balanceTransactions.list({
      limit: 100,
      created: { gte: startTs, lt: endTs },
      expand: ["data.source", "data.source.invoice", "data.source.customer"],
      ...(cursor ? { starting_after: cursor } : {}),
    });
    balanceTxnData.push(...btPage.data);
    if (!btPage.has_more || btPage.data.length === 0) break;
    cursor = btPage.data[btPage.data.length - 1].id;
  }

  const refundCharges = await fetchRefundOriginCharges(stripe, balanceTxnData);
  const out = emptyMonth();

  const dateOf = (bt: Stripe.BalanceTransaction): string => pacificYmdFromUnix(bt.created);

  const add = (bucket: EarnedBucketKey, gross: number, net: number, fee: number, source: Stripe.Charge | null, bt: Stripe.BalanceTransaction) => {
    if (bucket === "recurring") out.recurringGross += gross;
    else if (bucket === "newRecurring") out.newRecurringGross += gross;
    else if (bucket === "oneTime") out.oneTimeGross += gross;
    else if (bucket === "guestPass") out.guestPassGross += gross;
    else if (bucket === "products") out.productsGross += gross;
    out.charges[bucket].push({
      id: bt.id,
      chargeDate: dateOf(bt),
      gross: Math.round(gross * 100) / 100,
      net: Math.round(net * 100) / 100,
      fee: Math.round(fee * 100) / 100,
      customer: customerOf(source),
      description: source?.description ?? bt.description ?? null,
    });
  };

  for (const bt of balanceTxnData) {
    if (bt.type === "payout") continue;
    const gross = bt.amount / 100;
    const fee = bt.fee / 100;
    const net = bt.net / 100;

    // A refund books to its OWN income account in the posted books
    // ("Sales:Refunds"), so it gets its own earned total here rather than being
    // netted into the bucket of the charge it reversed — see `refundsGross`.
    // The origin charge is still resolved, but only for the member name on the
    // drill-down row; its classification no longer decides anything.
    if (bt.type === "refund") {
      out.fees += fee;
      const r = bt.source as Stripe.Refund | null;
      const chargeId = typeof r?.charge === "string" ? r.charge
        : (r?.charge && typeof r.charge === "object" ? (r.charge as Stripe.Charge).id : null);
      const orig = chargeId ? refundCharges.get(chargeId) : null;
      out.refundsGross += gross;
      out.refundCharges.push({
        id: bt.id,
        chargeDate: dateOf(bt),
        gross: Math.round(gross * 100) / 100,
        net: Math.round(net * 100) / 100,
        fee: Math.round(fee * 100) / 100,
        customer: customerOf(orig ?? null),
        description: orig?.description ?? bt.description ?? null,
      });
      continue;
    }
    // Chargebacks/disputes (adjustments) and other non-charge balance impacts do
    // not book to income buckets in splitStripePayout — skip them here too so the
    // earned income lines mirror the posted income lines.
    if (bt.type === "adjustment") { out.fees += fee; continue; }
    if (bt.type !== "charge" && bt.type !== "payment") continue;

    out.fees += fee;
    const src = bt.source as Stripe.Charge | null;
    const cls = (src?.id && overrides.get(src.id)) || classifyCharge(src);
    add(bucketOf(cls), gross, net, fee, src, bt);
  }

  out.recurringGross = Math.round(out.recurringGross * 100) / 100;
  out.newRecurringGross = Math.round(out.newRecurringGross * 100) / 100;
  out.oneTimeGross = Math.round(out.oneTimeGross * 100) / 100;
  out.guestPassGross = Math.round(out.guestPassGross * 100) / 100;
  out.productsGross = Math.round(out.productsGross * 100) / 100;
  out.fees = Math.round(out.fees * 100) / 100;
  out.refundsGross = Math.round(out.refundsGross * 100) / 100;
  return out;
}
