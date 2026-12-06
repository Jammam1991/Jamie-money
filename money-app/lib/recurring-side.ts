// Personal and Business each keep their own Recurring hides, renames and dates.
//
// recurring_exclusions, recurring_labels and recurring_next_dates are keyed by
// the recurring item id (`<payee>|<sign>|<cadence>`), and that id is the same on
// both sides. So hiding "verizon" on Personal also hid the Business "verizon"
// (on Recurring AND in the Business cash-flow forecast), and a Due date or a new
// name typed on one side changed the other side's item too.
//
// Each side now saves under its own prefix ("personal::" / "business::"), the
// same idea as the `scope` column recurring_groups already has, but with no new
// column. Rows saved before this have no prefix and still count on both sides,
// so nothing old is rewritten or lost. The first time one side changes such an
// item, the other side gets its own copy of the old value and the shared row
// goes (see lib/recurring-side-server.ts), so the change stays on that side.
//
// Keys that already belong to one account or screen are left as they are:
// cash-flow hides (`cf|`, `cf_acct|`, `cf_auto|`, keyed by an account that only
// exists on one side) and dashboard alerts (`alert:`).

export type RecurringSide = "personal" | "business";

const PREFIX: Record<RecurringSide, string> = {
  personal: "personal::",
  business: "business::",
};

export const OTHER_SIDE: Record<RecurringSide, RecurringSide> = {
  personal: "business",
  business: "personal",
};

const ONE_SIDE_ALREADY = /^(?:cf\||cf_acct\||cf_auto\||alert:)/;

/** Anything sent from the browser that isn't exactly "business" is Personal. */
export function asRecurringSide(v: unknown): RecurringSide {
  return v === "business" ? "business" : "personal";
}

/** The Recurring components pass `usage` around ("Business", "Personal", "ALL"…). */
export function sideFromUsage(usage: string | null | undefined): RecurringSide {
  return usage === "Business" ? "business" : "personal";
}

/** True for keys that are kept per side (recurring item ids and the sentinel
 *  section / planned-date keys built on them). */
export function isPerSideKey(key: string): boolean {
  return !ONE_SIDE_ALREADY.test(key) && !key.startsWith(PREFIX.personal) && !key.startsWith(PREFIX.business);
}

/** The key one side saves under. */
export function sideKey(side: RecurringSide, key: string): string {
  return isPerSideKey(key) ? PREFIX[side] + key : key;
}

/**
 * The rows as one side sees them, with the side prefix taken off so every
 * existing reader keeps matching on the plain item id: this side's own rows,
 * plus rows saved before the split (no prefix) unless this side has its own
 * row for that key. The other side's rows are left out.
 */
export function rowsForSide<T extends { recurring_key: string }>(
  rows: readonly T[] | null | undefined,
  side: RecurringSide,
): T[] {
  const own = PREFIX[side];
  const other = PREFIX[OTHER_SIDE[side]];
  const mine = new Map<string, T>();
  const shared: T[] = [];
  for (const r of rows ?? []) {
    const k = r.recurring_key;
    if (k.startsWith(own)) {
      const plain = k.slice(own.length);
      mine.set(plain, { ...r, recurring_key: plain });
    } else if (!k.startsWith(other)) {
      shared.push(r);
    }
  }
  return [...mine.values(), ...shared.filter((r) => !mine.has(r.recurring_key))];
}
