// Classify a free-text account name into an institution + account-type group.
// Used by /accounts and /settings/accounts to mimic the Quicken-Simplifi grouping
// without requiring a separate accounts table — the transactions table is the
// source of truth and we infer everything from the account string.

export type AccountType =
  | "cash"
  | "checking"
  | "savings"
  | "credit_card"
  | "line_of_credit"
  | "brokerage"
  | "retirement"
  | "vehicle"
  | "other_asset";

export type AccountClassification = {
  institution: string;
  institutionDomain?: string;
  type: AccountType;
  group: "Banking" | "Investments" | "Assets";
  subgroup:
    | "Cash & Checking"
    | "Credit"
    | "Savings"
    | "Brokerage"
    | "Retirement"
    | "Vehicle"
    | "Other Assets";
  mask?: string; // last 4 digits, if present in the name
};

// Known institutions (order matters — first match wins).
const INSTITUTIONS: {
  name: string;
  domain: string;
  match: RegExp;
}[] = [
  { name: "American Express", domain: "americanexpress.com", match: /(amex|american\s*express|business\s*platinum|companion\s*platinum|^platinum\b|gold card|delta sky)/i },
  { name: "Bank of America", domain: "bankofamerica.com", match: /(bank of america|\bboa\b|joint\s*-\s*\d|lennon court|^personal\s*-\s*5788)/i },
  { name: "Barclays Bank Delaware", domain: "cards.barclaycardus.com", match: /(barclay)/i },
  { name: "Capital One", domain: "capitalone.com", match: /(capital one|quicksilver|venture|savor)/i },
  { name: "KeyBank", domain: "key.com", match: /(keybank|key bank|hassle free)/i },
  { name: "PenFed Credit Union", domain: "penfed.org", match: /(penfed)/i },
  { name: "Citi", domain: "citi.com", match: /(citi|double cash)/i },
  { name: "Kinecta Federal Credit Union", domain: "kinecta.org", match: /(kinecta)/i },
  { name: "Comerica", domain: "comerica.com", match: /(comerica)/i },
  { name: "Macy's", domain: "macys.com", match: /(macy)/i },
  { name: "Chase", domain: "chase.com", match: /(chase|sapphire|freedom)/i },
  { name: "Wells Fargo", domain: "wellsfargo.com", match: /(wells\s*fargo|wf\s)/i },
  { name: "Discover", domain: "discover.com", match: /(discover)/i },
  { name: "Fidelity", domain: "fidelity.com", match: /(fidelity)/i },
  { name: "Vanguard", domain: "vanguard.com", match: /(vanguard)/i },
  { name: "Schwab", domain: "schwab.com", match: /(schwab)/i },
];

// Account-type detection.
function detectType(name: string): AccountType {
  const n = name.toLowerCase();
  if (/\bcash\b/.test(n) && !/cash card/.test(n)) return "cash";
  if (/savings|saver/.test(n)) return "savings";
  if (/line of credit|loc\b|credit line/.test(n)) return "line_of_credit";
  if (/credit|card|mastercard|visa|platinum|quicksilver|sapphire|freedom|venture|amex|delta sky/.test(n)) return "credit_card";
  if (/checking|hassle free|free checking|joint\s*-\s*\d|^personal\s*-\s*\d|lennon court/.test(n)) return "checking";
  if (/401k|ira\b|retirement|roth/.test(n)) return "retirement";
  if (/espp|brokerage|individual\s*-\s*tod|\btod\b|stocks?/.test(n)) return "brokerage";
  if (/tesla|car|vehicle|truck/.test(n)) return "vehicle";
  if (/rolex|watch|jewel|gold|asset|other/.test(n)) return "other_asset";
  // Heuristic: "comerica incorporated" → retirement (employer retirement)
  if (/incorporated\b/.test(n)) return "retirement";
  return "checking";
}

function detectMask(name: string): string | undefined {
  const m = name.match(/(\d{4})\s*$/);
  if (m) return m[1];
  const m2 = name.match(/-\s*(\d{4})\b/);
  return m2?.[1];
}

const TYPE_TO_GROUP: Record<
  AccountType,
  { group: "Banking" | "Investments" | "Assets"; subgroup: AccountClassification["subgroup"] }
> = {
  cash: { group: "Banking", subgroup: "Cash & Checking" },
  checking: { group: "Banking", subgroup: "Cash & Checking" },
  savings: { group: "Banking", subgroup: "Savings" },
  credit_card: { group: "Banking", subgroup: "Credit" },
  line_of_credit: { group: "Banking", subgroup: "Credit" },
  brokerage: { group: "Investments", subgroup: "Brokerage" },
  retirement: { group: "Investments", subgroup: "Retirement" },
  vehicle: { group: "Assets", subgroup: "Vehicle" },
  other_asset: { group: "Assets", subgroup: "Other Assets" },
};

