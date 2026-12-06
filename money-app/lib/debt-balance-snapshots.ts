// Write down what the debts actually were, once a month.
//
// syncLiabilities keeps `debt_accounts.balance` current but never records it,
// so debt_history only ever held the months where a statement was applied by
// hand or a credit report was imported. Most accounts had two readings in a
// year — and the Debt Added card filled every other month with
// rate × balance × days/365, the same number over and over, which is why its
// chart showed twelve identical bars.
//
// One row per account per calendar month, refreshed in place as the month goes
// on, so the row always holds the latest reading and is dated the day it was
// taken. Monthly rather than daily on purpose: PostgREST caps reads at 1,000
// rows and several pages read debt_history unpaginated, so a daily row would
// silently start dropping the oldest history inside a year.

import type { SupabaseClient } from "@supabase/supabase-js";

/** Marks a row this job wrote, so it can be refreshed and told apart from a real statement. */
export const AUTO_BALANCE_NOTE = "auto:balance";

/**
 * A balance is only worth recording if somebody actually looked at it. Past
 * this, the feed is stale and the row would claim "no change" when the truth
 * is that nothing was fetched.
 */
const FRESH_HOURS = 72;

export type SnapshotResult = { written: number; skipped: number };

/** The calendar day in Pacific time. The cron runs in UTC, which from 5 PM
 *  filed an evening reading under tomorrow — on a month's last day, under the
 *  next month. */
