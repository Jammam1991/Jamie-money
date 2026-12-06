import type { SupabaseClient } from "@supabase/supabase-js";
import {
  matchesRule,
  buildRuleUpdates,
  type TransactionRule,
  type TxForRule,
} from "./transaction-rules";
import { applyTagRules } from "./apply-tag-rules";
import { isBoxingRxTagCategory } from "./categories";
import { fetchAllRows } from "./supabase/fetch-all";

const PAGE = 1000;

type TxRow = TxForRule & {
  cleared: boolean | null;
  reconciliation_id: string | null;
  category: string | null;
  category_source: string | null;
  is_split: boolean | null;
  is_split_parent: boolean | null;
};

const SENT_PREFIX = "personal-to-biz:";

// Applies all of a user's enabled rules to a set of transactions.
// - If `sourceHashes` is provided, only transactions with those source_hash
//   values are considered (used after a Plaid sync to categorize the just-pulled rows).
// - If `sourceHashes` is omitted, ALL of the user's transactions are considered
//   (used by the "Apply to all transactions" button on /settings/rules).
// First matching rule wins per transaction; batched UPDATE per rule.
// Tag rules (set_tag_ids) then add their tags to EVERY match — see
// lib/apply-tag-rules.ts for why they don't share the first-match pass.
// Rules never undo a person's work. Left alone completely: reconciled rows,
// split charges and their pieces (re-labelling a piece breaks the split, and
// "Include" would bring the hidden original back into the totals), and rows
// sent to Business (their "Boxing RX:" label points at the business copy). A
// row whose category a person picked keeps that category — and the exclusion
// that goes with it — but can still be renamed.
// Returns the number of transactions updated (categorized/renamed or tagged).
export async function applyEnabledRules(
  supabase: SupabaseClient,
  userId: string,
  sourceHashes?: string[],
): Promise<number> {
  // If a hash list was passed but it's empty, there's nothing to do.
  if (sourceHashes && sourceHashes.length === 0) return 0;

  const { data: rules } = await supabase
    .from("transaction_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("enabled", true)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  if (!rules?.length) return 0;

  const BASE_COLS =
    "id, payee, amount, account, exclusion, reviewed, cleared, category, category_source, is_split, is_split_parent";
  // reconciliation_id only exists once the one-time personal-reconcile
  // migration has run (see /personal/reconcile), so fall back without it.
  let cols = `${BASE_COLS}, reconciliation_id`;

  const fetchPage = (offset: number, hashChunk: string[] | null) => {
    let q = supabase
      .from("transactions")
      .select(cols)
      .eq("user_id", userId);
    if (hashChunk) q = q.in("source_hash", hashChunk);
    return q.order("id", { ascending: true }).range(offset, offset + PAGE - 1);
  };

  // sourceHashes comes straight from a Plaid sync batch and is routinely in the
  // thousands. Inlined whole it builds a request URL far past what undici
  // accepts, and the read below now throws — which would abort the sync.
  const HASH_CHUNK = 200;
  const hashChunks: (string[] | null)[] = sourceHashes
    ? Array.from({ length: Math.ceil(sourceHashes.length / HASH_CHUNK) }, (_, i) =>
        sourceHashes.slice(i * HASH_CHUNK, (i + 1) * HASH_CHUNK))
    : [null];

  const txs: TxRow[] = [];
  for (const hashChunk of hashChunks) {
    for (let offset = 0; ; offset += PAGE) {
      let { data, error } = await fetchPage(offset, hashChunk);
      if (error && cols !== BASE_COLS && error.message.includes("reconciliation_id")) {
        cols = BASE_COLS;
        ({ data, error } = await fetchPage(offset, hashChunk));
      }
      // A failed read must not look like "no transactions matched" — that would
      // silently apply rules to only part of the ledger.
      if (error) throw new Error(`applyEnabledRules: transaction fetch failed — ${error.message}`);
      const rows = (data ?? []) as unknown as TxRow[];
      txs.push(...rows);
      if (rows.length < PAGE) break;
    }
  }
  if (!txs.length) return 0;

  // Reconciling is the owner's job — never rewrite a row that's already been
  // checked off against, or locked into, a statement. Split charges and their
  // pieces belong to the split, and Boxing RX rows to the business copy.
  let eligible = txs.filter(
    (tx) =>
      !tx.cleared &&
      !tx.reconciliation_id &&
      !tx.is_split &&
      !tx.is_split_parent &&
      !isBoxingRxTagCategory(tx.category ?? ""),
  );

  // A row sent to Business whose label was changed afterwards still has its
  // business copy. Only worth the lookup when some rule matches something.
  const anyMatch = eligible.some((tx) =>
    (rules as TransactionRule[]).some((rule) => matchesRule(tx, rule)),
  );
  if (anyMatch) {
    const { data: sent, error: sentErr } = await fetchAllRows<{ source_hash: string | null }>(
      (from, to) =>
        supabase
          .from("business_transactions")
          .select("source_hash")
          .eq("user_id", userId)
          .like("source_hash", `${SENT_PREFIX}%`)
          .order("id", { ascending: true })
          .range(from, to),
    );
    // Not knowing which rows went to Business must not mean "none did".
    if (sentErr) throw new Error(`applyEnabledRules: could not read rows sent to Business — ${sentErr.message}`);
    const sentIds = new Set(
      (sent ?? []).map((r) => (r.source_hash ?? "").slice(SENT_PREFIX.length)),
    );
    eligible = eligible.filter((tx) => !sentIds.has(tx.id));
  }

  const applied = new Set<string>();
  let failed = 0;
  let firstError: string | null = null;

  for (const rule of rules as TransactionRule[]) {
    const matches = eligible.filter((tx) => !applied.has(tx.id) && matchesRule(tx, rule));
    if (!matches.length) continue;

    const updateData = buildRuleUpdates(rule);
    if (!updateData) continue;

    // When the rule sets the category, stamp its provenance as 'rule' so the
    // row's dot shows the computer (a rule), not a person, set it.
    const payload: Record<string, unknown> = { ...updateData };
    if ("category" in updateData) {
      payload.category_source = updateData.category ? "rule" : null;
    }

    // set_reviewed should only apply to new transactions during Plaid sync,
    // not when retroactively applying rules via "Apply to all transactions".
    // When sourceHashes is omitted, we're applying to existing transactions
    // so skip reviewed status changes.
    if (!sourceHashes && "reviewed" in payload) {
      delete payload.reviewed;
    }

    // A category a person picked stays, and so does its exclusion (they go
    // together: "Transfer" + hidden). The rule may still rename the row.
    const keepCategory: Record<string, unknown> = { ...payload };
    delete keepCategory.category;
    delete keepCategory.category_source;
    delete keepCategory.exclusion;

    const groups: Array<[Record<string, unknown>, string[]]> = [
      [payload, matches.filter((tx) => tx.category_source !== "human").map((tx) => tx.id)],
      [keepCategory, matches.filter((tx) => tx.category_source === "human").map((tx) => tx.id)],
    ];

    for (const [fields, ids] of groups) {
      if (!ids.length || Object.keys(fields).length === 0) continue;
      // Chunked so a rule matching thousands of rows doesn't blow the URL length.
      // 500 uuids is already ~18KB of query string — past what undici accepts —
      // so the updates silently failed and the reported count was wrong.
      const CHUNK = 200;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const slice = ids.slice(i, i + CHUNK);
        const { error } = await supabase
          .from("transactions")
          .update(fields)
          .in("id", slice);

        if (error) {
          failed += slice.length;
          firstError ??= error.message;
        } else {
          slice.forEach((id) => applied.add(id));
        }
      }
    }
  }

  // Tags are labels, not money, so they reach cleared rows too (`txs`, not
  // `eligible`).
  const tagged = await applyTagRules(supabase, userId, rules as TransactionRule[], txs);
  for (const id of tagged) applied.add(id);

  if (failed > 0) {
    const msg = `applyEnabledRules: ${failed} transaction${failed === 1 ? "" : "s"} could not be saved (${applied.size} updated) — ${firstError}`;
    // The button says so; a bank sync just notes it and carries on.
    if (!sourceHashes) throw new Error(msg);
    console.error(msg);
  }

  return applied.size;
}