export function classifyAccount(name: string): AccountClassification {
  const inst = INSTITUTIONS.find((i) => i.match.test(name));
  const type = detectType(name);
  const { group, subgroup } = TYPE_TO_GROUP[type];
  return {
    institution: inst?.name ?? "Other",
    institutionDomain: inst?.domain,
    type,
    group,
    subgroup,
    mask: detectMask(name),
  };
}

// Normalize an account display name to a comparison key so that visually
// near-identical names collapse to the same bucket. Strips ® ™ © and any
// other non-alphanumeric character, lowercases the rest, and also folds in
// the last-4 mask if present. Example collisions:
//   "Barclays View Mastercard" ⇄ "Barclays View® Mastercard®"
//   "Amex Platinum - 2003"     ⇄ "Amex Platinum •••• 2003"
//   "Barclays - Cards Barclays View® Mastercard®" ⇄ "Barclays View Mastercard"

// Plaid sometimes returns "Institution - AccountType AccountName". Strip that prefix
// before comparing so it matches the clean Simplifi-style name.
function stripPlaidPrefix(name: string): string {
  return name.replace(/^[^-]+ - \w+ /, "");
}

export function normalizeAccountKey(name: string | null | undefined): string {
  const raw = stripPlaidPrefix((name ?? "").toString()).toLowerCase();
  return raw.replace(/[^a-z0-9]/g, "");
}

// Build the display label for a plaid_account row. Prefers the user's
// custom_name, then "Institution Name" — but skips the institution prefix
// when the account name already starts with it. Plaid's "Cedar Medical"
// institution paired with an account also named "Cedar Medical" used to
// render as "Cedar Medical Cedar Medical" everywhere this was inlined.
export function buildAccountLabel(account: {
  name?: string | null;
  custom_name?: string | null;
  plaid_items?: { institution_name?: string | null } | null;
}): string {
  if (account.custom_name) return account.custom_name;
  const inst = (account.plaid_items?.institution_name ?? "").trim();
  const name = (account.name ?? "").trim();
  if (!inst) return name;
  if (!name) return inst;
  if (name.toLowerCase().startsWith(inst.toLowerCase())) return name;
  return `${inst} ${name}`;
}

// Dedupe a list of free-text account names by normalized key. For each
// bucket the canonical name is the one WITHOUT a Plaid prefix (cleaner for
// display). If both or neither have a prefix, prefer the shorter name.
export function dedupeAccountNames(names: readonly string[]): string[] {
  const byKey = new Map<string, string>();
  for (const n of names) {
    if (!n) continue;
    const k = normalizeAccountKey(n);
    if (!k) continue;
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, n);
    } else {
      const nHasPrefix = stripPlaidPrefix(n) !== n;
      const existingHasPrefix = stripPlaidPrefix(existing) !== existing;
      if (nHasPrefix && !existingHasPrefix) continue; // keep cleaner existing
      if (!nHasPrefix && existingHasPrefix) { byKey.set(k, n); continue; } // prefer cleaner n
      if (n.length < existing.length) byKey.set(k, n); // both same type — keep shorter
    }
  }
  return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

// ── Account-name drift ──────────────────────────────────────────────────────
// An account's display label is copied by VALUE into other tables the moment
// it's used: `transactions.category` stores "Transfer:<label>" and
// `transactions.account` stores the raw Plaid name. Neither is a foreign key,
// so renaming an account (or re-linking its Plaid item, which mints a fresh row
// with a differently-punctuated name) leaves the old spelling frozen on every
// row written before the change. "Personal - 5788" → "Personal 5788" split one
// account into two pickable categories and hid the newer rows from the
// statement reconciler, which matches `transactions.account` exactly.
//
// normalizeAccountKey() already collapses the punctuation differences that
// cause this, so the helpers below let callers treat every spelling of one
// account as a single thing.

// Strip the "Transfer:" prefix from a category string, if present. Returns the
// bare label plus whether the prefix was there, so callers can rebuild the
// string in the same form they received it.
export function splitTransferCategory(category: string): {
  isTransfer: boolean;
  label: string;
} {
  const m = category.match(/^Transfer:\s*(.+)$/i);
  return m ? { isTransfer: true, label: m[1] } : { isTransfer: false, label: category };
}

// Supabase returns an embedded to-one relation as an ARRAY when it's selected
// through a join, so `plaid_items` arrives in both shapes depending on the
// query. Flatten it before buildAccountLabel, which expects the object form.
type AccountRowWithItem = {
  name?: string | null;
  custom_name?: string | null;
  plaid_items?:
    | { institution_name?: string | null }
    | { institution_name?: string | null }[]
    | null;
};

export function normalizeAccountRow(a: AccountRowWithItem): {
  name?: string | null;
  custom_name?: string | null;
  plaid_items?: { institution_name?: string | null } | null;
} {
  const items = a.plaid_items;
  return { ...a, plaid_items: Array.isArray(items) ? (items[0] ?? null) : items };
}

