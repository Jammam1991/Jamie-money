import type { SupabaseClient } from "@supabase/supabase-js";

// A loan charges interest once a month. The auto-splits work out "this
// payment's interest" as a full month's interest on the balance, which is right
// for the month's first payment and wrong for every later one: two payments in
// a month on a $50,000 line at 8% booked about $666 of interest instead of
// about $333, and an extra $1,000 to the Fathers Loan lost $290 of it to
// interest. These helpers find what a month has already been charged, so a
// later payment is only charged what is left (usually nothing).

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "YYYY-MM" → [first day, first day of next month) as YYYY-MM-DD. */
export function monthRange(month: string): { from: string; toExclusive: string } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { from: `${month}-01`, toExclusive: `${next}-01` };
}

/**
 * Interest pieces an auto-split already wrote in `month`, as {payee, amount}
 * (amount positive). `createdVia` names the split ("loc-autosplit"…); callers
 * narrow further (by account or payee) to their own loan.
 */
export async function bookedInterestPieces(
  supabase: SupabaseClient,
  userId: string,
  createdVia: string,
  month: string,
  accountIds?: string[],
): Promise<{ payee: string | null; amount: number }[]> {
  const { from, toExclusive } = monthRange(month);
  let q = supabase
    .from("transactions")
    .select("payee, amount")
    .eq("user_id", userId)
    .eq("created_via", createdVia)
    .eq("is_split", true)
    .like("source_hash", "split:%:interest")
    .gte("date", from)
    .lt("date", toExclusive);
  if (accountIds?.length) q = q.in("plaid_account_id", accountIds);
  const { data, error } = await q;
  if (error) throw new Error(`interest already booked: ${error.message}`);
  return (data ?? []).map((r) => ({
    payee: (r.payee as string | null) ?? null,
    amount: round2(Math.abs(Number(r.amount ?? 0))),
  }));
}

/**
 * Cap one payment's split at what the month still owes in interest.
 * `full` is the split as if this were the month's only payment.
 */
export function capMonthInterest(
  full: { interest: number; principal: number },
  payment: number,
  alreadyBooked: number,
): { interest: number; principal: number } {
  const due = Math.max(0, round2(full.interest - alreadyBooked));
  const interest = Math.min(due, round2(payment));
  return { interest, principal: round2(payment - interest) };
}
