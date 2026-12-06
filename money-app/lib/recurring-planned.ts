// "Next Payment Planned" overrides share the recurring_next_dates table with the
// "Due" overrides, but under a sentinel key prefix so the two never collide.
// This mirrors the __section__| pattern used for renamed sections in
// recurring_labels — the prefixed key never matches a real recurring item id, so
// planned-date rows stay inert everywhere that reads recurring_next_dates by id
// (the cash-flow forecast, the Due column, etc.).
export const PLANNED_KEY_PREFIX = "__planned__|";

/** Split raw recurring_next_dates rows into the Due-override map and the
 *  Next-Payment-Planned-override map, keyed by the real recurring item id. */
export function splitNextDateRows(
  rows: { recurring_key: string; next_date: string }[] | null | undefined,
): {
  nextDateOverrideByItem: Record<string, string>;
  plannedDateOverrideByItem: Record<string, string>;
} {
  const nextDateOverrideByItem: Record<string, string> = {};
  const plannedDateOverrideByItem: Record<string, string> = {};
  for (const r of rows ?? []) {
    if (r.recurring_key.startsWith(PLANNED_KEY_PREFIX)) {
      plannedDateOverrideByItem[r.recurring_key.slice(PLANNED_KEY_PREFIX.length)] = r.next_date;
    } else {
      nextDateOverrideByItem[r.recurring_key] = r.next_date;
    }
  }
  return { nextDateOverrideByItem, plannedDateOverrideByItem };
}

/** Collapse both kinds of row into one "next occurrence" date per item id, for
 *  the cash-flow forecast.
 *
 *  The Recurring page exposes two date pickers per row — "Due" and "Next
 *  Payment Planned" — and each writes its own row here. The forecast used to
 *  read only the Due row, so a date typed into "Next Payment Planned" moved
 *  nothing on the cash-flow page and looked like a dead control. Both fields
 *  mean "when is this next paid", so the one the user touched most recently
 *  wins; rows with no updated_at lose to any row that has one. */
export function nextOccurrenceOverrides(
  rows: { recurring_key: string; next_date: string; updated_at?: string | null }[] | null | undefined,
): Map<string, string> {
  const best = new Map<string, { date: string; updatedAt: string }>();
  for (const r of rows ?? []) {
    const key = r.recurring_key.startsWith(PLANNED_KEY_PREFIX)
      ? r.recurring_key.slice(PLANNED_KEY_PREFIX.length)
      : r.recurring_key;
    const updatedAt = r.updated_at ?? "";
    const prev = best.get(key);
    if (!prev || updatedAt > prev.updatedAt) best.set(key, { date: r.next_date, updatedAt });
  }
  return new Map([...best].map(([k, v]) => [k, v.date]));
}