function pacificDate(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

type FeedRow = {
  plaid_account_id: string;
  last_updated: string | null;
  plaid_items: { is_manual: boolean | null } | { is_manual: boolean | null }[] | null;
};

export async function recordDebtBalanceSnapshots(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<SnapshotResult> {
  const today = pacificDate(now);
  const monthKey = today.slice(0, 7);
  const monthStart = `${monthKey}-01`;
  const [y, m] = monthKey.split("-").map(Number);
  const nextMonthStart = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;

  // Every open debt — including the ones with no Plaid link at all (the
  // ledger-synced PACE and AmPac loans, hand-kept TD Bank). Those used to be
  // left out, so their history only moved when a statement was applied by hand
  // and PACE drifted $239 from its last recorded row (10/09/2026 audit).
  const { data: accts } = await supabase
    .from("debt_accounts")
    .select("id, balance, plaid_account_id, updated_at")
    .eq("user_id", userId)
    .is("closed_at", null);
  if (!accts || accts.length === 0) return { written: 0, skipped: 0 };

  // When the balance was last actually read. For a bank feed that is the
  // feed's own `last_updated`: `debt_accounts.updated_at` moves every hour,
  // because the liabilities pass rewrites the balance from plaid_accounts even
  // when that bank's login has been dead for months — PenFed's July figure was
  // stamped into August and September as if it were new. A hand-kept account
  // (manual item) has no feed; there the debt row itself is the reading.
  const { data: feeds, error: feedErr } = await supabase
    .from("plaid_accounts")
    .select("plaid_account_id, last_updated, plaid_items(is_manual)")
    .eq("user_id", userId)
    .in(
      "plaid_account_id",
      (accts as Array<Record<string, unknown>>).map((a) => String(a.plaid_account_id)),
    );
  if (feedErr) return { written: 0, skipped: accts.length };
  const feedById = new Map(
    ((feeds ?? []) as unknown as FeedRow[]).map((f) => [f.plaid_account_id, f]),
  );
  const ms = (v: unknown) => (v ? new Date(String(v)).getTime() || 0 : 0);
  const readAt = (a: Record<string, unknown>): number => {
    const feed = feedById.get(String(a.plaid_account_id));
    const item = Array.isArray(feed?.plaid_items) ? feed?.plaid_items[0] : feed?.plaid_items;
    if (feed && item && item.is_manual !== true) return ms(feed.last_updated);
    return Math.max(ms(a.updated_at), ms(feed?.last_updated));
  };

  const recentlyRead = (a: Record<string, unknown>) => {
    const stamp = readAt(a);
    return stamp > 0 && now.getTime() - stamp < FRESH_HOURS * 60 * 60 * 1000;
  };
  // A debt whose feed has gone quiet can still get a new reading by hand or
  // from a credit report (the PenFed LOC, dead in Plaid since 07/2026, is kept
  // current that way). A balance that differs from the last recorded one IS a
  // new reading, so compare against the latest history row before skipping.
  const quiet = (accts as Array<Record<string, unknown>>).filter((a) => a.plaid_account_id && !recentlyRead(a));
  const lastRecorded = new Map<string, number>();
  if (quiet.length > 0) {
    const { data: hist } = await supabase
      .from("debt_history")
      .select("account_id, date, balance")
      .eq("user_id", userId)
      .in("account_id", quiet.map((a) => String(a.id)))
      .not("balance", "is", null)
      .order("date", { ascending: false })
      .limit(1000);
    for (const h of (hist ?? []) as Array<Record<string, unknown>>) {
      const id = String(h.account_id ?? "");
      if (!lastRecorded.has(id)) lastRecorded.set(id, Number(h.balance));
    }
  }

  const fresh = (accts as Array<Record<string, unknown>>).filter((a) => {
    // No feed to go stale: the debt row itself is the current reading.
    if (!a.plaid_account_id) return true;
    if (recentlyRead(a)) return true;
    const last = lastRecorded.get(String(a.id));
    return last !== undefined && Math.abs(last - Number(a.balance ?? 0)) >= 0.01;
  });
  if (fresh.length === 0) return { written: 0, skipped: accts.length };

  // One read for the whole month rather than a query per account.
  const { data: existing, error: existingErr } = await supabase
    .from("debt_history")
    .select("id, account_id, date, balance, note")
    .eq("user_id", userId)
    .gte("date", monthStart)
    .lt("date", nextMonthStart)
    .in(
      "account_id",
      fresh.map((a) => String(a.id)),
    );
  // A failed read looks exactly like "no row yet" — inserting on it is how
  // every account got a second September row on 09/13.
  if (existingErr) return { written: 0, skipped: accts.length };

  const autoRows = new Map<string, Array<{ id: string; date: string; balance: number }>>();
  const realDates = new Map<string, Set<string>>();
  for (const r of (existing ?? []) as Array<Record<string, unknown>>) {
    const accId = String(r.account_id ?? "");
    if (String(r.note ?? "") === AUTO_BALANCE_NOTE) {
      const list = autoRows.get(accId) ?? [];
      list.push({ id: String(r.id ?? ""), date: String(r.date ?? ""), balance: Number(r.balance ?? 0) });
      autoRows.set(accId, list);
    } else {
      const set = realDates.get(accId) ?? new Set<string>();
      set.add(String(r.date ?? ""));
      realDates.set(accId, set);
    }
  }

  let written = 0;
  for (const a of fresh) {
    const accId = String(a.id);
    // A statement applied today is the better reading of the two; leave it be
    // rather than racing it with a second row on the same date.
    if (realDates.get(accId)?.has(today)) continue;

    const balance = Number(a.balance ?? 0);
    const mine = autoRows.get(accId) ?? [];
    if (mine.length > 0) {
      // Up to date only when every row of ours says today's balance — a later
      // run the same day must still move it, or the first reading of the day
      // stands in for the live balance (Debt Added prefers the dated row).
      if (mine.every((m) => m.date === today && Math.abs(m.balance - balance) < 0.005)) continue;
      // Duplicates from an earlier race are kept in step rather than left to
      // hold an older reading.
      const { error } = await supabase
        .from("debt_history")
        .update({ date: today, balance })
        .in("id", mine.map((m) => m.id))
        .eq("user_id", userId);
      if (!error) written++;
    } else {
      const { error } = await supabase.from("debt_history").insert({
        user_id: userId,
        account_id: accId,
        date: today,
        balance,
        payment_made: 0,
        interest_charged: 0,
        note: AUTO_BALANCE_NOTE,
        missed_payment: false,
      });
      if (!error) written++;
    }
  }

  return { written, skipped: accts.length - fresh.length };
}
