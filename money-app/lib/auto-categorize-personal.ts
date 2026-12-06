import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveMerchants } from "./merchant-ai-category";

// Fills in a category for freshly-imported personal transactions that nothing
// else could categorize.
//
// Runs last in the import chain, after Plaid's own tag and after the user's
// rules, so it only ever sees what everything else left blank. What it will
// and won't touch:
//
//   * only rows with NO category — an existing one is never overwritten,
//     whoever or whatever set it
//   * never a cleared or reconciled row, matching applyEnabledRules: a month
//     that's been checked off against a statement is the owner's, not ours
//   * never a split parent, whose category is the sum of its children
//   * every row it does touch is left Un-Reviewed and stamped
//     category_source 'ai', so it shows up in the review queue with a dot
//     saying the computer picked it
//
// The keyword list runs first because it's free and exact; the model is only
// asked about what's left.

const PAGE = 1000;

type Row = {
  id: string;
  payee: string | null;
  category: string | null;
  cleared: boolean | null;
  reconciliation_id: string | null;
  is_split_parent: boolean | null;
};

const BASE_COLS = "id, payee, category, cleared, is_split_parent";

/**
 * @param sourceHashes the just-inserted rows to consider. Required — this is
 *   an import-time pass, and running it over the whole ledger would rewrite
 *   history the user has deliberately left blank.
 * @returns how many transactions got a category.
 */
export async function autoCategorizeNewTransactions(
  supabase: SupabaseClient,
  userId: string,
  sourceHashes: string[],
): Promise<number> {
  if (!sourceHashes.length) return 0;

  let cols = `${BASE_COLS}, reconciliation_id`;

  // Same chunking as applyEnabledRules: a Plaid batch routinely carries
  // thousands of hashes, and inlining them all builds a request URL past what
  // undici accepts — which rejects rather than returning an error.
  const HASH_CHUNK = 200;
  const rows: Row[] = [];
  for (let i = 0; i < sourceHashes.length; i += HASH_CHUNK) {
    const chunk = sourceHashes.slice(i, i + HASH_CHUNK);
    for (let offset = 0; ; offset += PAGE) {
      const fetchPage = () =>
        supabase
          .from("transactions")
          .select(cols)
          .eq("user_id", userId)
          .in("source_hash", chunk)
          .order("id", { ascending: true })
          .range(offset, offset + PAGE - 1);

      let { data, error } = await fetchPage();
      // reconciliation_id only exists once the one-time personal-reconcile
      // migration has run, so fall back without it.
      if (error && cols !== BASE_COLS && error.message.includes("reconciliation_id")) {
        cols = BASE_COLS;
        ({ data, error } = await fetchPage());
      }
      if (error) return 0;
      const page = (data ?? []) as unknown as Row[];
      rows.push(...page);
      if (page.length < PAGE) break;
    }
  }

  const eligible = rows.filter(
    (r) =>
      !!r.payee &&
      (!r.category || r.category === "NA") &&
      !r.cleared &&
      !r.reconciliation_id &&
      !r.is_split_parent,
  );
  if (!eligible.length) return 0;

  // Note what is NOT consulted here: lib/payee-category-keywords.ts. That list
  // is built to offer up to three chips for a person to choose between, so its
  // entries are deliberately loose — and loose is fine when a human picks and
  // fatal when the app writes. "GYM" claims GYMSHARK (clothing), "TICKET"
  // claims TICKETMASTER (entertainment, not a parking citation), "FUEL" claims
  // FUEL COFFEE BAR, and "MOBIL" claims T-MOBILE before the "T-MOBILE" entry
  // further down ever gets a look. It stays a suggestion engine; the decision
  // is made by the merchant lookup, which reads the whole descriptor and is
  // told to return nothing rather than guess.
  const byPayee = new Map<string, string>();
  const resolved = await resolveMerchants(
    supabase,
    userId,
    [...new Set(eligible.map((r) => r.payee!))],
  );
  for (const [payee, info] of resolved) {
    if (info.personalCategory) byPayee.set(payee, info.personalCategory);
  }
  if (byPayee.size === 0) return 0;

  // One UPDATE per category rather than per row.
  const idsByCategory = new Map<string, string[]>();
  for (const r of eligible) {
    const category = byPayee.get(r.payee!);
    if (!category) continue;
    if (!idsByCategory.has(category)) idsByCategory.set(category, []);
    idsByCategory.get(category)!.push(r.id);
  }

  let updated = 0;
  const CHUNK = 200;
  for (const [category, ids] of idsByCategory) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const slice = ids.slice(i, i + CHUNK);
      const { error } = await supabase
        .from("transactions")
        .update({
          category,
          category_source: "ai",
          // Left in the review queue on purpose. The app guessed; the user
          // confirms. Marking these reviewed would hide a wrong guess forever.
          reviewed: false,
        })
        .eq("user_id", userId)
        .in("id", slice);
      if (!error) updated += slice.length;
    }
  }

  return updated;
}
