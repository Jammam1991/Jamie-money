import type { SupabaseClient } from "@supabase/supabase-js";
import { buildCashAccountMap } from "./business-cash-account";

// ─── Personal ────────────────────────────────────────────────────────────────

export type ExistingTx = {
  id: string;
  // SIGNED. The candidates map is keyed by ABS amount so a pending→posted pair
  // survives a sign flip, which also parks a charge and its refund under the
  // same key — callers that must not collapse those need the sign back.
  amount: number;
  source_hash: string | null;
  payee: string | null;
  plaid_account_id: string | null;
  account: string | null;
  status: string | null;
  reviewed: boolean | null;
  reviewed_at: string | null;
  // How the row got into the books: "plaid", "csv", "manual", "split",
  // "paycheck", … Null on rows written before the column existed, so callers
  // must treat null as "unknown origin", never as "definitely not Plaid".
  created_via: string | null;
  // True when this row is not in the database yet but was queued earlier in the
  // SAME Plaid batch. Plaid never lists one charge twice in a single `added`
  // array, so a second row matching a queued one is a second real charge.
  inBatch?: boolean;
};

// Rows a person put in the books by hand — a CSV exported from the bank, or a
// transaction typed in directly — as opposed to rows Plaid delivered.
//
// Deliberately an allow-list of known values rather than `!== "plaid"`: rows
// written before the created_via column existed carry null, and reading null as
// "hand imported" would let the looser dedup in plaid-sync swallow genuine
// second charges.
export function isHandImported(createdVia: string | null | undefined): boolean {
  return createdVia === "csv" || createdVia === "manual";
}

export function normalizePayee(p: string | null): string {
  // 30 chars instead of 12 — 12 chars truncated "Zelle Payment To Haik" and
  // "Zelle Payment To Greg Lisk" to identical "zellepayment", causing Zelle
  // payments to different contractors on the same day to dedup against each other.
  return (p ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 30);
}

// Dedup key for statement-imported transactions. Keyed on account + date +
// SIGNED amount, deliberately payee-INDEPENDENT.
//
// The old key was `stmt-{date}-{amount}-{payeeSlug}`. Re-importing the same
// statement with even slightly different wording ("Loan" vs "From Loan 01" for
// the same +$1,389 on the same day) produced a different slug → a different
// hash → the onConflict(user_id,source_hash) guard missed it and inserted a
// duplicate. Dropping payee from the key makes statement re-imports idempotent.
//
// - account is included so the SAME amount+date on two different accounts
//   (e.g. a savings deposit and its matching loan advance) don't collide.
// - amount keeps its sign via toFixed(2) ("-1388.00" vs "1388.00") so an inflow
//   and an equal outflow on the same day stay distinct.
// The batch/categorize import paths already collapse same-day same-amount rows
// via a date±1 pre-match, so this key matches their existing behavior.
export function statementSourceHash(
  account: string | null | undefined,
  date: string,
  amount: number,
): string {
  const acct = (account ?? "").toLowerCase().replace(/\W+/g, "");
  return `stmt-${acct}-${date}-${amount.toFixed(2)}`;
}

