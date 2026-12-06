import type { SupabaseClient } from "@supabase/supabase-js";

// Plaid sends two names with every charge: `name`, the card's own descriptor
// ("GYMLAUNCH.COM"), and `merchant_name`, Plaid's cleaned-up guess at who the
// merchant is ("Gymlaunch"). We show and book the guess because it usually
// reads better — but it can be flat wrong. On Oct 12–14 2026 Plaid labeled
// three GYMLAUNCH.COM charges "GymArtistry", and they were booked under that
// payee while the 19 around them were booked as "Gymlaunch".
//
// The guard: when the guess shares no word with the descriptor, look at what
// that exact descriptor has been called before. If a clear majority of past
// rows used one name, and that name does fit the descriptor, use it instead.
// Everything else keeps Plaid's guess:
//   • a guess that fits the descriptor ("Blue Bottle Coffee" / "SQ *BLUE BOTTLE")
//   • a descriptor with no consistent history, e.g. a generic
//     "PAYPAL *INST XFER" that covers many different merchants
//   • a history whose winner doesn't fit the descriptor either
//     ("Amazon" / "AMZN Mktp US") — nothing to say the guess is wrong
//   • a winner made only of boilerplate ("Store") — see GENERIC_WORDS
//   • a winner that is just the raw descriptor again.

