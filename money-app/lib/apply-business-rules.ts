import type { SupabaseClient } from "@supabase/supabase-js";
import { findBusinessDuplicate } from "@/lib/dedup";
import { buildCashAccountMap } from "@/lib/business-cash-account";
import { cleanPayeeDisplay } from "@/lib/cashflow";

export type BusinessRule = {
  id: string;
  user_id: string;
  name: string;
  enabled: boolean;
  priority: number;
  // conditions
  payee_match: "contains" | "starts_with" | "exact" | null;
  payee_value: string | null;
  amount_min: number | null;
  amount_max: number | null;
  direction: "spending" | "income" | null;
  source_plaid_account_ids: string[] | null;
  source_account_label: string | null;
  // actions
  set_account_id: string | null;
  set_account_path: string | null;
  set_payee: string | null;
  set_exclude: boolean | null;
  split_account_id: string | null;
  split_account_path: string | null;
  split_percent: number | null;
  // Tags the transaction to a person. Independent of the account: the same person
  // can be a W-2 employee in one era and a 1099 contractor in another, so
  // 1099-reportability is decided by the journal line's account, not by this tag.
  set_contractor_id: string | null;
  set_contractor_name: string | null;
  created_at: string;
  updated_at: string;
};

type AcctRef = { id: string; path: string; classification: string };

// A rule splits when it names a second account AND a percentage strictly
// between 0 and 100. `split_percent` is the share going to split_account_id;
// set_account_id keeps the remainder.
export function ruleHasSplit(rule: BusinessRule): boolean {
  const pct = rule.split_percent == null ? null : Number(rule.split_percent);
  return Boolean(
    rule.split_account_id && pct != null && pct > 0 && pct < 100,
  );
}

// Split `amount` into { primary, split } to the cent. The split side is rounded
// and the primary side absorbs the residual, so the two always sum back to
// `amount` exactly — no unbalanced entry from a rounding drift.
export function splitRuleAmount(
  amount: number,
  splitPercent: number | null,
): { primary: number; split: number } {
  const pct = splitPercent == null ? null : Number(splitPercent);
  if (pct == null || !(pct > 0) || pct >= 100) return { primary: amount, split: 0 };
  const split = Math.round(amount * pct) / 100;
  return { primary: Math.round((amount - split) * 100) / 100, split };
}

// Build the non-cash (category) side of a rule's journal entry: one line, or
// two when the rule splits. Zero-value lines are dropped so a rounding edge on
// a tiny amount doesn't leave a $0.00 line behind.
function buildCategoryAmounts(
  rule: BusinessRule,
  amount: number,
  catAcct: AcctRef,
  splitAcct: AcctRef | null,
): Array<{ acct: AcctRef; amount: number; memo: string | null }> {
  if (!splitAcct || !ruleHasSplit(rule)) {
    return [{ acct: catAcct, amount, memo: null }];
  }
  const pct = Number(rule.split_percent);
  const { primary, split } = splitRuleAmount(amount, pct);
  return [
    { acct: catAcct, amount: primary, memo: `${(100 - pct).toFixed(1)}% share` },
    { acct: splitAcct, amount: split, memo: `${pct.toFixed(1)}% share` },
  ].filter((l) => l.amount !== 0);
}

type FeedItem = {
  id: string;
  name: string;
  merchant_name: string | null;
  amount: number;
  plaid_account_id: string | null;
  date: string;
};

// Strip standalone 6-digit numeric segments (YYMMDD date codes common in ACH descriptions,
// e.g. "1292 NEXO INSURANCE SERV 231215 USEASCEND.COM CA") so a rule created in one month
// still matches the same payee in a future month where only the date code differs.
function stripAchDateCodes(s: string): string {
  return s.replace(/\b\d{6}\b/g, " ").replace(/\s{2,}/g, " ").trim();
}

