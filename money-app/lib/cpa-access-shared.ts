/**
 * The parts of CPA access that both sides need: shapes, constants, and pure
 * checks.
 *
 * Kept apart from `cpa-access.ts` because that module reaches for the Supabase
 * server client, and importing a VALUE from it inside a client component would
 * drag `next/headers` into the browser bundle and fail the build. Types alone
 * are erased; anything callable has to live here.
 */

import { normalizeLawyerPages, type LawyerPageKey } from "@/lib/lawyer-pages";

/**
 * What kind of guest a row is. The table started as the accountant's list and
 * still is for every existing row (`role` defaults to 'cpa'); a lawyer row uses
 * the same sign-in — link + PIN — but opens debt and divorce pages instead of
 * the tax portal. Read defensively: a database without the column yet, or any
 * value but 'lawyer', means an accountant, which is what every row was before.
 */
export type GuestRole = "cpa" | "lawyer";

export function guestRoleOf(row: { role?: unknown } | null | undefined): GuestRole {
  return row?.role === "lawyer" ? "lawyer" : "cpa";
}

/** Where a signed-in guest's own pages start. */
export function guestHome(role: GuestRole): string {
  return role === "lawyer" ? "/lawyer" : "/cpa";
}

/**
 * What one guest is allowed to see, stored per row on `cpa_access`.
 *
 * Every default below is TODAY'S behavior — every section on, FED transactions
 * counted. That matters twice over: a guest added before these columns existed
 * keeps the view they already had, and a database that hasn't run the migration
 * yet still serves the page instead of erroring (see `cpaViewFromRow`).
 */
export type CpaViewSettings = {
  /** The three big totals across the top. */
  show_headline: boolean;
  /** Schedule C, line by line. */
  show_schedule_c: boolean;
  /** The profit-by-month strip. */
  show_monthly: boolean;
  /** Transactions the owner flagged for review. */
  show_flagged: boolean;
  show_notes: boolean;
  show_documents: boolean;
  /** The CSV download — both the button and the route behind it. */
  show_csv: boolean;
  /** Owner funding: what the owner put into the business, what came back, and
   *  the running Due-to-Chris balance. Business-ledger figures only — a CPA
   *  needs them for shareholder-loan basis and loan-vs-equity, and none of it
   *  reaches the personal ledger. Defaults OFF for the same reason
   *  `allow_uploads` does: showing a guest something new they were never
   *  invited to see is the owner's call, not a side effect of a deploy. */
  show_owner_funding: boolean;
  /** Leave every transaction tagged FED out of the figures entirely. */
  hide_fed: boolean;
  /** Let this user send files back — their invoice, returns, signature pages.
   *  The one inbound path on an otherwise read-only page, so it defaults OFF:
   *  a new capability shouldn't switch itself on for people already invited. */
  allow_uploads: boolean;
  /** Which tax years this user may open. Null means every year the books cover —
   *  the default, and what everyone had before this setting existed. Stored as a
   *  Postgres int[]; an empty list normalizes back to null, so "allow no years
   *  at all" is deliberately not a reachable state. */
  allowed_years: number[] | null;
};

/** Every setting except the year list, which isn't a simple on/off. */
export type CpaViewToggleKey = Exclude<keyof CpaViewSettings, "allowed_years">;

export const DEFAULT_CPA_VIEW: CpaViewSettings = {
  show_headline: true,
  show_schedule_c: true,
  show_monthly: true,
  show_flagged: true,
  show_notes: true,
  show_documents: true,
  show_csv: true,
  show_owner_funding: false,
  hide_fed: false,
  allow_uploads: false,
  allowed_years: null,
};

/** The show/hide toggles as the settings screen lists them, in page order.
 *  `hide_fed` is deliberately absent — it reads backwards from these (on means
 *  less is shown), so it gets its own wording rather than sitting in this list. */
export const CPA_VIEW_SECTIONS: Array<{
  key: CpaViewToggleKey;
  label: string;
  hint: string;
}> = [
  { key: "show_headline", label: "The big totals", hint: "Gross income, total expenses, net profit" },
  { key: "show_schedule_c", label: "Schedule C", hint: "Every tax line and its amount" },
  { key: "show_monthly", label: "Profit by month", hint: "The twelve-bar strip" },
  { key: "show_flagged", label: "Flagged transactions", hint: "The ones you marked to ask about" },
  { key: "show_notes", label: "Questions and notes", hint: "What you wrote for them" },
  { key: "show_documents", label: "Documents", hint: "Files you uploaded" },
  { key: "show_csv", label: "CSV download", hint: "Same figures as a spreadsheet" },
  {
    key: "show_owner_funding",
    label: "Owner funding",
    hint: "What you put into the business, what came back, and the balance it still owes you",
  },
];

/**
 * A stored row's view settings, filling in anything absent.
 *
 * Reads defensively on purpose: this runs against rows written before the
 * columns were added AND against a database where the migration hasn't been
 * pasted in yet. In both cases the answer is "show everything", which is what
 * the page did before any of this existed.
 */