function squash(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Bank boilerplate that says nothing about who the merchant is. A name made
// only of these ("Store", "Payment - Thank You", "To Loan 01") can't vouch for
// a descriptor: "STORE LOS ANGELES CA" was labeled "Store" for months before
// Plaid learned it was McDonald's, and the better name must not be undone.
const GENERIC_WORDS = new Set([
  "store", "stores", "shop", "payment", "payments", "pymt", "pmt", "thank",
  "thanks", "you", "received", "purchase", "purchases", "autopay", "auto",
  "deposit", "withdrawal", "transfer", "xfer", "online", "mobile", "recurring",
  "bill", "billing", "card", "credit", "debit", "check", "interest", "charge",
  "fee", "fees", "loan", "ach", "pos", "web", "the", "and", "inc", "llc",
  "corp", "company", "des", "indn", "ppd", "ccd",
]);

function words(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// Does `name` plausibly come from `descriptor`? Only words that identify a
// merchant count — 3+ characters and not boilerplate. True when the name has
// one and either the whole name, or one of those words 4+ characters long,
// appears in the descriptor once both are reduced to lowercase letters and
// digits. "Gymlaunch" and "Gym Launch" fit "GYMLAUNCH.COM"; "GymArtistry"
// does not, and neither does "Store" fit "STORE LOS ANGELES CA".
export function nameFitsDescriptor(name: string, descriptor: string): boolean {
  const d = squash(descriptor);
  if (!d) return false;
  const distinctive = words(name).filter((w) => w.length >= 3 && !GENERIC_WORDS.has(w));
  if (!distinctive.length) return false;
  const whole = squash(name);
  if (whole.length >= 4 && d.includes(whole)) return true;
  return distinctive.some((w) => w.length >= 4 && d.includes(w));
}

// The name to use instead of `incoming`, or null to keep it. `past` holds the
// names earlier rows with the same descriptor ended up with, newest first.
export function historicalNameFor(
  incoming: string,
  descriptor: string,
  past: string[],
): string | null {
  if (!incoming.trim() || !descriptor.trim()) return null;
  if (nameFitsDescriptor(incoming, descriptor)) return null;

  // Case-insensitive tally; keep the newest spelling of each name.
  const tally = new Map<string, { name: string; n: number }>();
  let total = 0;
  for (const p of past) {
    const t = p.trim();
    if (!t) continue;
    total++;
    const k = t.toLowerCase();
    const cur = tally.get(k);
    if (cur) cur.n++;
    else tally.set(k, { name: t, n: 1 });
  }
  let best: { name: string; n: number } | null = null;
  for (const v of tally.values()) if (!best || v.n > best.n) best = v;

  // At least two past rows, and more than half of them, must agree.
  if (!best || best.n < 2 || best.n * 2 <= total) return null;
  if (best.name.toLowerCase() === incoming.trim().toLowerCase()) return null;
  if (!nameFitsDescriptor(best.name, descriptor)) return null;
  // The winner has to be a cleaned-up name, not the descriptor itself copied
  // over (old CSV imports stored payees like "Xfinity Mobile Xxx-xxx-4968 Pa
  // Xxxx2008") — that's no better than Plaid's "Xmobile".
  if (squash(best.name).length >= squash(descriptor).length) return null;
  return best.name;
}

// How far back to look per batch. Plenty for a recurring merchant, and keeps
// the lookup a single small query.
const HISTORY_LIMIT = 500;

// Business: fixes `merchant_name` on feed rows about to be upserted into
// business_bank_feed, in place. Every booking path reads
// `merchant_name || name` for the payee, so correcting it here corrects the
// Bank Feed screen, the suggestions and the booked payee together. A past row
// that is on the books counts under its booked payee — that's the name the
// owner kept, including any rename — otherwise under Plaid's label.
// Returns how many rows it changed. Never throws: a failed lookup just keeps
// Plaid's guesses.
export async function guardBusinessFeedMerchants(
  supabase: SupabaseClient,
  userId: string,
  rows: Array<{ name: string | null; merchant_name: string | null; plaid_transaction_id: string }>,
): Promise<number> {
  try {
    const suspects = rows.filter(
      (r) => r.merchant_name && r.name && !nameFitsDescriptor(r.merchant_name, r.name),
    );
    if (!suspects.length) return 0;

    const descriptors = [...new Set(suspects.map((r) => r.name as string))];
    const { data, error } = await supabase
      .from("business_bank_feed")
      .select("name, merchant_name, plaid_transaction_id, business_transactions(name)")
      .eq("user_id", userId)
      .in("name", descriptors)
      .order("date", { ascending: false })
      .limit(HISTORY_LIMIT);
    if (error || !data?.length) return 0;

    // A `modified` row is already in the table; don't let it vote for itself.
    const batchIds = new Set(rows.map((r) => r.plaid_transaction_id));
    const pastByDescriptor = new Map<string, string[]>();
    for (const p of data as Array<{
      name: string | null;
      merchant_name: string | null;
      plaid_transaction_id: string | null;
      business_transactions: { name: string | null } | { name: string | null }[] | null;
    }>) {
      if (!p.name || (p.plaid_transaction_id && batchIds.has(p.plaid_transaction_id))) continue;
      const tx = Array.isArray(p.business_transactions)
        ? p.business_transactions[0]
        : p.business_transactions;
      const label = tx?.name?.trim() || p.merchant_name?.trim() || "";
      if (!label) continue;
      const list = pastByDescriptor.get(p.name) ?? [];
      list.push(label);
      pastByDescriptor.set(p.name, list);
    }

    let changed = 0;
    for (const r of suspects) {
      const fix = historicalNameFor(
        r.merchant_name as string,
        r.name as string,
        pastByDescriptor.get(r.name as string) ?? [],
      );
      if (fix) {
        r.merchant_name = fix;
        changed++;
      }
    }
    return changed;
  } catch (e) {
    console.error("[merchant-guess-guard] business lookup failed", e);
    return 0;
  }
}

// Personal: fixes `payee` on new rows about to go into `transactions`, in
// place, using `statement_name` (Plaid's raw descriptor) and the payees past
// rows with that descriptor carry. Same rules and failure behavior as the
// business guard.
export async function guardPersonalPayees(
  supabase: SupabaseClient,
  userId: string,
  rows: Array<{ payee: string; statement_name: string | null; source_hash: string }>,
): Promise<number> {
  try {
    const suspects = rows.filter(
      (r) => r.payee && r.statement_name && !nameFitsDescriptor(r.payee, r.statement_name),
    );
    if (!suspects.length) return 0;

    const descriptors = [...new Set(suspects.map((r) => r.statement_name as string))];
    const { data, error } = await supabase
      .from("transactions")
      .select("statement_name, payee, source_hash")
      .eq("user_id", userId)
      .in("statement_name", descriptors)
      .order("date", { ascending: false })
      .limit(HISTORY_LIMIT);
    if (error || !data?.length) return 0;

    const batchIds = new Set(rows.map((r) => r.source_hash));
    const pastByDescriptor = new Map<string, string[]>();
    for (const p of data as Array<{
      statement_name: string | null;
      payee: string | null;
      source_hash: string | null;
    }>) {
      if (!p.statement_name || !p.payee?.trim()) continue;
      if (p.source_hash && batchIds.has(p.source_hash)) continue;
      const list = pastByDescriptor.get(p.statement_name) ?? [];
      list.push(p.payee);
      pastByDescriptor.set(p.statement_name, list);
    }

    let changed = 0;
    for (const r of suspects) {
      const fix = historicalNameFor(
        r.payee,
        r.statement_name as string,
        pastByDescriptor.get(r.statement_name as string) ?? [],
      );
      if (fix) {
        r.payee = fix;
        changed++;
      }
    }
    return changed;
  } catch (e) {
    console.error("[merchant-guess-guard] personal lookup failed", e);
    return 0;
  }
}