// Flexible payee comparison that handles two common sources of cross-month mismatch:
//   1. Variable 6-digit date codes embedded in ACH descriptions
//   2. "..." in the stored pattern (Plaid-truncated descriptions) treated as a wildcard —
//      each non-empty segment around "..." must appear somewhere in the payee
function matchPayee(
  payee: string,
  pattern: string,
  mode: "exact" | "contains" | "starts_with",
): boolean {
  if (mode === "exact") return payee === pattern;

  // "..." wildcard: split on "...", require every non-empty segment to be a substring
  if (pattern.includes("...")) {
    const parts = pattern.split("...").map((p) => p.trim()).filter(Boolean);
    return parts.every((p) => payee.includes(p));
  }

  if (mode === "starts_with") {
    return (
      payee.startsWith(pattern) ||
      stripAchDateCodes(payee).startsWith(stripAchDateCodes(pattern))
    );
  }

  // contains — try exact substring first, then date-stripped fallback
  return (
    payee.includes(pattern) ||
    stripAchDateCodes(payee).includes(stripAchDateCodes(pattern))
  );
}

function matchesBusinessRule(item: FeedItem, rule: BusinessRule): boolean {
  if (!rule.enabled) return false;

  // Source-account condition: the row must have come from one of the named
  // Plaid accounts. Guards rules that are only correct for one specific card —
  // e.g. "interest on 0860 is the owner's personal debt cost" must never fire
  // on the 9380 card, where the same descriptor is a real business expense.
  if (rule.source_plaid_account_ids?.length) {
    if (
      !item.plaid_account_id ||
      !rule.source_plaid_account_ids.includes(item.plaid_account_id)
    )
      return false;
  }

  if (rule.payee_match && rule.payee_value) {
    const rawPayee = (item.merchant_name ?? item.name).toLowerCase();
    // Also test against the cleaned form so a rule with payee_value="Haik" matches
    // "Zelle Payment To Haik for 'May 1-15'" under starts_with/exact, not just contains.
    const cleanedPayee = cleanPayeeDisplay(item.merchant_name ?? item.name).toLowerCase();
    const val = rule.payee_value.toLowerCase();
    if (
      !matchPayee(rawPayee, val, rule.payee_match) &&
      !matchPayee(cleanedPayee, val, rule.payee_match)
    )
      return false;
  }

  const abs = Math.abs(Number(item.amount));
  if (rule.amount_min != null && abs < rule.amount_min) return false;
  if (rule.amount_max != null && abs > rule.amount_max) return false;

  const signed = Number(item.amount);
  if (rule.direction === "spending" && signed >= 0) return false;
  if (rule.direction === "income" && signed <= 0) return false;

  return true;
}

