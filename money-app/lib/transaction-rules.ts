export type PayeeMatchType = "contains" | "starts_with" | "exact";
export type Direction = "spending" | "income";

export type TransactionRule = {
  id: string;
  user_id: string;
  name: string;
  enabled: boolean;
  priority: number;
  // conditions
  payee_match: PayeeMatchType | null;
  payee_value: string | null;
  amount_min: number | null;
  amount_max: number | null;
  account_value: string | null;
  direction: Direction | null;
  // actions
  set_category: string | null;
  set_payee: string | null;
  set_exclusion: boolean | null;
  set_reviewed: boolean | null;
  // Tags to add to every matching transaction. Additive — every matching rule
  // adds its tags, not just the first match (see lib/apply-tag-rules.ts).
  // Optional: the column only exists once
  // supabase/add_set_tag_ids_to_transaction_rules.sql has run.
  set_tag_ids?: string[] | null;
  created_at: string;
  updated_at: string;
};

export type TxForRule = {
  id: string;
  payee: string | null;
  amount: number;
  account: string;
  exclusion: boolean;
  reviewed: boolean | null;
};

export type RuleUpdates = {
  category?: string | null;
  payee?: string;
  exclusion?: boolean;
  reviewed?: boolean;
};

export function matchesRule(tx: TxForRule, rule: TransactionRule): boolean {
  if (!rule.enabled) return false;

  if (rule.payee_match && rule.payee_value) {
    const payee = (tx.payee ?? "").toLowerCase();
    const val = rule.payee_value.toLowerCase();
    if (rule.payee_match === "exact" && payee !== val) return false;
    if (rule.payee_match === "contains" && !payee.includes(val)) return false;
    if (rule.payee_match === "starts_with" && !payee.startsWith(val)) return false;
  }

  const signed = Number(tx.amount);
  const abs = Math.abs(signed);
  if (rule.amount_min != null && abs < rule.amount_min) return false;
  if (rule.amount_max != null && abs > rule.amount_max) return false;

  if (rule.direction === "spending" && signed >= 0) return false;
  if (rule.direction === "income" && signed <= 0) return false;

  if (rule.account_value) {
    if ((tx.account ?? "").toLowerCase() !== rule.account_value.toLowerCase()) return false;
  }

  return true;
}

export function buildRuleUpdates(rule: TransactionRule): RuleUpdates | null {
  const u: RuleUpdates = {};
  if (rule.set_category != null) u.category = rule.set_category || null;
  if (rule.set_payee != null) u.payee = rule.set_payee;
  if (rule.set_exclusion != null) u.exclusion = rule.set_exclusion;
  if (rule.set_reviewed != null) u.reviewed = rule.set_reviewed;
  return Object.keys(u).length > 0 ? u : null;
}

export function summarizeConditions(rule: TransactionRule): string {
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
  if (rule.account_value) parts.push(`Account: ${rule.account_value}`);
  return parts.join(" · ") || "Matches all transactions";
}

export function summarizeActions(
  rule: TransactionRule,
  tagNames?: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [];
  if (rule.set_category != null)
    parts.push(`Category → ${rule.set_category || "Uncategorized"}`);
  if (rule.set_payee != null) parts.push(`Rename → "${rule.set_payee}"`);
  if (rule.set_exclusion != null)
    parts.push(rule.set_exclusion ? "Mark excluded" : "Unmark excluded");
  if (rule.set_reviewed != null)
    parts.push(rule.set_reviewed ? "Mark reviewed" : "Mark unreviewed");
  if (rule.set_tag_ids?.length) {
    const names = rule.set_tag_ids.map((id) => tagNames?.get(id) ?? "a deleted tag");
    parts.push(`Add tag${names.length > 1 ? "s" : ""} → ${names.join(", ")}`);
  }
  return parts.join(" · ") || "No actions";
}