// Map every account-name spelling to the account's CURRENT display label.
// Keyed by normalizeAccountKey, so "Personal - 5788" and "Personal 5788" both
// resolve to whichever one the account is called today.
export function buildAccountLabelIndex(
  accounts: readonly AccountRowWithItem[],
): Map<string, string> {
  const byKey = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const a of accounts) {
    const label = buildAccountLabel(normalizeAccountRow(a));
    if (!label) continue;
    // Index the live label under every spelling this row can produce, so a
    // category written before a custom_name was set still resolves.
    for (const variant of [label, a.custom_name, a.name]) {
      const k = normalizeAccountKey(variant);
      if (!k) continue;
      const existing = byKey.get(k);
      // Two DIFFERENT accounts answering to the same normalized name (two bare
      // "Savings" rows at different banks, say) make the key meaningless — we
      // can't tell which one an old category meant. Drop it rather than fold
      // one account's history onto the other; leaving a stale name alone is
      // recoverable, silently re-pointing transfers is not.
      if (existing !== undefined && existing !== label) {
        ambiguous.add(k);
        continue;
      }
      byKey.set(k, label);
    }
  }
  for (const k of ambiguous) byKey.delete(k);
  return byKey;
}

// True when `category` files a row as a transfer to the row's OWN account —
// "Transfer:BOA Personal 5788" (or the bare "BOA Personal 5788") on a BOA 5788
// row. Money can't move from an account to itself, so the pickers hide it and
// the save actions refuse it. Four BOA 5788 rows got it in Nov 2026: the label
// is one of the most-used categories (every card payment carries it), so it
// was offered on BOA's own rows too. `ownNames` is every spelling of the row's
// account: its display label and the raw `transactions.account` name.
export function isTransferToOwnAccount(
  category: string | null | undefined,
  ownNames: readonly (string | null | undefined)[],
): boolean {
  if (!category) return false;
  const target = normalizeAccountKey(splitTransferCategory(category).label);
  if (!target) return false;
  return ownNames.some((n) => !!n && normalizeAccountKey(n) === target);
}

// Rewrite "Transfer:<stale name>" to "Transfer:<current name>". Non-transfer
// categories and transfers naming an account we don't recognize pass through
// untouched — an unknown label is more likely a real category than a rename.
export function canonicalizeTransferCategory(
  category: string,
  labelIndex: ReadonlyMap<string, string>,
): string {
  const { isTransfer, label } = splitTransferCategory(category);
  if (!isTransfer) return category;
  const current = labelIndex.get(normalizeAccountKey(label));
  return current ? `Transfer:${current}` : category;
}
// coarse KIND (so we can hide cards/loans when a payee explicitly names a
// checking/savings account) and the last-4 MASK (so we can rank the account a
// payee like "transfer to CHK 6138" is actually pointing at).
export type TransferTargetKind = "checking" | "savings" | "cash" | "credit" | "loan" | "other";

export type TransferTarget = {
  label: string;
  kind: TransferTargetKind;
  mask: string | null;
};

// Classify a plaid_accounts row into a transfer target. Prefers REAL Plaid
// type/subtype; falls back to the name-based classifier only when Plaid gives
// us no type. Plaid models a line of credit as type="loan", so LOCs correctly
// come back as "loan" and get filtered out of checking/savings transfers.
export function toTransferTarget(a: {
  name?: string | null;
  custom_name?: string | null;
  type?: string | null;
  subtype?: string | null;
  mask?: string | null;
  plaid_items?: { institution_name?: string | null } | null;
}): TransferTarget {
  const label = buildAccountLabel(a);
  const type = (a.type ?? "").toLowerCase();
  const subtype = (a.subtype ?? "").toLowerCase();
  let kind: TransferTargetKind;
  if (type === "depository") {
    kind = subtype === "savings" ? "savings" : subtype === "cash" ? "cash" : "checking";
  } else if (type === "credit") {
    kind = "credit";
  } else if (type === "loan") {
    kind = "loan";
  } else if (!type) {
    const t = detectType(label);
    kind =
      t === "credit_card" || t === "line_of_credit"
        ? "credit"
        : t === "savings"
          ? "savings"
          : t === "cash"
            ? "cash"
            : t === "checking"
              ? "checking"
              : "other";
  } else {
    kind = "other";
  }
  return { label, kind, mask: a.mask ?? null };
}

// A transfer target is a bank account (checking/savings/cash) — the only kind a
// "transfer to CHK/SAV …" payee can legitimately point at.
export function isDepositoryKind(kind: TransferTargetKind): boolean {
  return kind === "checking" || kind === "savings" || kind === "cash";
}

export const TYPE_LABEL: Record<AccountType, string> = {
  cash: "Cash",
  checking: "Checking",
  savings: "Savings",
  credit_card: "Credit Card",
  line_of_credit: "Line of Credit",
  brokerage: "Brokerage",
  retirement: "Retirement",
  vehicle: "Vehicle",
  other_asset: "Other Asset",
};
