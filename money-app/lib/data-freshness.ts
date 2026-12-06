// How old is the data we're showing, as opposed to when we last ASKED for it.
//
// The sync badges used to show plaid_items.last_synced_at — the time of our last
// request to Plaid. That bumps on every page load even when Plaid hands back the
// same day-old snapshot, so the header could read "Synced 7m ago" over a balance
// and a transaction list that were eight hours stale. These helpers describe the
// data itself: `plaid_accounts.last_updated` is written every time a sync brings
// something back, so the OLDEST one across the accounts on screen is the honest
// answer to "how current is this page".

// Past this, the badge goes amber — long enough that a bank's normal once-a-day
// refresh cadence doesn't cry wolf all afternoon, short enough that a missing
// same-day charge is explained before you go looking for it.
export const DATA_STALE_HOURS = 4;

export type DataFreshness = {
  /** Compact badge text, e.g. "Data 12:18 PM" or "Data Aug 2". */
  label: string;
  /** Long-form tooltip. */
  title: string;
  stale: boolean;
};

// Oldest timestamp among the accounts on screen — one stale bank shouldn't hide
// behind fifteen fresh ones, which is exactly how the missing charge slipped by.
export function oldestDataTs(
  timestamps: Array<string | null | undefined>,
): string | null {
  let oldest: string | null = null;
  for (const ts of timestamps) {
    if (!ts) continue;
    if (!oldest || new Date(ts).getTime() < new Date(oldest).getTime()) oldest = ts;
  }
  return oldest;
}

export function describeFreshness(iso: string | null): DataFreshness {
  if (!iso) {
    return { label: "Sync now", title: "Click to make your banks re-check now", stale: false };
  }
  const then = new Date(iso);
  const ageMins = Math.max(0, Math.floor((Date.now() - then.getTime()) / 60_000));
  const stale = ageMins >= DATA_STALE_HOURS * 60;

  const sameDay = then.toDateString() === new Date().toDateString();
  const stamp = sameDay
    ? then.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : then.toLocaleDateString(undefined, { month: "short", day: "numeric" });

  const age =
    ageMins < 60
      ? `${ageMins}m old`
      : ageMins < 60 * 24
        ? `${Math.floor(ageMins / 60)}h old`
        : `${Math.floor(ageMins / (60 * 24))}d old`;

  return {
    label: `Data ${stamp}`,
    title: `Newest data from your banks: ${then.toLocaleString()} (${age}). Click to make your banks re-check now — banks that already reported in the last few hours are skipped.`,
    stale,
  };
}
