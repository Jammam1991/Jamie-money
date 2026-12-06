// Filters the Business transactions list shares with its CSV download
// (app/api/export/business-transactions), so the file always holds the rows
// the screen shows.
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import { matchContributionSourceIds, isOwnerFundingPath } from "@/lib/move-to-personal";
import { sanitizeSearchTerm, wordStartPatterns, parseSearchQuery, amountClauses } from "@/lib/search";

export const MOVED_FILTERS = ["from", "to", "any"] as const;
export type MovedFilter = (typeof MOVED_FILTERS)[number];

const NO_MATCH = ["00000000-0000-0000-0000-000000000000"];

/**
 * "Unreconciled only" as one database filter: add this embed to the select,
 * then `.not("unrecline.reconciliation_id", "is", null).is("unrecline", null)`
 * keeps transactions with NO line locked to a finished reconciliation.
 */
export const UNRECONCILED_EMBED = "unrecline:business_transaction_lines(id)";

/**
 * "Moved from / to Personal" filter: the ids of the transactions that carry the
 * ← P / → P badges in the period. Shared by the Business list and its CSV
 * download, so the file holds exactly what the screen shows (the download
 * used to ignore this filter and export every row).
 *
 * None of those signals is a column on business_transactions (two are, two
 * live on the personal side or on the journal lines), so the filter resolves
 * to an explicit id set BEFORE the main query. That keeps paging and the
 * result count honest. A very large id set makes for a long request URL, but
 * "moved" rows are deliberate per-transaction actions, so the set stays small.
 *
 * `errors` lists any lookup that failed; the ids are then incomplete.
 */
