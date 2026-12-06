// Account display-name resolution.
//
// Plaid owns each account's raw `name` (e.g. "Preferred Credit Line") and every
// Plaid sync re-writes it, so the raw name is the durable internal key: it is
// what `transactions.account` stores and what reconcile / balance lookups join
// on. `custom_name` is the sync-proof user override (e.g. "KeyBank LOC").
//
// Most UI already renders `custom_name ?? name`, but a few surfaces show the raw
// `transactions.account` string (or build account filter dropdowns from it),
// which leaks the Plaid name. Those surfaces should keep using the raw string as
// the stored / compared value and only swap in the friendly label at render time
// via the helpers below.

export type AccountNameSource = { name?: string | null; custom_name?: string | null };

// Build a raw-name -> friendly-display-name map. Only entries whose custom_name
// differs from the raw name are included, so `displayAccountName` can fall back
// to the raw string for everything else.
export function buildAccountNameMap(
  accounts: AccountNameSource[] | null | undefined,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of accounts ?? []) {
    const raw = a.name?.trim();
    const custom = a.custom_name?.trim();
    if (raw && custom && custom !== raw) map.set(raw, custom);
  }
  return map;
}

// Resolve a raw account string to its friendly display name, falling back to the
// raw string when there is no override.
export function displayAccountName(
  raw: string | null | undefined,
  map: Map<string, string>,
): string {
  const key = raw?.trim();
  if (!key) return raw ?? "";
  return map.get(key) ?? raw ?? "";
}

// Append the "••••1234" suffix to an account name — unless the name already
// ends in that same last-4. Some custom_names were saved with the mask baked in
// ("US Bank Business Central ••••9380"), and blindly appending produced
// "US Bank Business Central ••••9380 ••••9380". Any trailing format counts:
// "••••9380", "- 9380", "(9380)", or a bare "9380".
export function maskedAccountLabel(
  base: string | null | undefined,
  mask: string | null | undefined,
): string {
  const name = (base ?? "").trim();
  const last4 = (mask ?? "").trim();
  if (!last4) return name;
  const trailing = name.match(/(\d{3,4})\D*$/)?.[1];
  if (trailing && trailing === last4) return name;
  return name ? `${name} ••••${last4}` : `••••${last4}`;
}

// Bank/issuer names are long enough ("Bank of America Checking ••••5788",
// "Business Platinum Card® ••••3001") that narrow table columns clipped them
// mid-word. Shorten the wordy parts so the whole label fits instead.
const ACCOUNT_ABBREVIATIONS: [RegExp, string][] = [
  [/\bbank of america\b/gi, "BofA"],
  [/\bamerican express\b/gi, "Amex"],
  [/\bbusiness platinum card\b/gi, "Biz Platinum"],
  [/\bbusiness\b/gi, "Biz"],
  [/\bplatinum card\b/gi, "Platinum"],
  [/\bcredit card\b/gi, "Card"],
  [/\bchecking account\b/gi, "Checking"],
  [/\bsavings account\b/gi, "Savings"],
  [/\bline of credit\b/gi, "LOC"],
];

export function shortAccountLabel(label: string | null | undefined): string {
  let out = (label ?? "").replace(/[®™]/g, "").trim();
  for (const [pattern, replacement] of ACCOUNT_ABBREVIATIONS) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

// Split a label into its name and its trailing mask ("••••4192"). The mask is
// the part that actually identifies the account, so callers pin it and let only
// the name truncate.
export function splitAccountMask(label: string): { name: string; mask: string } {
  const m = label.match(/^(.*?)\s*([•*x·]{2,}\s*\d{3,4})$/i);
  if (!m) return { name: label, mask: "" };
  return { name: m[1].trim(), mask: m[2].replace(/\s+/g, "") };
}
