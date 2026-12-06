import type { createClient } from "@/lib/supabase/server";

type SupabaseServer = Awaited<ReturnType<typeof createClient>>;

/**
 * For a business-card charge being "Moved to Personal", find the personal-side
 * account register that represents the same physical card, so the personal copy
 * lands in that account's list (and shows up when you filter by that card) —
 * not just as a loose text-only entry.
 *
 * A mixed-use card (e.g. the Amex Business Platinum) is often connected twice —
 * once under the business item (where the bank feed pulls from) and once under a
 * personal item (where the card's personal charges already live). The two rows
 * share a mask. We match by mask, exclude the business source account, and pick
 * the candidate that actually holds personal transactions. Cards with no
 * personal twin fall back to a loose text label (plaidAccountId = null).
 */
export async function resolvePersonalCardAccount(
  supabase: SupabaseServer,
  userId: string,
  sourceAccountId: string | null,
): Promise<{ plaidAccountId: string | null; label: string }> {
  const label = (name: string | null, mask: string | null) => {
    const base = name || "Business Card";
    const needsMask = mask && !base.includes(mask);
    return `${base}${needsMask ? ` ••••${mask}` : ""} (personal)`;
  };

  if (!sourceAccountId) return { plaidAccountId: null, label: "Business Card (Personal Use)" };

  const { data: src } = await supabase
    .from("plaid_accounts")
    .select("name, custom_name, mask")
    .eq("id", sourceAccountId)
    .maybeSingle();
  const srcName = (src?.custom_name as string | null) || (src?.name as string | null) || null;
  const srcMask = (src?.mask as string | null) || null;

  if (!srcMask) return { plaidAccountId: null, label: label(srcName, srcMask) };

  // Same physical card = same mask, different plaid_accounts row.
  const { data: cands } = await supabase
    .from("plaid_accounts")
    .select("id, name, custom_name, mask, scope, owner")
    .eq("user_id", userId)
    .eq("mask", srcMask)
    .neq("id", sourceAccountId);

  let best: { id: string; name: string | null; mask: string | null; scope: string | null; owner: string | null } | null = null;
  let bestCount = 0;
  // Prioritize personal-scoped accounts over business-scoped to avoid filtering
  // out the moved transaction on the Personal side. When the same card is
  // connected via both a personal and business item (e.g. Amex Business Platinum
  // used for both personal and business), prefer the personal register. Also
  // prioritize accounts owned by Chris or joint, to avoid linking to accounts
  // owned by other people (like Jamie) that would be filtered out by owner isolation.
  let bestScope: string | null = null;
  let bestOwner: string | null = null;
  // Prefer accounts owned by chris or joint (when the business card is used for Chris's spending)
  const preferredOwners = new Set(["chris", "joint", null]);

  for (const c of (cands ?? []) as Array<{ id: string; name: string | null; custom_name: string | null; mask: string | null; scope: string | null; owner: string | null }>) {
    const cOwner = c.owner ?? null;
    // Skip accounts owned by others (e.g., jamie) to prevent the moved transaction
    // from being filtered out by owner isolation on the Personal side
    if (!preferredOwners.has(cOwner)) continue;

    const { count } = await supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("plaid_account_id", c.id);
    const txCount = count ?? 0;
    const cScope = c.scope ?? "personal";

    // Pick this account if:
    // 1. It's the first candidate, OR
    // 2. It has more transactions than the current best, OR
    // 3. It has the same count but is personal-scoped (better than business-scoped)
    const isBetter =
      !best ||
      txCount > bestCount ||
      (txCount === bestCount && cScope === "personal" && bestScope !== "personal");

    if (isBetter) {
      bestCount = txCount;
      bestScope = cScope;
      bestOwner = cOwner;
      best = {
        id: c.id,
        name: (c.custom_name as string | null) || (c.name as string | null),
        mask: c.mask as string | null,
        scope: cScope,
        owner: cOwner,
      };
    }
  }

  if (best && bestCount > 0) {
    // Reuse the account label the twin's existing rows already carry so the
    // mirror lands in the same visible register instead of minting a separate
    // "(personal)"-suffixed account for the same physical card.
    const { data: existing } = await supabase
      .from("transactions")
      .select("account")
      .eq("user_id", userId)
      .eq("plaid_account_id", best.id)
      .not("account", "is", null)
      .order("date", { ascending: false })
      .limit(50);
    const counts = new Map<string, number>();
    for (const r of (existing ?? []) as Array<{ account: string | null }>) {
      if (r.account) counts.set(r.account, (counts.get(r.account) ?? 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    return { plaidAccountId: best.id, label: top?.[0] ?? label(best.name, best.mask) };
  }
  return { plaidAccountId: null, label: label(srcName, srcMask) };
}

type ChartAccount = { id: string; path: string; classification: string; type: string | null };

/**
 * Resolve the business chart account (the card/bank itself) that a Plaid feed
 * account books its cash line to. Mirrors the bank-feed page's plaidToBizAcctId
 * resolution so "Move to Personal" can credit the right card balance:
 *   1. exact path match (`Name ••••mask`),
 *   2. the single active account whose path contains the mask,
 *   3. history vote — the cash/liability account this Plaid account's past
 *      categorized items were booked to (handles renamed cards like Plaid
 *      "Business Platinum Card® ••••3001" booked as chart "Amex Business Card").
 * Returns null when it can't be resolved with confidence.
 */
export async function resolveCardChartAccount(
  supabase: SupabaseServer,
  userId: string,
  plaidAccountId: string | null,
): Promise<ChartAccount | null> {
  if (!plaidAccountId) return null;

  const { data: p } = await supabase
    .from("plaid_accounts")
    .select("id, name, mask, type")
    .eq("id", plaidAccountId)
    .maybeSingle();
  if (!p) return null;

  const { data: accts } = await supabase
    .from("business_accounts")
    .select("id, path, classification, type")
    .eq("user_id", userId)
    .eq("is_active", true);
  const active = (accts ?? []) as ChartAccount[];

  // 1. exact path
  const expectedPath = `${p.name}${p.mask ? ` ••••${p.mask}` : ""}`;
  let hit: ChartAccount | undefined = active.find((a) => a.path === expectedPath);

  // 2. single active account carrying that mask
  if (!hit && p.mask) {
    const matches = active.filter((a) => (a.path ?? "").includes(String(p.mask)));
    if (matches.length === 1) hit = matches[0];
  }

  // 3. history vote
  if (!hit) {
    const { data: past } = await supabase
      .from("business_bank_feed")
      .select("business_transaction_id")
      .eq("user_id", userId)
      .in("status", ["categorized", "personal"])
      .eq("plaid_account_id", plaidAccountId)
      .not("business_transaction_id", "is", null)
      .order("date", { ascending: false })
      .limit(200);
    const txIds = [...new Set((past ?? []).map((r) => r.business_transaction_id as string))];
    if (txIds.length > 0) {
      const { data: lines } = await supabase
        .from("business_transaction_lines")
        .select("account_id, classification")
        .in("transaction_id", txIds)
        .eq("user_id", userId);
      const wantType = p.type === "credit" ? "credit_card" : p.type === "depository" ? "bank" : null;
      const byId = new Map(active.map((a) => [a.id, a]));
      const votes = new Map<string, number>();
      for (const l of (lines ?? []) as Array<{ account_id: string }>) {
        const acct = byId.get(l.account_id);
        if (!acct) continue;
        if (wantType ? acct.type !== wantType : acct.type !== "bank" && acct.type !== "credit_card") continue;
        votes.set(acct.id, (votes.get(acct.id) ?? 0) + 1);
      }
      const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top) hit = byId.get(top[0]);
    }
  }

  return hit ? { id: hit.id, path: hit.path, classification: hit.classification, type: hit.type } : null;
}

/**
 * A "Contribution" (owner put personal money in — e.g. a business credit-card
 * payment booked as Contributions - Chris via a business_transaction_rules
 * entry) carries no link to the personal-side payment that actually funded it.
 * Find it by amount + a loose date window: personal transactions store the
 * payment as a negative amount ("Transfer:<Card Name>" is the usual category —
 * see feedback_cc_payments_as_transfers memory), and ACH/bank posting dates
 * commonly land a day or two off from the card issuer's post date. Only
 * returns a source when exactly one candidate matches, to avoid misattributing
 * a coincidental same-amount charge — unless a Zelle/wire confirmation number
 * embedded in the business-side memo (e.g. "Conf# 0HBU1D56W") also appears in
 * a candidate's statement text, in which case that candidate breaks the tie
 * even when other same-amount rows exist in the window.
 *
 * Line-of-credit accounts are excluded as candidates: a LOC cannot pay a third
 * party directly, it can only advance funds into a checking account, which then
 * makes the payment. So a same-amount "Funds Advanced" draw sitting next to the
 * real payment is never the source — it's one leg upstream. Leaving it eligible
 * made a KeyBank LOC draw the sole candidate whenever the checking-side Zelle
 * was missing from the feed, and the banner blamed the LOC for funding the
 * business directly (see project_kinecta_loc_direct_ach_payments memory).
 */
type PersonalMatchRow = {
  id: string;
  account: string | null;
  payee: string | null;
  statement_name: string | null;
  notes: string | null;
  plaid_account_id: string | null;
};

// The offset line that marks owner money coming into the business: an equity
// "Contributions" account or a "Due to Chris" liability. Both provenance
// detection and the funding classifier below key off it, so keep them in step.
export function isOwnerFundingPath(path: string): boolean {
  return path.includes("Contributions") || path.startsWith("Due to Chris");
}

// How Chris's personal money actually reached the business on a given entry.
//   transfer     — it landed in a business BANK account (a Zelle/ACH/online
//                  transfer from personal checking). Real cash crossed.
//   card-payment — it paid down a business CREDIT CARD directly. Real cash
//                  crossed too, but to the card issuer, not the business bank.
//   move         — no business account received anything: the entry books a
//                  personal purchase onto the business ledger so the business
//                  can claim the expense. Paper only.
export type PersonalFundingKind = "transfer" | "card-payment" | "move";

// Fallbacks for debit lines the chart can't type: a renamed account leaves its
// old path string behind on existing lines (account path drift), and some
// legacy chart accounts never got a `type` at all. Deliberately narrow — the
// line's own classification has to agree with what the name reads like, so
// "U.S. savings bonds and investments" can't pass as a checking account.
const DRIFTED_BANK_RX = /(checking|savings account|operating account|paypal|venmo|bank account)/i;
const DRIFTED_CARD_RX = /(credit card|charge card|\bamex\b|platinum card|\bvisa\b|mastercard)/i;

function debitAccountKind(
  line: { account_path: string; classification?: string | null },
  type: string | null | undefined,
): "bank" | "card" | "other" {
  if (type === "bank") return "bank";
  if (type === "credit_card") return "card";
  if (type) return "other";
  if (line.classification === "asset" && DRIFTED_BANK_RX.test(line.account_path)) return "bank";
  if (line.classification === "liability" && DRIFTED_CARD_RX.test(line.account_path)) return "card";
  return "other";
}

/**
 * Classify a business entry whose offset credits Contributions / Due to Chris.
 *
 * Which business account got DEBITED is the honest signal here, and it beats
 * reading provenance off source_hash: hand-backfilled history rows record real
 * transfers into ••••4192, while QBO-imported and "manual:venmo-…" rows carry a
 * feed-looking source_hash but only ever debit an expense. Asking what the
 * money touched classifies both correctly; asking where the row came from does
 * not.
 */
export function classifyPersonalFunding(
  lines: Array<{ account_path: string; classification?: string | null; debit: number }>,
  accountTypeByPath: Map<string, string | null | undefined>,
): PersonalFundingKind {
  let sawCard = false;
  for (const l of lines) {
    // The Contributions / Due-to-Chris leg is the credit side of this entry;
    // skip it defensively so a rare debit-side offset can't classify itself.
    if (l.debit <= 0 || isOwnerFundingPath(l.account_path)) continue;
    const kind = debitAccountKind(l, accountTypeByPath.get(l.account_path));
    // Cash into a bank account wins outright: on a split entry that both funds
    // the account and pays a card, the account is the headline.
    if (kind === "bank") return "transfer";
    if (kind === "card") sawCard = true;
  }
  return sawCard ? "card-payment" : "move";
}

// The ±5-day window (as ISO date strings) centered on a transaction date.
function contributionWindow(date: string): { from: string; to: string } {
  const center = new Date(`${date}T00:00:00Z`);
  const from = new Date(center);
  from.setUTCDate(from.getUTCDate() - 5);
  const to = new Date(center);
  to.setUTCDate(to.getUTCDate() + 5);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

// Given the same-amount, in-window personal rows (already filtered to exclude
// line-of-credit accounts), decide whether they pin a source card. Shared by
// the single-row lookup and the batched list version so both stay in lockstep.
function pickContributionMatch(
  rows: PersonalMatchRow[],
  memo?: string | null,
): { account: string; id: string | null } | null {
  let hit: { id: string; account: string | null } | null = null;
  if (rows.length === 1) {
    hit = rows[0];
  } else if (rows.length > 1 && memo) {
    const confMatch = memo.match(/Conf#\s*([A-Za-z0-9]+)/i);
    // Bank feed text often mangles the reference (drops a leading zero, adds a
    // trailing checksum char) vs. the Zelle confirmation number, e.g. business
    // "Conf# 0HBU1D56W" showing up as personal-side "...HBU1D56WD" — strip
    // leading zeros so the stable core still matches as a substring.
    const token = confMatch?.[1]?.toLowerCase().replace(/^0+/, "");
    if (token && token.length >= 6) {
      const candidates = rows.filter((r) =>
        [r.payee, r.statement_name, r.notes].some((f) => f?.toLowerCase().includes(token)),
      );
      if (candidates.length === 1) hit = candidates[0];
    }
  }

  if (hit) {
    const account = (hit.account as string | null)?.trim();
    return account ? { account, id: hit.id } : null;
  }

  // Couldn't pin the exact row, but if every same-amount candidate in the
  // window sits on the same personal account, the *card* is still certain even
  // though the specific charge isn't — surface the account label with no link
  // (id = null) rather than showing nothing.
  if (rows.length > 1) {
    const accounts = new Set(
      rows.map((r) => (r.account as string | null)?.trim()).filter((a): a is string => Boolean(a)),
    );
    if (accounts.size === 1) return { account: [...accounts][0], id: null };
  }
  return null;
}

export async function matchContributionSourceAccount(
  supabase: SupabaseServer,
  userId: string,
  date: string,
  amount: number,
  memo?: string | null,
): Promise<{ account: string; id: string | null } | null> {
  const target = -Math.abs(amount);
  const { from, to } = contributionWindow(date);

  const { data } = await supabase
    .from("transactions")
    .select("id, account, payee, statement_name, notes, plaid_account_id")
    .eq("user_id", userId)
    .eq("amount", target)
    .gte("date", from)
    .lte("date", to);

  const all = (data ?? []) as PersonalMatchRow[];

  const { data: locAccounts } = await supabase
    .from("plaid_accounts")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "loan");
  const locIds = new Set((locAccounts ?? []).map((a) => a.id as string));
  const rows = all.filter((r) => !r.plaid_account_id || !locIds.has(r.plaid_account_id));

  return pickContributionMatch(rows, memo);
}

// Batched form of matchContributionSourceAccount for the transactions LIST,
// which only needs a yes/no per visible row. The per-row version fired 2
// queries each (a same-amount personal lookup + the loan-account list), so a
// screen of 75 Contribution / Due-to-Chris rows meant ~150 queries in a burst —
// enough to blow the server render's time budget and 500 the whole page. This
// runs ONE loan-account lookup plus ONE (chunked) personal-transactions fetch
// across the union date window + amount set, then matches every candidate in
// memory with the exact same logic. Returns the set of candidate ids that
// resolve to a real personal source. (How that money reached the business —
// transfer, card payment, or paper move — is a pure function of the entry's own
// lines, so the caller gets it from classifyPersonalFunding with no extra
// query.)
export async function matchContributionSourceIds(
  supabase: SupabaseServer,
  userId: string,
  candidates: Array<{ id: string; date: string; amount: number; memo?: string | null }>,
): Promise<Set<string>> {
  const matched = new Set<string>();
  if (candidates.length === 0) return matched;

  const { data: locAccounts } = await supabase
    .from("plaid_accounts")
    .select("id")
    .eq("user_id", userId)
    .eq("type", "loan");
  const locIds = new Set((locAccounts ?? []).map((a) => a.id as string));

  // Union window + distinct target amounts → one (chunked) fetch instead of one
  // per candidate. Each candidate still matches only rows at ITS amount within
  // ITS ±5-day window, applied in memory below, so results are identical to
  // calling matchContributionSourceAccount per row.
  const windows = candidates.map((c) => ({
    c,
    ...contributionWindow(c.date),
    target: -Math.abs(c.amount),
  }));
  const targets = [...new Set(windows.map((w) => w.target))];
  let minDate: string | null = null;
  let maxDate: string | null = null;
  for (const w of windows) {
    if (minDate === null || w.from < minDate) minDate = w.from;
    if (maxDate === null || w.to > maxDate) maxDate = w.to;
  }

  type WindowRow = PersonalMatchRow & { amount: number; date: string };
  const all: WindowRow[] = [];
  const CHUNK = 1000;
  for (let offset = 0; ; offset += CHUNK) {
    const { data } = await supabase
      .from("transactions")
      .select("id, account, payee, statement_name, notes, plaid_account_id, amount, date")
      .eq("user_id", userId)
      .in("amount", targets)
      .gte("date", minDate!)
      .lte("date", maxDate!)
      .range(offset, offset + CHUNK - 1);
    const rows = (data ?? []) as WindowRow[];
    all.push(...rows);
    if (rows.length < CHUNK) break;
  }
  const usable = all.filter((r) => !r.plaid_account_id || !locIds.has(r.plaid_account_id));

  for (const w of windows) {
    const rows = usable.filter(
      (r) => Number(r.amount) === w.target && r.date >= w.from && r.date <= w.to,
    );
    if (pickContributionMatch(rows, w.c.memo)) matched.add(w.c.id);
  }
  return matched;
}

// The two owner-draw equity buckets. "chris" is the default for any card whose
// owner is chris/joint/unset; "jamie" is for cards carrying Jamie's spend.
export type DistributionOwner = "chris" | "jamie";

// Jamie's side is split into Taycan / Equinox / Charges / Transfers / Car
// Insurance. A moved personal card charge is, by definition, a charge — so it
// books to the Charges bucket rather than piling back onto the parent, which is
// how the old "Jamie Paycheck (Equinox)" account turned into a junk drawer.
// Chris can re-file from the transaction detail screen.
export const DISTRIBUTION_PATHS: Record<DistributionOwner, string> = {
  chris: "Shareholders' equity:Distributions:Distributions - Chris",
  jamie: "Shareholders' equity:Distributions:Distributions - Jamie:Charges",
};

/**
 * Fetch a specific owner's Distribution equity account by path. Used both when
 * first booking a Move-to-Personal and when the user manually re-attributes an
 * already-moved item to the other owner.
 */
export async function resolveDistributionAccountByOwner(
  supabase: SupabaseServer,
  userId: string,
  owner: DistributionOwner,
): Promise<ChartAccount | null> {
  const { data } = await supabase
    .from("business_accounts")
    .select("id, path, classification, type")
    .eq("user_id", userId)
    .eq("is_active", true)
    .eq("path", DISTRIBUTION_PATHS[owner])
    .maybeSingle();
  return (data as ChartAccount | null) ?? null;
}

/**
 * The owner-draw equity account a personal charge on the business card posts to.
 * Looks up the source card's plaid_accounts.owner and routes to that owner's
 * Distribution bucket (e.g. cards used for Jamie's personal spend post to
 * "Distributions - Jamie" instead of Chris's). Falls back to Chris for
 * 'chris'/'joint'/unset owners.
 */
export async function resolveDistributionAccount(
  supabase: SupabaseServer,
  userId: string,
  plaidAccountId: string | null,
): Promise<ChartAccount | null> {
  let owner: DistributionOwner = "chris";
  if (plaidAccountId) {
    const { data } = await supabase
      .from("plaid_accounts")
      .select("owner")
      .eq("id", plaidAccountId)
      .maybeSingle();
    if ((data as { owner: string | null } | null)?.owner === "jamie") owner = "jamie";
  }
  return resolveDistributionAccountByOwner(supabase, userId, owner);
}
