import type { SupabaseClient } from "@supabase/supabase-js";
import { matchesRule, type TransactionRule, type TxForRule } from "./transaction-rules";

// "Always tag" rules (Personal). A rule's set_tag_ids are added to every
// transaction it matches.
//
// This runs separately from the category/rename pass in applyEnabledRules
// because that pass is first-match-wins: a tag rule there would either be
// skipped (a category rule for the same payee matched first) or block the
// category rule. Tags are additive labels, so every matching rule adds its
// tags and nothing is ever removed.
//
// Cleared and reconciled rows are included on purpose: a tag is a label, not
// money — it never changes an amount, category or what cleared the bank.
//
// Never throws. The caller's transactions are already saved and categorized;
// a tagging failure is logged, not allowed to abort a Plaid sync.
//
// Returns the ids of transactions that got at least one new tag.
export async function applyTagRules(
  supabase: SupabaseClient,
  userId: string,
  rules: TransactionRule[],
  txs: TxForRule[],
): Promise<Set<string>> {
  const touched = new Set<string>();
  const tagRules = rules.filter((r) => r.enabled && (r.set_tag_ids?.length ?? 0) > 0);
  if (!tagRules.length || !txs.length) return touched;

  // A rule can outlive a deleted tag; linking a stale id would fail the whole
  // insert batch, so only link the user's own Personal tags.
  const { data: tagRows, error: tagErr } = await supabase
    .from("tags")
    .select("id")
    .eq("user_id", userId)
    .eq("side", "personal");
  if (tagErr) {
    console.error("[apply-tag-rules] tag lookup failed", tagErr.message);
    return touched;
  }
  const validTagIds = new Set((tagRows ?? []).map((r) => r.id as string));

  const pairs = new Map<string, { transaction_id: string; tag_id: string }>();
  for (const rule of tagRules) {
    const tagIds = (rule.set_tag_ids ?? []).filter((id) => validTagIds.has(id));
    if (!tagIds.length) continue;
    for (const tx of txs) {
      if (!matchesRule(tx, rule)) continue;
      for (const tagId of tagIds) {
        pairs.set(`${tx.id}:${tagId}`, { transaction_id: tx.id, tag_id: tagId });
      }
    }
  }
  if (!pairs.size) return touched;

  // Rows go in the request body, not the URL, so a bigger chunk is fine here.
  // ignoreDuplicates leaves links that already exist alone, and the returned
  // rows are only the ones actually inserted.
  const rows = [...pairs.values()];
  const CHUNK = 500;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("transaction_tags")
      .upsert(rows.slice(i, i + CHUNK), { onConflict: "transaction_id,tag_id", ignoreDuplicates: true })
      .select("transaction_id");
    if (error) {
      console.error("[apply-tag-rules] tag insert failed", error.message);
      continue;
    }
    for (const r of data ?? []) touched.add(r.transaction_id as string);
  }
  return touched;
}