export function cpaViewFromRow(
  row: (Partial<CpaViewSettings> & { allowed_years?: unknown }) | null | undefined
): CpaViewSettings {
  if (!row) return { ...DEFAULT_CPA_VIEW };
  const pick = (key: CpaViewToggleKey) =>
    typeof row[key] === "boolean" ? (row[key] as boolean) : DEFAULT_CPA_VIEW[key];
  return {
    show_headline: pick("show_headline"),
    show_schedule_c: pick("show_schedule_c"),
    show_monthly: pick("show_monthly"),
    show_flagged: pick("show_flagged"),
    show_notes: pick("show_notes"),
    show_documents: pick("show_documents"),
    show_csv: pick("show_csv"),
    show_owner_funding: pick("show_owner_funding"),
    hide_fed: pick("hide_fed"),
    allow_uploads: pick("allow_uploads"),
    allowed_years: normalizeAllowedYears(row.allowed_years),
  };
}

/**
 * A stored `allowed_years` value → a clean newest-first list, or null for "all".
 *
 * Tolerates what a Postgres int[] can arrive as (numbers, numeric strings) and
 * throws away anything that isn't a plausible tax year. An empty result becomes
 * null rather than an empty list: "no years permitted" would lock the user out
 * of a page they were granted, which is never what a cleared checkbox row means.
 */
export function normalizeAllowedYears(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const years = value
    .map((v) => (typeof v === "number" ? v : parseInt(String(v), 10)))
    .filter((n) => Number.isInteger(n) && n >= 1900 && n <= 2200);
  if (years.length === 0) return null;
  return Array.from(new Set(years)).sort((a, b) => b - a);
}

/** May this user open this tax year? */
export function isYearAllowed(view: CpaViewSettings, year: number): boolean {
  return !view.allowed_years || view.allowed_years.includes(year);
}

/** The years to actually offer: what the books cover, narrowed to what's allowed. */
export function yearsForGuest(view: CpaViewSettings, available: number[]): number[] {
  if (!view.allowed_years) return available;
  const ok = new Set(view.allowed_years);
  return available.filter((y) => ok.has(y));
}

export type CpaAccessRow = {
  id: string;
  email: string;
  label: string | null;
  status: "active" | "revoked";
  expires_at: string | null;
  created_at: string;
  last_seen_at: string | null;
  /** When a PIN was last issued. The PIN itself lives only as Supabase's
   *  bcrypt hash on the guest's auth account — it is never stored here. */
  passcode_set_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  role: GuestRole;
  /** The pages a lawyer row may open. Empty for an accountant. */
  lawyer_pages: LawyerPageKey[];
} & CpaViewSettings;

export type CpaGuest = {
  id: string;
  ownerId: string;
  /** The guest's email, as stored (lowercased). */
  email: string;
  label: string | null;
  expiresAt: string | null;
  /** What this particular guest may see. */
  view: CpaViewSettings;
  role: GuestRole;
  /** The pages a lawyer may open (see lib/lawyer-pages.ts). Empty for an accountant. */
  lawyerPages: LawyerPageKey[];
};

/** A stored row's role and page list, read the same defensive way as the view. */
export function guestKindFromRow(row: { role?: unknown; lawyer_pages?: unknown }): {
  role: GuestRole;
  lawyerPages: LawyerPageKey[];
} {
  const role = guestRoleOf(row);
  return { role, lawyerPages: role === "lawyer" ? normalizeLawyerPages(row.lawyer_pages) : [] };
}

/** How many wrong PINs before the row locks, and for how long. Six digits is
 *  only safe with a wall like this in front of it. */
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCKOUT_MINUTES = 15;

export function normalizeCpaEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isLockedOut(row: { locked_until: string | null }): boolean {
  if (!row.locked_until) return false;
  const t = Date.parse(row.locked_until);
  return !Number.isNaN(t) && t > Date.now();
}

/**
 * A stored guest row → what the settings screens send to the browser.
 * `owner_id` and `auth_user_id` are left out on purpose: they stay server-side.
 */
export function guestRowForClient(r: Record<string, unknown>): CpaAccessRow {
  const kind = guestKindFromRow(r);
  return {
    id: r.id as string,
    email: r.email as string,
    label: (r.label as string | null) ?? null,
    status: r.status as "active" | "revoked",
    expires_at: (r.expires_at as string | null) ?? null,
    created_at: r.created_at as string,
    last_seen_at: (r.last_seen_at as string | null) ?? null,
    passcode_set_at: (r.passcode_set_at as string | null) ?? null,
    failed_attempts: (r.failed_attempts as number | null) ?? 0,
    locked_until: (r.locked_until as string | null) ?? null,
    ...cpaViewFromRow(r as Partial<CpaViewSettings>),
    role: kind.role,
    lawyer_pages: kind.lawyerPages,
  };
}