// Per-transaction reference numbers embedded in bank descriptors:
//   BofA Zelle            "Zelle payment from HECTOR GUTIERREZ Conf# 1hguzlzem"
//   BofA online transfer  "Online Banking transfer to CHK 7459 Confirmation# XXXXX42499"
//   ACH                   "PushPress DES:TRANSFER ID:ST-S5W6U7A1H4J1 … CO ID:XXXXX48598"
const REFERENCE_RE = /(?:conf(?:irmation)?\s*#|\bid\s*:)\s*([a-z0-9][a-z0-9-]{3,})/gi;

// Card networks put a per-charge invoice code after a star: "FACEBK *WM55FVRC92",
// "FACEBK *ELWZXVDTS2 MENLO PARK". The same slot also carries plain merchant
// names — "TST* VIVA LA MAMMA", "CLEAR *CLEARME.COM", "OPENAI *CHATGPT SUBS" —
// which repeat across charges and would be useless (harmless, but useless) as
// discriminators. Requiring 6+ chars with BOTH a letter and a digit keeps the
// invoice codes and drops the names.
const STAR_REF_RE = /\*\s*([a-z0-9]{6,})\b/gi;

export function referenceTokens(...texts: (string | null | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    const s = String(t);
    for (const m of s.matchAll(REFERENCE_RE)) out.add(m[1].toLowerCase());
    for (const m of s.matchAll(STAR_REF_RE)) {
      const tok = m[1];
      if (/[0-9]/.test(tok) && /[a-z]/i.test(tok)) out.add(tok.toLowerCase());
    }
  }
  return out;
}

// Positive proof that two feed entries are DIFFERENT transactions, used to veto
// a dedup that amount + date + merchant would otherwise wave through.
//
// Why it's needed — two ways the merchant test loses the discriminator:
//
//   1. normalizePayee truncates to 30 chars, shorter than a Zelle's descriptor
//      prefix. "Zelle payment from HECTOR GUTIERREZ Conf# 1hguzlzem" (07/28/2026)
//      and the next day's second $825 from the same person both collapse to
//      "zellepaymentfromhectorgutierre", so the ±2-day dedup dropped the 07/29
//      row and the money never reached the books.
//   2. Plaid's enriched merchant_name is identical across every charge from a
//      vendor. Facebook bills ~daily at $13, all enriching to "Facebook", so
//      only the charges landing 3+ days apart survived — 07/19, 07/22, 07/25
//      are in the books while 07/20, 07/23, 07/24 and 07/27 were all eaten.
//      The per-charge invoice code ("FACEBK *WM55FVRC92") is the only thing
//      telling them apart.
//
// Deliberately conservative — returns false (i.e. "no opinion", let the caller's
// own test decide) unless BOTH sides carry references:
//   * The cross-item case this dedup exists for sees the same physical charge
//     twice, so the descriptors — and their references — are identical.
//   * When one item enriches the merchant and drops the raw descriptor, that
//     side has no reference at all and nothing is proven.
//
// The test is "neither set contains the other", not overlap and not equality:
//
//   * Overlap is too weak. ACH descriptors repeat a shared company id, so
//     "ID:W5946 … CO ID:XXXXX33497" and "ID:W5947 … CO ID:XXXXX33497" are two
//     different Amex payments sharing one token — they must still conflict.
//   * Equality is too strong, because one side is routinely richer than the
//     other. A stored row carries BOTH payee and statement_name, and either can
//     hold extra text: one Hector rent row's statement_name had a neighbouring
//     transfer's "Confirmation# XXXXX13655" glued on, and a Comerica paystub
//     row held two payroll slice ids at once. Incoming {lwscf6c66} vs stored
//     {lwscf6c66, xxxxx13655} is the SAME payment described twice, and equality
//     called it a conflict — reporting rows as missing that were sitting in the
//     books, and (worse) able to wave a real duplicate through on sync.
//
// A subset means the richer side simply says more about the same payment.
// Genuinely different payments each carry a reference the other lacks.
export function hasConflictingReference(
  a: (string | null | undefined)[],
  b: (string | null | undefined)[],
): boolean {
  const ta = referenceTokens(...a);
  if (ta.size === 0) return false;
  const tb = referenceTokens(...b);
  if (tb.size === 0) return false;
  let aHasExclusive = false;
  for (const t of ta) if (!tb.has(t)) { aHasExclusive = true; break; }
  if (!aHasExclusive) return false; // a ⊆ b
  for (const t of tb) if (!ta.has(t)) return true; // each side has its own
  return false; // b ⊆ a
}

// Normalize a free-text account name so near-identical strings collapse to the
// same key. Strips case, whitespace, and special chars like ® ™ © so that e.g.
// "Barclays View Mastercard" and "Barclays View® Mastercard®" — which arise
// when the same physical card has been linked through Plaid twice (because of
// a reconnection, generating two plaid_accounts rows with slightly different
// names) — are treated as the same account for dedup purposes.
export function normalizeAccount(name: string | null): string {
  return (name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

// Supabase .in() has a practical URL-length limit; chunk the date list.
const DATE_CHUNK = 200;
// PostgREST caps every response at 1000 rows regardless of .limit(), so each
// chunk has to be paged until a short page comes back.
const CANDIDATE_PAGE = 1000;

// Batch lookup: given a set of {date, amount} candidates, fetch any existing
// transactions that could match. Used to dedup a whole Plaid sync batch in
// one DB round-trip instead of one query per Plaid transaction.
//
// Returns a map keyed by `${date}|${abs_amount}` → array of existing rows
// to scan in JS for payee similarity.
export async function fetchPersonalCandidates(
  supabase: SupabaseClient,
  userId: string,
  candidates: { date: string }[],
): Promise<Map<string, ExistingTx[]>> {
  if (candidates.length === 0) return new Map();
  const exactDates = [...new Set(candidates.map((c) => c.date))];
  // Expand ±2 days so dedup catches Simplifi/Plaid date drifts (e.g. Zelle
  // initiated Mar 28 in Simplifi but posted Mar 30 on the bank statement).
  const dates = [...new Set(exactDates.flatMap((d) => {
    const result: string[] = [];
    for (let offset = -2; offset <= 2; offset++) {
      const dt = new Date(`${d}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() + offset);
      result.push(dt.toISOString().slice(0, 10));
    }
    return result;
  }))];

  const byKey = new Map<string, ExistingTx[]>();
  for (let i = 0; i < dates.length; i += DATE_CHUNK) {
    const slice = dates.slice(i, i + DATE_CHUNK);
    let offset = 0;
    for (;;) {
      const { data, error } = await supabase
        .from("transactions")
        .select("id, date, amount, payee, source_hash, plaid_account_id, account, status, reviewed, reviewed_at, created_via")
        .eq("user_id", userId)
        .in("date", slice)
        .order("id", { ascending: true })
        .range(offset, offset + CANDIDATE_PAGE - 1);

      // Never fall through to an empty map on error: callers read "absent from
      // the map" as "not in the database" and insert, which creates duplicates.
      if (error) throw new Error(`fetchPersonalCandidates: ${error.message}`);

      const rows = data ?? [];
      for (const r of rows) {
        const abs = Math.abs(Number(r.amount));
        const key = `${r.date}|${abs}`;
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key)!.push({
          id: r.id,
          amount: Number(r.amount),
          source_hash: r.source_hash,
          payee: r.payee,
          plaid_account_id: r.plaid_account_id,
          account: r.account,
          status: r.status,
          reviewed: r.reviewed,
          reviewed_at: r.reviewed_at,
          created_via: r.created_via ?? null,
        });
      }

      if (rows.length < CANDIDATE_PAGE) break;
      offset += CANDIDATE_PAGE;
    }
  }
  return byKey;
}

// Within a pre-fetched candidates map, find a non-Plaid (CSV/manual) row that
// matches by date + abs(amount) + normalized payee prefix.
// Returns null if no match.
export function findPersonalMatch(
  byKey: Map<string, ExistingTx[]>,
  date: string,
  amount: number,
  payee: string | null,
  newSourceHash: string,
  // The Plaid account the INCOMING row belongs to, when it has one. A bank CSV
  // uploaded from an account's own page carries that account's UUID; a Plaid
  // sync deliberately passes nothing (see below).
  incomingPlaidAccountId?: string | null,
  // Existing rows an earlier line of the SAME upload already matched. Two real
  // $13.00 charges on one day must not both fold into the one existing $13.00
  // row (the second would never be added).
  skipIds?: ReadonlySet<string>,
  // Only match a row of the same sign. A Plaid sync sets this: a refund must
  // never fold into the charge it refunds. Bank CSVs leave it off — some export
  // purchases as positive numbers, and matching those by size alone is what
  // keeps a flipped file from landing beside the rows Plaid already has.
  requireSameSign?: boolean,
): ExistingTx | null {
  const abs = Math.abs(amount);
  const normalizedNew = normalizePayee(payee);

  // Merge against CSV/manual rows (plaid_account_id is null), plus rows on the
  // SAME Plaid account the incoming row belongs to.
  //
  // The rule used to be "never merge anything Plaid-linked", and the reason
  // given was that a row linked to a *different* Plaid account is a real
  // separate transaction — merging it would silently drop the credit card
  // charge. True, but the guard was wider than the reason: it also refused the
  // same account, which is the one case where both copies are provably the
  // same transaction. That is why uploading a bank CSV into a Plaid-linked
  // account (the usual move while an item is broken) duplicated every row Plaid
  // had already synced for those days, despite the caller's comment promising
  // otherwise.
  //
  // A Plaid sync must keep the strict behaviour and passes no account here: its
  // rows already ran through findSameAccountDuplicate, which weighs pending
  // state, signs, references and same-day repeats before collapsing two rows on
  // one account. This matcher only tests date + amount + payee, and two real
  // charges can agree on all three (two Delta tickets at $836.73 on the same
  // day, both enriched to merchant "American Express").
  const eligible = (r: ExistingTx) => {
    if (r.source_hash === newSourceHash) return false;
    if (skipIds?.has(r.id)) return false;
    if (requireSameSign && Math.sign(r.amount) !== Math.sign(amount)) return false;
    // A row queued earlier in the same Plaid batch is a second real charge, and
    // a split piece or balance adjustment stands for no bank line of its own —
    // none of them is the typed-in or CSV row this matcher looks for.
    if (r.inBatch) return false;
    const hash = r.source_hash ?? "";
    if (hash.startsWith("split:") || hash.startsWith("balance-adjust:")) return false;
    if (r.plaid_account_id === null) return true;
    return !!incomingPlaidAccountId && r.plaid_account_id === incomingPlaidAccountId;
  };

  // Exact date first. The no-payee fallback (match by date+amount alone) is
  // restricted to the exact date — it's far too loose for the drift window.
  const exactMatch = (byKey.get(`${date}|${abs}`) ?? []).find((r) => {
    if (!eligible(r)) return false;
    if (!normalizedNew) return true;
    return normalizePayee(r.payee) === normalizedNew;
  });
  if (exactMatch) return exactMatch;
  if (!normalizedNew) return null;

  // ±2-day drift window (Simplifi initiation date vs bank posting date).
  // fetchPersonalCandidates has always pre-fetched these offsets, but they
  // were never scanned — the drift protection was dead. Payee must match.
  for (const offset of [-2, -1, 1, 2]) {
    const dt = new Date(`${date}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + offset);
    const key = `${dt.toISOString().slice(0, 10)}|${abs}`;
    const match = (byKey.get(key) ?? []).find(
      (r) => eligible(r) && normalizePayee(r.payee) === normalizedNew,
    );
    if (match) return match;
  }
  return null;
}

// Filter a batch of incoming CSV rows against existing personal transactions.
// Skips any incoming row that matches an existing tx by date + abs(amount) +
// normalized payee — even if their source_hash values differ. Returns the
// rows that should actually be upserted, the count of skipped rows, and the
// matched pairs so callers can sync mutable fields (e.g. exclusion) on the
// existing rows.
export async function dedupCsvAgainstExisting<
  T extends {
    date: string;
    amount: number;
    payee: string;
    source_hash: string;
    // Set when the CSV was uploaded from a specific account's page, so the
    // matcher can also recognise rows Plaid already delivered for that account.
    plaid_account_id?: string | null;
  },
>(
  supabase: SupabaseClient,
  userId: string,
  rows: T[],
  // Pass one set across chunks of the same upload so a pair split over two
  // chunks is still kept apart.
  claimed: Set<string> = new Set<string>(),
): Promise<{ toInsert: T[]; skipped: number; matches: { incoming: T; existingId: string }[] }> {
  if (rows.length === 0) return { toInsert: [], skipped: 0, matches: [] };

  const byKey = await fetchPersonalCandidates(supabase, userId, rows);

  // An existing row with the very same source_hash as an incoming line IS
  // that line from an earlier upload (the insert's ON CONFLICT skips it). It
  // is spoken for, so it can't also swallow that line's identical twin.
  const incomingHashes = new Set(rows.map((r) => r.source_hash));
  for (const list of byKey.values()) {
    for (const ex of list) {
      if (ex.source_hash && incomingHashes.has(ex.source_hash)) claimed.add(ex.id);
    }
  }

  const toInsert: T[] = [];
  const matches: { incoming: T; existingId: string }[] = [];
  for (const r of rows) {
    const match = findPersonalMatch(
      byKey,
      r.date,
      r.amount,
      r.payee,
      r.source_hash,
      r.plaid_account_id ?? null,
      claimed,
    );
    if (match) {
      claimed.add(match.id);
      matches.push({ incoming: r, existingId: match.id });
    } else toInsert.push(r);
  }
  return { toInsert, skipped: matches.length, matches };
}

// Like findPersonalMatch but matches against ALL existing transactions (including
// Plaid-linked). Used by the category-import flow to update categories on
// Plaid transactions based on what the user set in Simplifi.
//
// Matching strategy, in order:
//   1. Same source_hash (re-import of the same CSV row).
//   2. Strict: normalized payee (first 12 alphanumeric chars) equality.
//   3. Fuzzy: same first significant word, but ONLY against a single
//      Plaid-linked candidate. Plaid often truncates merchant names
//      ("Vercel Inc.") while Simplifi keeps the full string ("Vercel Inc.
//      Covina Usa") — same first word picks both up. Limited to Plaid-linked
//      rows because two distinct same-day same-amount CSV imports might
//      legitimately share a first word (e.g. two "Amazon" purchases).
//   4. No payee on the incoming row → match by date+amount alone.
export function findMatchForCategoryImport(
  byKey: Map<string, ExistingTx[]>,
  date: string,
  amount: number,
  payee: string | null,
  incomingSourceHash: string,
): ExistingTx | null {
  const abs = Math.abs(amount);

  // Collect candidates across a ±2 day window. Simplifi and Plaid sometimes
  // report the same Zelle/ACH transaction with dates up to 2 days apart
  // (initiation date vs bank posting date).
  const allCandidates: ExistingTx[] = [];
  const seen = new Set<string>();
  for (let offset = -2; offset <= 2; offset++) {
    const dt = new Date(`${date}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + offset);
    const key = `${dt.toISOString().slice(0, 10)}|${abs}`;
    for (const c of byKey.get(key) ?? []) {
      if (!seen.has(c.id)) { seen.add(c.id); allCandidates.push(c); }
    }
  }
  if (!allCandidates.length) return null;

  // 1. Same source_hash.
  const sameHash = allCandidates.find((r) => r.source_hash === incomingSourceHash);
  if (sameHash) return sameHash;

  const normalizedNew = normalizePayee(payee);

  // 2. Strict normalized-payee match — prefer exact-date candidates first.
  if (normalizedNew) {
    const exactKey = `${date}|${abs}`;
    const exactCandidates = byKey.get(exactKey) ?? [];
    const strictExact = exactCandidates.find((r) => normalizePayee(r.payee) === normalizedNew);
    if (strictExact) return strictExact;
    const strict = allCandidates.find((r) => normalizePayee(r.payee) === normalizedNew);
    if (strict) return strict;
  }

  // 3. Fuzzy: same first word against exactly one Plaid-linked candidate.
  const firstWord = (payee ?? "").toLowerCase().trim().split(/\s+/)[0] ?? "";
  if (firstWord.length >= 4) {
    const plaidMatches = allCandidates.filter((r) => {
      if (r.plaid_account_id === null) return false;
      const cw = (r.payee ?? "").toLowerCase().trim().split(/\s+/)[0] ?? "";
      return cw === firstWord;
    });
    if (plaidMatches.length === 1) return plaidMatches[0]!;
  }

  // 4. Fallback when the incoming row has no payee at all.
  if (!normalizedNew) return allCandidates[0] ?? null;

  return null;
}

// Classify incoming CSV rows as either "insert" (no existing match) or "update"
// (matches an existing transaction by date + abs(amount) + payee, including
// Plaid-linked rows). Used by the Simplifi upload so CSV data is authoritative.
export async function classifyCsvRows<
  T extends { date: string; amount: number; payee: string; source_hash: string },
>(
  supabase: SupabaseClient,
  userId: string,
  rows: T[],
): Promise<{ toInsert: T[]; toUpdate: { id: string; row: T }[] }> {
  if (rows.length === 0) return { toInsert: [], toUpdate: [] };

  const byKey = await fetchPersonalCandidates(supabase, userId, rows);

  const toInsert: T[] = [];
  const toUpdate: { id: string; row: T }[] = [];
  // Track which DB ids have already been claimed by an earlier CSV row so two
  // CSV rows never fight over the same existing transaction.
  const claimed = new Set<string>();

  for (const r of rows) {
    const match = findMatchForCategoryImport(byKey, r.date, r.amount, r.payee, r.source_hash);
    if (match && !claimed.has(match.id)) {
      claimed.add(match.id);
      toUpdate.push({ id: match.id, row: r });
    } else {
      toInsert.push(r);
    }
  }
  return { toInsert, toUpdate };
}

// ─── Business ────────────────────────────────────────────────────────────────

export type ExistingBizTx = {
  id: string;
  name: string | null;
  type: string | null;
  // Matched as the other leg of a transfer another account's row already booked.
  transferSide?: boolean;
};

// Batch lookup: for a set of incoming QBO transactions, fetch every existing
// business_transactions row on those dates (plus a ±2 day window) so we can
// fuzzy-match against them without one query per incoming row. The wider
// window catches bank-feed rows whose settlement date drifted from the QBO
// book date — e.g. a Stripe payout booked on the 13th but settling on the 14th.
export type ExistingBizCandidate = {
  id: string;
  name: string | null;
  amount: number;
  source_hash: string;
  date: string;
};

const FUZZY_DATE_WINDOW_DAYS = 2;

function shiftDate(iso: string, offsetDays: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

export async function fetchBusinessCandidates(
  supabase: SupabaseClient,
  userId: string,
  dates: string[],
): Promise<Map<string, ExistingBizCandidate[]>> {
  if (dates.length === 0) return new Map();

  // Expand each incoming date by ±FUZZY_DATE_WINDOW_DAYS so adjacent-day
  // bank-feed entries surface as candidates.
  const expanded = new Set<string>();
  for (const d of dates) {
    for (let offset = -FUZZY_DATE_WINDOW_DAYS; offset <= FUZZY_DATE_WINDOW_DAYS; offset++) {
      expanded.add(shiftDate(d, offset));
    }
  }
  const uniq = [...expanded];

  // Keyed by amount only — date-window check happens in the matcher.
  const byKey = new Map<string, ExistingBizCandidate[]>();
  for (let i = 0; i < uniq.length; i += DATE_CHUNK) {
    const slice = uniq.slice(i, i + DATE_CHUNK);
    let offset = 0;
    for (;;) {
      const { data, error } = await supabase
        .from("business_transactions")
        .select("id, date, amount, name, source_hash")
        .eq("user_id", userId)
        .in("date", slice)
        .order("id", { ascending: true })
        .range(offset, offset + CANDIDATE_PAGE - 1);

      // Never fall through to an empty map on error: callers read "absent from
      // the map" as "not in the database" and insert, which creates duplicates.
      if (error) throw new Error(`fetchBusinessCandidates: ${error.message}`);

      const rows = data ?? [];
      for (const r of rows) {
        const abs = Math.abs(Number(r.amount));
        const key = abs.toFixed(2);
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key)!.push({
          id: r.id,
          name: r.name,
          amount: Number(r.amount),
          source_hash: r.source_hash,
          date: r.date,
        });
      }

      if (rows.length < CANDIDATE_PAGE) break;
      offset += CANDIDATE_PAGE;
    }
  }
  return byKey;
}

function daysBetween(a: string, b: string): number {
  const ms = Math.abs(
    new Date(`${a}T00:00:00Z`).getTime() - new Date(`${b}T00:00:00Z`).getTime(),
  );
  return Math.round(ms / 86_400_000);
}

// Returns an existing tx id if the incoming QBO row fuzzy-matches one.
// Same-date matches require abs(amount) + normalized payee. Cross-date matches
// (within ±FUZZY_DATE_WINDOW_DAYS) only fire when the existing row is a
// bank-feed-created entry (source_hash 'bankfeed:...') — bank settlement
// commonly lags the QBO book date by a day or two. Skips rows with the same
// source_hash (the upsert's unique constraint covers exact re-imports cleanly).
// Honors the `claimed` set so two incoming rows can't be merged onto the same
// existing tx.
export function findBusinessFuzzyMatch(
  byKey: Map<string, ExistingBizCandidate[]>,
  date: string,
  amount: number,
  name: string | null,
  incomingSourceHash: string,
  claimed: Set<string>,
): string | null {
  const abs = Math.abs(amount);
  const key = abs.toFixed(2);
  const candidates = byKey.get(key);
  if (!candidates?.length) return null;
  const target = normalizePayee(name);

  // Prefer exact-date matches; fall back to cross-date bank-feed candidates.
  const exactDate: ExistingBizCandidate[] = [];
  const crossDate: ExistingBizCandidate[] = [];
  for (const c of candidates) {
    if (claimed.has(c.id)) continue;
    if (c.source_hash === incomingSourceHash) continue;
    // Allow matching when the existing row has no name, OR when it is a
    // bank-feed row — bank-assigned payees ("Payment Thank You", "MOBILE
    // PAYMENT - THANK YOU") often differ from the QBO payee for the same
    // physical transaction (e.g. QBO "US Bank" vs bank feed "Payment Thank
    // You"). Date + amount is sufficient for bank-feed rows.
    if (target && c.name && normalizePayee(c.name) !== target && !c.source_hash.startsWith("bankfeed:")) continue;

    if (c.date === date) {
      exactDate.push(c);
    } else if (
      (c.source_hash.startsWith("bankfeed:") ||
        (c.source_hash.startsWith("qbo:api:") && incomingSourceHash.startsWith("qbo:api:"))) &&
      daysBetween(c.date, date) <= FUZZY_DATE_WINDOW_DAYS
    ) {
      // Two QBO rows a few days apart are also allowed to cross-date-match —
      // QuickBooks itself sometimes exports the same real payment twice under
      // slightly different book dates (e.g. checking-side vs card-side entry
      // for one card payment), which the old bankfeed-only branch missed.
      crossDate.push(c);
    }
  }

  return exactDate[0]?.id ?? crossDate[0]?.id ?? null;
}

// Find an existing business_transactions journal entry that matches a
// bank-feed item by date + absolute amount. Used so categorizing a feed
// item that already corresponds to a manually-entered (or QBO-imported)
// journal entry silently matches instead of creating a duplicate.
// Cash direction implied by a transaction's type. Refunds/deposits move money
// IN; expenses/checks/etc. move money OUT. Transfers, card payments and journal
// entries can go either way, so they're left as null (wildcard) and never
// blocked by the direction guard below.
function typeDirection(type: string | null): "in" | "out" | null {
  if (type === "Deposit" || type === "Credit Card Credit") return "in";
  if (
    type === "Expense" ||
    type === "Check" ||
    type === "Bill Payment" ||
    type === "Credit Card Expense" ||
    type === "Owner Paid" ||
    type === "Payroll Check"
  )
    return "out";
  return null;
}

export async function findBusinessDuplicate(
  supabase: SupabaseClient,
  userId: string,
  date: string,
  amount: number,
  // A signed direction, when known, prevents a refund (money IN) from ever
  // matching a same-magnitude charge (money OUT) on an adjacent day — which
  // would otherwise book the credit as a debit. Pass "in"/"out" from the feed
  // item's sign; omit to keep the legacy magnitude-only behavior.
  // `plaidAccountId` is the feed row's own account. Pass it so the second leg
  // of a transfer between two linked accounts finds the entry the first leg
  // already booked (see the transfer-side note below).
  opts?: { direction?: "in" | "out"; plaidAccountId?: string | null },
): Promise<ExistingBizTx | null> {
  const abs = Math.abs(amount);
  const wantDir = opts?.direction ?? null;

  // ±3 days (was ±1) — Stripe payout settlement dates can drift further than a
  // single day from their QBO book date, which let auto-split re-create a
  // second bank-account debit for a payout already booked (e.g. 06/23 vs the
  // existing entry a few days off) instead of matching the existing one.
  const dt = new Date(date);
  const prev = new Date(dt); prev.setDate(prev.getDate() - 3);
  const next = new Date(dt); next.setDate(next.getDate() + 3);
  const dateFrom = prev.toISOString().slice(0, 10);
  const dateTo = next.toISOString().slice(0, 10);

  const { data: nearby } = await supabase
    .from("business_transactions")
    .select("id, name, type, date, source_hash")
    .eq("user_id", userId)
    .gte("date", dateFrom)
    .lte("date", dateTo)
    .eq("amount", abs)
    .limit(20);

  // A "Send to Business" mirror (`personal-to-biz:`) books a charge that sat on
  // a PERSONAL card: expense vs Due to Chris, no business bank or card line. A
  // business bank row can never be that entry. Matching one swallowed the bank
  // row — a $439 Capital One payment out of ••••4192 (repaying Chris for a
  // Facebook ad) matched the $439 ad's mirror the same day, and a $20 Vercel
  // charge on Amex ••••3001 vanished into a $20 Anthropic mirror.
  // "Owner Paid" quick entries are the same shape: Chris paid out of his own
  // pocket, so there's no business bank or card line for a feed row to be.
  // A $20 Owner Paid swallowed a different $20 business card charge within 3
  // days, and the real charge never reached the books.
  const data = (nearby ?? []).filter(
    (r) =>
      !String(r.source_hash ?? "").startsWith("personal-to-biz:") &&
      String(r.type ?? "").toLowerCase() !== "owner paid",
  );

  // Also check if any of these are already linked to a bank-feed item —
  // if so, they shouldn't be matched again (one bank-feed → one journal entry).
  if (!data.length) return null;

  const ids = data.map((r) => r.id);
  const { data: alreadyLinked } = await supabase
    .from("business_bank_feed")
    .select("business_transaction_id, plaid_account_id")
    .eq("user_id", userId)
    .in("business_transaction_id", ids);

  // Entry id → the accounts whose feed rows already point at it.
  const linkedFrom = new Map<string, Set<string | null>>();
  for (const r of alreadyLinked ?? []) {
    const id = r.business_transaction_id as string;
    if (!linkedFrom.has(id)) linkedFrom.set(id, new Set());
    linkedFrom.get(id)!.add((r.plaid_account_id as string | null) ?? null);
  }

  // TRANSFER SIDE. A card payment out of ••••4192 shows up twice: once on the
  // bank feed ("AMERICAN EXPRESS ACH PMT") and once on the card's feed
  // ("MOBILE PAYMENT - THANK YOU"). Both legs are ONE journal entry. The rule
  // above ("already linked → skip") is right for one account, but it also
  // skipped the entry the OTHER account's row had booked, so the second leg
  // always booked a fresh entry and the payment left ••••4192 twice. That put
  // the bank $11.5k below the real balance by 11/2026.
  //
  // An entry claimed by another account's row is still this row's match when
  // it posts this row's exact amount to this row's own account, in this row's
  // direction (money out → credit, money in → debit). That line check is
  // stricter than the type-based direction guard, so it replaces it here.
  const transferSide = new Set<string>();
  const ownAcctId = opts?.plaidAccountId ?? null;
  if (ownAcctId && wantDir) {
    const crossLinked = data
      .filter((r) => {
        const from = linkedFrom.get(r.id);
        return from && !from.has(ownAcctId);
      })
      .map((r) => r.id);
    if (crossLinked.length) {
      const cash = (await buildCashAccountMap(supabase, userId, [ownAcctId])).get(ownAcctId);
      if (cash) {
        const { data: ownLines } = await supabase
          .from("business_transaction_lines")
          .select("transaction_id, debit, credit")
          .eq("user_id", userId)
          .eq("account_id", cash.id)
          .in("transaction_id", crossLinked);
        for (const l of ownLines ?? []) {
          const posted = wantDir === "out" ? Number(l.credit) : Number(l.debit);
          if (Math.abs(posted - abs) < 0.005) transferSide.add(l.transaction_id as string);
        }
      }
    }
  }

  // Prefer exact date match; fall back to nearest within the ±3 day window.
  const candidates = data
    .filter((r) => {
      if (transferSide.has(r.id)) return true;
      if (linkedFrom.has(r.id)) return false;
      // Direction guard: never match across opposite cash directions (a refund
      // vs a same-amount charge). Wildcard types (transfers, card payments)
      // always pass so transfer dedup is unaffected.
      if (!wantDir) return true;
      const d = typeDirection(r.type);
      return d === null || d === wantDir;
    })
    .sort((a, b) => {
      const da = Math.abs(new Date(a.date).getTime() - new Date(date).getTime());
      const db = Math.abs(new Date(b.date).getTime() - new Date(date).getTime());
      return da - db;
    });
  const match = candidates[0];
  return match
    ? { id: match.id, name: match.name, type: match.type, transferSide: transferSide.has(match.id) }
    : null;
}