// Applies all of a user's enabled business rules to pending bank feed items.
// - If `plaidTransactionIds` is provided, only those items are considered
//   (used after a Plaid sync to categorize the just-pulled rows).
// - If omitted, ALL pending items are considered
//   (used by the "Apply to all" button on the rules page).
// First matching rule wins per item; returns number of items processed.
export async function applyBusinessRules(
  supabase: SupabaseClient,
  userId: string,
  plaidTransactionIds?: string[],
): Promise<number> {
  if (plaidTransactionIds && plaidTransactionIds.length === 0) return 0;

  const { data: rules } = await supabase
    .from("business_transaction_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("enabled", true)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  if (!rules?.length) return 0;

  let feedQuery = supabase
    .from("business_bank_feed")
    .select("id, name, merchant_name, amount, plaid_account_id, date")
    .eq("user_id", userId)
    .eq("status", "pending");

  if (plaidTransactionIds) {
    feedQuery = feedQuery.in("plaid_transaction_id", plaidTransactionIds);
  }

  const { data: items } = await feedQuery;
  if (!items?.length) return 0;

  // Build cash account lookup: plaid_account_id → business_accounts row
  const uniquePlaidAcctIds = [
    ...new Set(
      (items as FeedItem[])
        .map((i) => i.plaid_account_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  const cashAccountMap = await buildCashAccountMap(supabase, userId, uniquePlaidAcctIds);

  const applied = new Set<string>();
  let updated = 0;

  for (const rule of rules as BusinessRule[]) {
    const matching = (items as FeedItem[]).filter(
      (item) => !applied.has(item.id) && matchesBusinessRule(item, rule),
    );
    if (!matching.length) continue;

    // Exclude-type rules are deprecated: rules must never hide a feed item from
    // the All view. A rule that only sets exclude is now a no-op. To keep an item
    // out of reports, exclude the resulting transaction (it still shows in All).
    if (rule.set_exclude && !rule.set_account_id) continue;

    if (rule.set_account_id) {
      // Fetch the category account once for this rule
      const { data: catAcct } = await supabase
        .from("business_accounts")
        .select("id, path, classification")
        .eq("id", rule.set_account_id)
        .eq("user_id", userId)
        .single();
      if (!catAcct) continue;

      // …and the second leg, for rules that split by percentage.
      let splitAcct: AcctRef | null = null;
      if (ruleHasSplit(rule)) {
        const { data: sa } = await supabase
          .from("business_accounts")
          .select("id, path, classification")
          .eq("id", rule.split_account_id as string)
          .eq("user_id", userId)
          .single();
        // A split rule whose second account is gone would post 100% to the
        // primary account and silently understate the split — skip instead.
        if (!sa) continue;
        splitAcct = sa as AcctRef;
      }

      for (const item of matching) {
        const cashAcct = item.plaid_account_id
          ? cashAccountMap.get(item.plaid_account_id)
          : null;
        if (!cashAcct) continue; // can't balance the entry without a cash account

        const amount = Math.abs(Number(item.amount));
        const isMoneyOut = Number(item.amount) < 0;

        // If a journal entry already exists for this date + amount (typically
        // a QBO-imported row), link to it instead of creating a duplicate.
        // Mirrors the manual categorize path in app/business/bank-feed/actions.ts.
        const dupe = await findBusinessDuplicate(supabase, userId, item.date, amount, {
          direction: isMoneyOut ? "out" : "in",
          plaidAccountId: item.plaid_account_id,
        });
        if (dupe) {
          const { error: linkErr } = await supabase
            .from("business_bank_feed")
            .update({
              status: "categorized",
              business_transaction_id: dupe.id,
              updated_at: new Date().toISOString(),
            })
            .eq("id", item.id);
          if (!linkErr) {
            applied.add(item.id);
            updated++;
          }
          continue;
        }

        const { data: tx, error: txErr } = await supabase
          .from("business_transactions")
          .insert({
            user_id: userId,
            date: item.date,
            type: isMoneyOut ? "Expense" : "Deposit",
            name: rule.set_payee?.trim() || item.merchant_name || item.name,
            memo: null,
            amount,
            source_hash: `bankfeed:${item.id}`,
            is_manual: false,
            imported_at: new Date().toISOString(),
            contractor_id: rule.set_contractor_id ?? null,
          })
          .select("id")
          .single();
        if (txErr || !tx) continue;

        // Category side: one line normally, two when the rule splits.
        const catAmounts = buildCategoryAmounts(rule, amount, catAcct, splitAcct);
        const cashLine = {
          transaction_id: tx.id,
          user_id: userId,
          account_id: cashAcct.id,
          account_path: cashAcct.path,
          classification: cashAcct.classification,
          debit: isMoneyOut ? 0 : amount,
          credit: isMoneyOut ? amount : 0,
          memo: null,
          line_order: 0,
        };
        const catLines = catAmounts.map((c, i) => ({
          transaction_id: tx.id,
          user_id: userId,
          account_id: c.acct.id,
          account_path: c.acct.path,
          classification: c.acct.classification,
          debit: isMoneyOut ? c.amount : 0,
          credit: isMoneyOut ? 0 : c.amount,
          memo: c.memo,
          line_order: i + 1,
        }));
        // Money out debits the categories and credits the card; money in is the
        // mirror. Cash keeps line_order 0 either way.
        const lines = [cashLine, ...catLines];

        const { error: linesErr } = await supabase
          .from("business_transaction_lines")
          .insert(lines);

        if (linesErr) {
          await supabase.from("business_transactions").delete().eq("id", tx.id);
          continue;
        }

        const { error: feedErr } = await supabase
          .from("business_bank_feed")
          .update({
            status: "categorized",
            business_transaction_id: tx.id,
            updated_at: new Date().toISOString(),
          })
          .eq("id", item.id);

        if (!feedErr) {
          applied.add(item.id);
          updated++;
        }
      }
    }
  }

  return updated;
}

// Re-applies enabled rules to feed items that have ALREADY been categorized,
// updating the category line on the linked journal entry in place. Use this
// after editing or adding a rule so historical transactions catch up with the
// new categorization (e.g. when a bank's payout descriptor changes and the
// old categorizations were wrong).
//
// Only touches `set_account_id` rule actions — `set_exclude` rules are skipped
// for back-fill because flipping a categorized item back to "excluded" would
// orphan its journal entry.
//
// Idempotent: skips items whose category line already points at the rule's
// target account (and, for split rules, already carries the right two legs at
// the right amounts).
//
// NEVER touches an entry that has a reconciled or cleared line — reconciling is
// the owner's job and a back-fill must not move numbers under a closed month.
// Those count as skippedComplex.
//
// `dryRun=true` returns the count of items that WOULD be re-categorized
// without writing anything.
//
// Returns { updated, skippedAlreadyCorrect, skippedComplex }.
export async function backfillBusinessRules(
  supabase: SupabaseClient,
  userId: string,
  opts: { dryRun?: boolean } = {},
): Promise<{ updated: number; skippedAlreadyCorrect: number; skippedComplex: number }> {
  const dryRun = !!opts.dryRun;

  const { data: rules } = await supabase
    .from("business_transaction_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("enabled", true)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true });

  // Only rules that move an item to a specific account can back-fill — exclude
  // / rename-only rules wouldn't change the journal lines anyway.
  const applicable = (rules ?? []).filter(
    (r: BusinessRule) => r.set_account_id && !r.set_exclude,
  );
  if (applicable.length === 0) {
    return { updated: 0, skippedAlreadyCorrect: 0, skippedComplex: 0 };
  }

  // Pull every categorized feed item that has a journal entry linked. Paged:
  // a single read stopped at 1,000 rows, so older rows quietly kept the old
  // category and the "would update N" count came out too low.
  const items: Record<string, unknown>[] = [];
  for (let off = 0; ; off += 1000) {
    const { data: page, error: pageErr } = await supabase
      .from("business_bank_feed")
      .select("id, name, merchant_name, amount, plaid_account_id, date, business_transaction_id")
      .eq("user_id", userId)
      .eq("status", "categorized")
      .not("business_transaction_id", "is", null)
      .order("id", { ascending: true })
      .range(off, off + 999);
    if (pageErr) throw new Error(`Couldn't read the bank feed: ${pageErr.message}`);
    items.push(...(page ?? []));
    if (!page || page.length < 1000) break;
  }

  if (!items.length) {
    return { updated: 0, skippedAlreadyCorrect: 0, skippedComplex: 0 };
  }

  type CategorizedItem = FeedItem & { business_transaction_id: string };
  const categorizedItems = items as unknown as CategorizedItem[];

  // Resolve each rule's target account(s) once — the primary, plus the second
  // leg for split rules.
  const targetAcctIds = [
    ...new Set(
      applicable.flatMap((r: BusinessRule) =>
        [r.set_account_id, ruleHasSplit(r) ? r.split_account_id : null].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    ),
  ];
  const { data: targetAccts } = await supabase
    .from("business_accounts")
    .select("id, path, classification")
    .eq("user_id", userId)
    .in("id", targetAcctIds);
  const targetByRuleId = new Map<string, AcctRef>();
  const splitByRuleId = new Map<string, AcctRef>();
  const targetByAcctId = new Map((targetAccts ?? []).map((a) => [a.id, a as AcctRef]));
  for (const r of applicable) {
    const t = targetByAcctId.get(r.set_account_id as string);
    if (t) targetByRuleId.set(r.id, t);
    if (ruleHasSplit(r)) {
      const s = targetByAcctId.get(r.split_account_id as string);
      if (s) splitByRuleId.set(r.id, s);
    }
  }

  // Bulk-fetch all linked journal entries' lines up-front so we don't issue
  // one query per matched item.
  const txIds = [...new Set(categorizedItems.map((i) => i.business_transaction_id))];
  // Chunked and paged: a .in() with more than ~200 uuids overflows the request
  // URL and rejects, and any single response is capped at 1000 rows — a short
  // read here makes an entry look line-less and can rewrite it unbalanced.
  const ID_CHUNK = 200;
  const LINE_PAGE = 1000;
  const allLines: Record<string, unknown>[] = [];
  for (let i = 0; i < txIds.length; i += ID_CHUNK) {
    const chunk = txIds.slice(i, i + ID_CHUNK);
    for (let from = 0; ; from += LINE_PAGE) {
      const { data: page } = await supabase
        .from("business_transaction_lines")
        .select(
          "id, transaction_id, account_id, account_path, classification, debit, credit, line_order, cleared, reconciliation_id",
        )
        .in("transaction_id", chunk)
        .eq("user_id", userId)
        .order("id")
        .range(from, from + LINE_PAGE - 1);
      if (!page || page.length === 0) break;
      allLines.push(...(page as Record<string, unknown>[]));
      if (page.length < LINE_PAGE) break;
    }
  }

  type Line = {
    id: string;
    transaction_id: string;
    account_id: string | null;
    account_path: string;
    classification: string;
    debit: number;
    credit: number;
    line_order: number;
    cleared: boolean | null;
    reconciliation_id: string | null;
  };

  // Group lines by transaction.
  const linesByTx = new Map<string, Line[]>();
  for (const l of (allLines ?? []) as Line[]) {
    const arr = linesByTx.get(l.transaction_id) ?? [];
    arr.push(l);
    linesByTx.set(l.transaction_id, arr);
  }

  let updated = 0;
  let skippedAlreadyCorrect = 0;
  let skippedComplex = 0;
  const applied = new Set<string>();

  // Cash is asset/liability; category lines are income/expense/cogs/equity.
  const CASH_CLASSIFICATIONS = new Set(["asset", "liability"]);
  const cents = (n: number) => Math.round(n * 100);

  for (const rule of applicable as BusinessRule[]) {
    const target = targetByRuleId.get(rule.id);
    if (!target) continue;
    const splitTarget = splitByRuleId.get(rule.id) ?? null;
    // A split rule whose second leg no longer resolves would silently rewrite
    // to 100% primary. Skip the rule rather than post a wrong split.
    if (ruleHasSplit(rule) && !splitTarget) continue;

    for (const item of categorizedItems) {
      if (applied.has(item.id)) continue;
      if (!matchesBusinessRule(item, rule)) continue;
      applied.add(item.id);

      const lines = linesByTx.get(item.business_transaction_id);
      if (!lines?.length) {
        skippedComplex++;
        continue;
      }

      // Reconciling is the owner's job — never move numbers inside a month
      // that's already been tied out to a statement.
      if (lines.some((l) => l.cleared || l.reconciliation_id)) {
        skippedComplex++;
        continue;
      }

      const cashLines = lines.filter((l) => CASH_CLASSIFICATIONS.has(l.classification));
      const categoryLines = lines.filter((l) => !CASH_CLASSIFICATIONS.has(l.classification));
      if (cashLines.length !== 1 || categoryLines.length === 0) {
        skippedComplex++;
        continue;
      }

      // Only rewrite entries shaped like something the rule engine itself would
      // have produced: a single category line, or exactly this rule's own two
      // split legs. Anything else is a hand-built split (a Stripe payout, a
      // loan principal/interest entry) and must be left alone.
      const rewritable =
        categoryLines.length === 1 ||
        (splitTarget != null &&
          categoryLines.length === 2 &&
          categoryLines.every(
            (l) => l.account_id === target.id || l.account_id === splitTarget.id,
          ));
      if (!rewritable) {
        skippedComplex++;
        continue;
      }

      const cashLine = cashLines[0];
      const isMoneyOut = cents(cashLine.credit) > 0;
      const total = isMoneyOut ? cashLine.credit : cashLine.debit;
      const desired = buildCategoryAmounts(rule, total, target, splitTarget);

      // Already correct = same accounts, same amounts, to the cent.
      const same =
        desired.length === categoryLines.length &&
        desired.every((d) =>
          categoryLines.some(
            (l) =>
              l.account_id === d.acct.id &&
              cents(isMoneyOut ? l.debit : l.credit) === cents(d.amount),
          ),
        );
      if (same) {
        skippedAlreadyCorrect++;
        continue;
      }

      if (dryRun) {
        updated++;
        continue;
      }

      // Replace the whole category side. Delete-then-insert (rather than
      // updating in place) is what lets a 1-line entry become a 2-line split
      // and back again.
      const { error: delErr } = await supabase
        .from("business_transaction_lines")
        .delete()
        .in("id", categoryLines.map((l) => l.id))
        .eq("user_id", userId);
      if (delErr) continue;

      const { error: insErr } = await supabase.from("business_transaction_lines").insert(
        desired.map((d, i) => ({
          transaction_id: item.business_transaction_id,
          user_id: userId,
          account_id: d.acct.id,
          account_path: d.acct.path,
          classification: d.acct.classification,
          debit: isMoneyOut ? d.amount : 0,
          credit: isMoneyOut ? 0 : d.amount,
          memo: d.memo,
          line_order: cashLine.line_order === 0 ? i + 1 : i,
        })),
      );
      if (insErr) {
        // Put the original lines back so a failed insert can't leave a
        // one-sided entry behind.
        await supabase.from("business_transaction_lines").insert(
          categoryLines.map((l) => ({
            id: l.id,
            transaction_id: l.transaction_id,
            user_id: userId,
            account_id: l.account_id,
            account_path: l.account_path,
            classification: l.classification,
            debit: l.debit,
            credit: l.credit,
            line_order: l.line_order,
          })),
        );
        continue;
      }

      // Optional: also rename the transaction if the rule sets a payee.
      if (rule.set_payee?.trim()) {
        await supabase
          .from("business_transactions")
          .update({ name: rule.set_payee.trim() })
          .eq("id", item.business_transaction_id)
          .eq("user_id", userId);
      }

      // Optional: tag the transaction to a person. Independent of set_payee —
      // a rule may tag the person without renaming, or vice versa.
      if (rule.set_contractor_id) {
        await supabase
          .from("business_transactions")
          .update({ contractor_id: rule.set_contractor_id })
          .eq("id", item.business_transaction_id)
          .eq("user_id", userId);
      }

      // Anything the back-fill touched goes back to Un-Reviewed so it surfaces
      // for a second look.
      await supabase
        .from("business_transactions")
        .update({ reviewed: false, reviewed_at: null })
        .eq("id", item.business_transaction_id)
        .eq("user_id", userId);

      updated++;
    }
  }

  return { updated, skippedAlreadyCorrect, skippedComplex };
}

export function summarizeBusinessConditions(rule: BusinessRule): string {
  const parts: string[] = [];
  if (rule.direction === "spending") parts.push("Spending");
  if (rule.direction === "income") parts.push("Income");
  if (rule.payee_match && rule.payee_value) {
    const verb =
      rule.payee_match === "contains"
        ? "contains"
        : rule.payee_match === "starts_with"
        ? "starts with"
        : "is exactly";
    parts.push(`Payee ${verb} "${rule.payee_value}"`);
  }
  if (rule.amount_min != null && rule.amount_max != null) {
    parts.push(`Amount $${rule.amount_min}–$${rule.amount_max}`);
  } else if (rule.amount_min != null) {
    parts.push(`Amount ≥ $${rule.amount_min}`);
  } else if (rule.amount_max != null) {
    parts.push(`Amount ≤ $${rule.amount_max}`);
  }
  if (rule.source_plaid_account_ids?.length) {
    parts.push(
      `From ${rule.source_account_label || `${rule.source_plaid_account_ids.length} selected account(s)`}`,
    );
  }
  return parts.join(" · ") || "Matches all transactions";
}

export function summarizeBusinessActions(rule: BusinessRule): string {
  const parts: string[] = [];
  const primaryLabel = rule.set_account_path || (rule.set_account_id ? "(deleted)" : null);

  if (primaryLabel && ruleHasSplit(rule)) {
    const pct = Number(rule.split_percent);
    const splitLabel = rule.split_account_path || "(deleted)";
    parts.push(
      `Split ${(100 - pct).toFixed(1)}% → ${primaryLabel} · ${pct.toFixed(1)}% → ${splitLabel}`,
    );
  } else if (primaryLabel) {
    parts.push(`Account → ${primaryLabel}`);
  }

  if (rule.set_payee) parts.push(`Rename → "${rule.set_payee}"`);
  if (rule.set_contractor_id) {
    parts.push(`Tag → ${rule.set_contractor_name || "(deleted person)"}`);
  }
  if (rule.set_exclude) parts.push("Mark excluded");
  return parts.join(" · ") || "No actions";
}
