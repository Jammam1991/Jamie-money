/**
 * Which Stripe charge classifications belong to which income category.
 *
 * A single Stripe payout auto-splits across several income rows (e.g. $944.85
 * = $199 Recurring + $750 One-Time + $25 Guest Pass, net of fees), so a row's
 * "Stripe Sep 10" line is only ITS SLICE of that day's deposit, never the full
 * payout. To list the members behind that slice, filter the payout's charges
 * down to the classifications that feed the row.
 *
 * Plain module (no "use client") so both the server-rendered Overview and the
 * client-side Budget screen can read the same map.
 */

// A Stripe payout lands in the bank as one deposit named "Stripe" or "Stripe
// payout po_...".
const STRIPE_NAME_REGEX = /^\s*stripe(\b|\s|$)/i;
export function isStripePayout(name: string | null): boolean {
  if (!name) return false;
  return STRIPE_NAME_REGEX.test(name);
}

// Extract the po_xxx id from a tx name like "Stripe payout po_1TYF8nAVG3..."
export function extractPayoutId(name: string | null): string | null {
  if (!name) return null;
  const m = /\b(po_[A-Za-z0-9]+)/.exec(name);
  return m?.[1] ?? null;
}

export const STRIPE_ROW_CLASSES: Record<string, string[]> = {
  "Recurring Memberships": ["Recurring", "New Recurring"],
  "New Recurring Memberships": ["New Recurring"],
  // PIF / PT / Hold Fee book to One-Time (stripeBookingBucket in stripe-classify).
  "One-Time": ["One-Time", "PIF", "PT", "Hold Fee"],
  "Guest Passes": ["Guest Pass"],
};

/** True when a row's member list can be told apart from the rest of a payout. */
export function stripeRowIsKnown(rowLabel: string): boolean {
  return rowLabel === "Refunds" || rowLabel in STRIPE_ROW_CLASSES;
}

/**
 * Does this charge belong to this row? An unmapped row keeps every charge — the
 * Budget screen's long-standing fallback.
 */
export function stripeChargeInRow(rowLabel: string, classification: string): boolean {
  if (rowLabel === "Refunds") return classification.startsWith("Refund");
  const classes = STRIPE_ROW_CLASSES[rowLabel];
  return classes ? classes.includes(classification) : true;
}
