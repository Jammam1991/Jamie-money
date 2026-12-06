// Per-account refresh-frequency options, shared by the settings UI (client) and
// the balance-refresh API (server). Pure data only — no server imports — so it's
// safe to pull into a client component.
//
// The chosen cadence governs ALL THREE billed Plaid products for the account's
// bank (balance, liabilities, investments). More frequent = fresher but a small
// per-bank Plaid cost; less frequent = cheaper. Stored in
// plaid_accounts.balance_refresh_hours; null = the global weekly default.
export type RefreshOption = { label: string; hours: number | null; blurb: string };

export const REFRESH_OPTIONS: RefreshOption[] = [
  { label: "Daily", hours: 20, blurb: "Freshest — a small daily per-bank Plaid cost." },
  { label: "Every 3 days", hours: 72, blurb: "A good balance of freshness and cost." },
  { label: "Weekly", hours: null, blurb: "Default. Cheapest that still updates regularly." },
  { label: "Every 2 weeks", hours: 336, blurb: "Cheaper — for accounts that rarely change." },
  { label: "Monthly", hours: 720, blurb: "Lowest cost — for dormant or slow accounts." },
];

// Allowed explicit values (null = weekly default is handled separately).
export const ALLOWED_REFRESH_HOURS = new Set(
  REFRESH_OPTIONS.map((o) => o.hours).filter((h): h is number => h != null),
);

// Map a stored hours value to the option it represents. null and the legacy
// weekly default (156h) both read as "Weekly".
export function optionForHours(hours: number | null): RefreshOption {
  if (hours == null || hours === 156) {
    return REFRESH_OPTIONS.find((o) => o.hours == null)!;
  }
  return (
    REFRESH_OPTIONS.find((o) => o.hours === hours) ??
    // Unknown custom value — surface it as its own choice so it isn't lost.
    { label: `Every ${hours}h`, hours, blurb: "Custom cadence." }
  );
}
