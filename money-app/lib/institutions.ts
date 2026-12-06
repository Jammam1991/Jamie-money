// Canonical bank / lender recognition.
//
// Shared by the statement analyzer (to label an uploaded statement) and the AI
// categorizer (to enforce the wrong-lender guard so a KeyBank statement never
// gets a "Kinecta …" category, and vice-versa).

export const INSTITUTION_RULES: [RegExp, string][] = [
  [/american\s+express|\bamex\b/i, "American Express"],
  [/\bchase\b|jpmorgan\s+chase/i, "Chase"],
  [/capital\s+one/i, "Capital One"],
  [/bank\s+of\s+america|\bbofa\b/i, "Bank of America"],
  [/wells\s+fargo/i, "Wells Fargo"],
  [/\bdiscover\b/i, "Discover"],
  [/\bciti(?:bank|\s+card)?\b/i, "Citi"],
  [/u\.?s\.?\s+bank/i, "U.S. Bank"],
  [/\bpnc\b/i, "PNC"],
  [/\btd\s+bank\b/i, "TD Bank"],
  [/\busaa\b/i, "USAA"],
  [/\bnavy\s+federal/i, "Navy Federal"],
  [/\bbarclays?\b/i, "Barclays"],
  [/\bfidelity\b/i, "Fidelity"],
  [/\bschwab\b|charles\s+schwab/i, "Schwab"],
  [/\bally\b/i, "Ally"],
  [/synchrony/i, "Synchrony"],
  [/\bapple\s+card\b/i, "Apple Card"],
  [/marcus\s+by\s+goldman/i, "Marcus"],
  [/\bsofi\b/i, "SoFi"],
  [/\bvenmo\b/i, "Venmo"],
  [/\bpaypal\b/i, "PayPal"],
  [/\bkinecta\b/i, "Kinecta"],
  [/\bkeybank\b|key\s+bank/i, "KeyBank"],
  [/\bpace\s*finance\b/i, "PaceFinance"],
];

// Display names only — used to populate the manual institution override and to
// detect a wrong-lender reference inside a category name.
export const INSTITUTION_NAMES: string[] = INSTITUTION_RULES.map(([, name]) => name);

// Recognize the institution from a filename alone (before reading file content).
// CSVs often have names like "BofA_Checking.csv" or "stmt-Chase.csv".
export function extractInstitutionFromFileName(fileName: string): string | null {
  const name = fileName.replace(/[_\-\.]/g, " ");
  for (const [re, inst] of INSTITUTION_RULES) {
    if (re.test(name)) return inst;
  }
  return null;
}

// Recognize the institution from statement text.
//
// Picks the name with the MOST mentions, not just the first match in list order:
// a real statement repeats its issuer many times in the header/footer, so a
// single stray reference to another lender in one transaction line can no longer
// hijack the label (e.g. a KeyBank statement that mentions "Kinecta" once on a
// transfer line). Ties break by INSTITUTION_RULES order.
//
// minCount: require at least this many hits before accepting a match. CSVs
// rarely repeat the institution name, so a single payee mention (e.g.
// "CAPITAL ONE PAYMENT" in a BofA CSV) should not win. Pass minCount=2 for
// CSV inputs so one stray payee can't hijack the label.
export function extractInstitution(text: string, minCount = 1): string | null {
  let best: string | null = null;
  let bestCount = 0;
  for (const [re, name] of INSTITUTION_RULES) {
    const flags = re.flags.includes("g") ? re.flags : re.flags + "g";
    const count = (text.match(new RegExp(re.source, flags)) ?? []).length;
    if (count > bestCount) {
      bestCount = count;
      best = name;
    }
  }
  return bestCount >= minCount ? best : null;
}

// The bank whose name appears EARLIEST in the text, or null. A statement's
// issuer prints in the letterhead (line 1), above any transaction line — so the
// first bank name found is the issuer, even on a short statement where a single
// "American Express" transfer line would otherwise tie with the lone "Kinecta"
// header mention.
function firstInstitutionMention(text: string): string | null {
  let best: string | null = null;
  let bestPos = Infinity;
  for (const [re, name] of INSTITUTION_RULES) {
    const m = text.match(new RegExp(re.source, re.flags.replace("g", "")));
    if (m && m.index !== undefined && m.index < bestPos) {
      bestPos = m.index;
      best = name;
    }
  }
  return best;
}

// Recognize the institution, biased to the statement header where the issuer's
// name always prints. Payee mentions of OTHER lenders (e.g. an "American
// Express" or "Bank of America" transfer line in a Kinecta savings statement)
// come AFTER the letterhead, so taking the first bank name in the header stops a
// stray transfer from relabeling the statement and spawning a phantom account
// folder — even on a tiny statement whose whole transaction list fits inside the
// header window. Falls back to a whole-text count scan when the header has no
// match (some PDFs render the issuer as a logo image rather than text).
export function extractInstitutionFromHeader(text: string, headerLines = 30): string | null {
  const header = text.split(/\r?\n/).slice(0, headerLines).join("\n");
  return firstInstitutionMention(header) ?? extractInstitution(text, 1);
}

// Does this category name reference a lender OTHER than `institution`?
// Returns that wrong lender's display name, or null. Matched on word-ish
// boundaries so "Citi" won't match inside an unrelated word.
function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function namePattern(name: string): RegExp {
  return new RegExp(`(?:^|[^A-Za-z])${escapeRe(name)}(?:[^A-Za-z]|$)`, "i");
}

// Enforce the wrong-lender guard deterministically, regardless of what the model
// returned. If the suggested category names a different lender than the
// statement's institution, re-route it to one of the user's REAL categories for
// the correct lender:
//   1. an existing category for this lender with the SAME leaf (Principal/Interest/…);
//   2. else the most general existing category for this lender;
//   3. else the generic parent above the wrong-lender segment;
//   4. else "Other".
// Lender matching is case-insensitive, so a "KeyBank" statement maps onto a
// "Keybank" category and vice-versa.
export function fixWrongLenderCategory(
  category: string,
  institution: string | undefined,
  validCategories: string[]
): string {
  if (!institution || !category) return category;
  const wrong = INSTITUTION_NAMES.find(
    (l) => l !== institution && namePattern(l).test(category)
  );
  if (!wrong) return category;

  const instPat = namePattern(institution);
  const segs = category.split(":");
  const leaf = segs[segs.length - 1].trim().toLowerCase();

  // 1. Same leaf type under the correct lender (e.g. Kinecta…:Principal → Keybank:Principal).
  const sameLeaf = validCategories.find((c) => {
    const cs = c.split(":");
    return instPat.test(c) && cs[cs.length - 1].trim().toLowerCase() === leaf;
  });
  if (sameLeaf) return sameLeaf;

  // 2. Any category for the correct lender — prefer the most general (shortest).
  const anyForLender = validCategories
    .filter((c) => instPat.test(c))
    .sort((a, b) => a.length - b.length)[0];
  if (anyForLender) return anyForLender;

  // 3. Drop to the generic parent above the wrong-lender segment.
  const idx = segs.findIndex((s) => namePattern(wrong).test(s));
  if (idx > 0) {
    const parent = segs.slice(0, idx).join(":");
    if (validCategories.includes(parent)) return parent;
  }

  // 4. Nothing safe to assign.
  return "Other";
}