export async function resolveMovedTxIds(
  supabase: SupabaseClient,
  userId: string,
  movedFilter: MovedFilter,
  effFrom: string,
  effTo: string,
): Promise<{ ids: string[]; errors: string[] }> {
  const errors: string[] = [];
  const CHUNK = 1000;
  const matchIds = new Set<string>();

  // Page through an id-only select; PostgREST caps each response at 1,000.
  async function collectTxIds(
    apply: (qb: ReturnType<typeof buildIdQuery>) => ReturnType<typeof buildIdQuery>,
    into: Set<string>,
  ) {
    const { data, error } = await fetchAllRows<{ id: string }>(
      (from, to) => apply(buildIdQuery()).order("id", { ascending: true }).range(from, to),
      { pageSize: CHUNK },
    );
    if (error) errors.push(error.message);
    for (const r of data) into.add(r.id);
  }
  function buildIdQuery() {
    return supabase
      .from("business_transactions")
      .select("id")
      .eq("user_id", userId)
      .gte("date", effFrom)
      .lte("date", effTo);
  }

  if (movedFilter === "from" || movedFilter === "any") {
    // (1) "Owner Paid" — Chris paid it out of a personal account.
    // (2) A "Send to Business" mirror created on the personal side.
    // (3) A Contributions / Due-to-Chris credit that ties back to a REAL
    // personal-side row. Same gate as the badge (and the detail banner): an
    // unmatched contribution can be a partner's, so it isn't "from Personal".
    const candidateIds = new Set<string>();
    const [, , ...patternResults] = await Promise.all([
      collectTxIds((qb) => qb.eq("type", "Owner Paid"), matchIds),
      collectTxIds((qb) => qb.like("source_hash", "personal-to-biz:%"), matchIds),
      ...["%Contributions%", "Due to Chris%"].map((pattern) =>
        fetchAllRows<{ transaction_id: string; account_path: string }>(
          (from, to) =>
            supabase
              .from("business_transaction_lines")
              .select("transaction_id, account_path, business_transactions!inner(user_id, date)")
              .eq("business_transactions.user_id", userId)
              .gte("business_transactions.date", effFrom)
              .lte("business_transactions.date", effTo)
              .gt("credit", 0)
              .ilike("account_path", pattern)
              .order("id", { ascending: true })
              .range(from, to),
          { pageSize: CHUNK },
        ),
      ),
    ]);
    for (const { data: rows, error } of patternResults) {
      if (error) errors.push(error.message);
      for (const r of rows) {
        if (isOwnerFundingPath(r.account_path)) candidateIds.add(r.transaction_id);
      }
    }
    // Rows already matched by (1)/(2) don't need the lookup.
    const toMatch = [...candidateIds].filter((id) => !matchIds.has(id));
    const ID_CHUNK = 200;
    const candidates: Array<{ id: string; date: string; amount: number; memo: string | null }> = [];
    const toMatchChunks: string[][] = [];
    for (let i = 0; i < toMatch.length; i += ID_CHUNK) toMatchChunks.push(toMatch.slice(i, i + ID_CHUNK));
    const candidateResults = await Promise.all(
      toMatchChunks.map((chunk) =>
        supabase
          .from("business_transactions")
          .select("id, date, amount, memo, type, source_hash")
          .in("id", chunk),
      ),
    );
    for (const { data, error } of candidateResults) {
      if (error) errors.push(error.message);
      for (const r of (data ?? []) as Array<Record<string, unknown>>) {
        if (r.type === "Owner Paid") continue;
        const sh = r.source_hash;
        if (typeof sh === "string" && sh.startsWith("personal-to-biz:")) continue;
        candidates.push({
          id: r.id as string,
          date: r.date as string,
          amount: Number(r.amount),
          memo: (r.memo as string | null) ?? null,
        });
      }
    }
    try {
      const matched = await matchContributionSourceIds(supabase, userId, candidates);
      for (const id of matched) matchIds.add(id);
    } catch (e) {
      console.error("[business tx] moved-from-personal filter match failed", e);
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }

  if (movedFilter === "to" || movedFilter === "any") {
    // (1) "Send to Personal" — the exclusion flag.
    await collectTxIds((qb) => qb.eq("exclusion", true), matchIds);

    // (2) A bank-feed charge whose expense was mirrored onto the personal
    // books (whole move or split). The mirrors live on the personal
    // `transactions` table, keyed by the feed id inside their source_hash.
    const feedIds = new Set<string>();
    const { data: mirrorHashRows, error: mirrorErr } = await fetchAllRows<{ source_hash: string | null }>(
      (from, to) =>
        supabase
          .from("transactions")
          .select("source_hash")
          .eq("user_id", userId)
          .like("source_hash", "bizfeedmirror%")
          .order("id", { ascending: true })
          .range(from, to),
      { pageSize: CHUNK },
    );
    if (mirrorErr) errors.push(mirrorErr.message);
    for (const r of mirrorHashRows) {
      const hash = r.source_hash ?? "";
      if (hash.startsWith("bizfeedmirror-split:")) {
        const id = hash.slice("bizfeedmirror-split:".length).split(":")[0];
        if (id) feedIds.add(id);
      } else if (hash.startsWith("bizfeedmirror:")) {
        const id = hash.slice("bizfeedmirror:".length);
        if (id) feedIds.add(id);
      }
    }
    const hashes = [...feedIds].map((f) => `bankfeed:${f}`);
    const HASH_CHUNK = 100;
    const hashChunks: string[][] = [];
    for (let i = 0; i < hashes.length; i += HASH_CHUNK) hashChunks.push(hashes.slice(i, i + HASH_CHUNK));
    const hashResults = await Promise.all(
      hashChunks.map((chunk) =>
        supabase
          .from("business_transactions")
          .select("id")
          .eq("user_id", userId)
          .gte("date", effFrom)
          .lte("date", effTo)
          .in("source_hash", chunk),
      ),
    );
    for (const { data, error } of hashResults) {
      if (error) errors.push(error.message);
      for (const r of (data ?? []) as { id: string }[]) matchIds.add(r.id);
    }
  }

  return { ids: matchIds.size > 0 ? [...matchIds] : NO_MATCH, errors };
}

// Free-text search resolves to a single OR clause. Built BEFORE the query
// chain (it needs its own awaited lookup) so the chain itself stays sync and
// can be replayed for the filtered-total pages. Shared with the CSV download,
// which used to search name and memo only, so the file and the list disagreed.
//
// Match name/memo at the start of a word ("pace" → "PACEFINANCE", not
// "workSPACE"); also match the amount when the term parses as a number, and
// match the category (journal-line account_path) as a substring so a search
// like "Distributions" surfaces every distribution regardless of payee. The
// category lives on the child line table, so we resolve the matching
// transaction ids first (chunked + date-bounded, mirroring splitTxIds) and
// OR them into the same clause — preserving OR semantics with name/memo.
export async function buildBusinessSearchClause(
  supabase: SupabaseClient,
  userId: string,
  q: string,
  effFrom: string,
  effTo: string,
): Promise<string | null> {
  let searchOrClause: string | null = null;
  // Mirrors the personal page: an OR of every reading of what was typed —
  // the whole string as text, a bare number as ±amount, and "Hector 126" as
  // name AND amount. The mixed reading is ADDED, never substituted, so a
  // payee that genuinely ends in digits keeps working. See parseSearchQuery.
  const { text, amount, split, amountOnly } = parseSearchQuery(q);
  const term = sanitizeSearchTerm(q);
  // When a name+amount split applies, the category lookup uses the name half:
  // no account_path contains "Hector 126", so searching the whole string
  // there would just cost a query and find nothing.
  // A query that is only an amount does no text matching at all, so it needs
  // no account_path lookup either — and skipping it matters more here than on
  // the personal side, because a numbered chart of accounts ("3100 Owner's
  // Equity") would otherwise make "100" pull in every row on that account.
  const catTerm = amountOnly ? "" : split ? sanitizeSearchTerm(text) : term;
  if (term) {
    const patterns = wordStartPatterns(term);
    const catTxIds = new Set<string>();
    if (catTerm) {
      // The CATEGORY side only. Every entry also has a bank or card line, so
      // searching "amex" or "bank" matched thousands of entries through
      // their bank line; that id list made the request too long, it failed,
      // and the list showed nothing. Rows on a card or bank are what the
      // Account filter is for.
      const { data: cashAccts } = await supabase
        .from("business_accounts")
        .select("id")
        .eq("user_id", userId)
        .in("type", ["bank", "credit_card"]);
      const cashIds = (cashAccts ?? []).map((a) => String(a.id));
      const { data: catRows } = await fetchAllRows<{ transaction_id: string }>(
        (from, to) => {
          let lq = supabase
            .from("business_transaction_lines")
            .select("transaction_id, business_transactions!inner(user_id, date)")
            .eq("business_transactions.user_id", userId)
            .gte("business_transactions.date", effFrom)
            .lte("business_transactions.date", effTo)
            .ilike("account_path", `%${catTerm}%`);
          if (cashIds.length) lq = lq.not("account_id", "in", `(${cashIds.join(",")})`);
          return lq.order("id", { ascending: true }).range(from, to);
        },
      );
      for (const r of catRows) catTxIds.add(r.transaction_id);
    }
    // Still too many to send in one request (a very broad word like
    // "expense")? Then match on name, memo and amount only, rather than
    // send a request that fails and shows an empty list.
    const CAT_ID_LIMIT = 250;
    if (catTxIds.size > CAT_ID_LIMIT) {
      console.warn(`[business transactions] search "${catTerm}" matched ${catTxIds.size} categories; skipping the category match`);
    }
    const idClause =
      catTxIds.size > 0 && catTxIds.size <= CAT_ID_LIMIT ? `id.in.(${[...catTxIds].join(",")})` : "";
    const nameMemoClauses = patterns.map((ws) => `name.imatch.${ws},memo.imatch.${ws}`).join(",");

    const parts: string[] = amountOnly ? [] : [nameMemoClauses];
    if (split && amount != null) {
      // Name AND amount. The category hits join the *text* side of the AND —
      // they were found by matching account_path against the name half, so
      // they must still satisfy the amount to qualify.
      const namePatterns = wordStartPatterns(sanitizeSearchTerm(text));
      const nameSide = [
        namePatterns.map((ws) => `name.imatch.${ws},memo.imatch.${ws}`).join(","),
        ...(idClause ? [idClause] : []),
      ].join(",");
      parts.push(...amountClauses(amount, `or(${nameSide})`));
    } else {
      if (idClause) parts.push(idClause);
      if (amount != null) parts.push(...amountClauses(amount));
    }
    searchOrClause = parts.filter(Boolean).join(",");
  }
  return searchOrClause;
}
