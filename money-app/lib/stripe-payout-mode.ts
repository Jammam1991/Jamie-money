// How Stripe money gets to the bank — Chris's say-so, saved in money_settings.
// Plain values only (no server imports) so the Cash Flow toggle can use them.

/** "auto" reads Stripe's own payout schedule; the other two override it. */
export type StripePayoutMode = "auto" | "automatic" | "manual";

/** Manual only: the day a payout lands in the bank. "daily" = every business day. */
export type ManualPayoutDay = "daily" | 1 | 2 | 3 | 4 | 5;

export type StripePayoutSetting = { mode: StripePayoutMode; day: ManualPayoutDay };

export const STRIPE_PAYOUT_SETTING_KEY = "stripe_payout_mode";

export const DEFAULT_STRIPE_PAYOUT_SETTING: StripePayoutSetting = { mode: "auto", day: "daily" };

export const MANUAL_DAY_LABELS: Record<string, string> = {
  daily: "Every weekday",
  "1": "Mondays",
  "2": "Tuesdays",
  "3": "Wednesdays",
  "4": "Thursdays",
  "5": "Fridays",
};

/** Accepts whatever is stored (or posted) and returns a valid setting. */
export function cleanStripePayoutSetting(raw: unknown): StripePayoutSetting {
  const v = (raw ?? {}) as { mode?: unknown; day?: unknown };
  const mode: StripePayoutMode =
    v.mode === "automatic" || v.mode === "manual" ? v.mode : "auto";
  const n = Number(v.day);
  const day: ManualPayoutDay = Number.isInteger(n) && n >= 1 && n <= 5 ? (n as 1 | 2 | 3 | 4 | 5) : "daily";
  return { mode, day };
}
