// Shared free-text search helpers for the transaction/feed list pages.
//
// We match the typed term at the START of a word (Postgres \m, via PostgREST's
// case-insensitive regex operator `imatch`) so "pace" hits "PACEFINANCE" but not
// "workSPACE". Name-like descriptor fields use wordStartPattern(); broad/coded
// fields (category) keep a plain substring ilike.

// Strip characters that would break PostgREST's or() grammar before the term is
// embedded in an or(...) clause. Returns "" when nothing usable remains.
export function sanitizeSearchTerm(raw: string): string {
  return raw.trim().replace(/[(),*]/g, " ").trim();
}

// Build a word-start regex pattern for an `imatch` filter. Escapes regex
// metacharacters so the term matches literally. Pass a sanitized term.
//
// Whitespace in the term is matched as `\s+` (any run of spaces), because bank
// feeds store payees with irregular internal spacing — e.g. the raw value is
// "LAZ PARKING M17880-SLOS ANGELES         CA" with a block of spaces. A term
// carrying single spaces would never line up with that literally, so a
// multi-word search (or a "filter similar" click) silently returned nothing.
// A purely numeric term is anchored at BOTH ends (\M as well as \m). Bank
// memos are full of confirmation and check numbers, so a word-START match on
// "100" also hits "1007823" — searching for a $100 transaction dragged in rows
// worth $3,110 and $4,110.73 whose notes happened to carry a long digit run.
// A run of digits is either the whole token you meant or not a match at all.
// Words keep the start-only rule, which is what makes "pace" reach
// "PACEFINANCE" without reaching "workSPACE".
const PURELY_NUMERIC = /^\d+(\.\d+)?$/;

export function wordStartPattern(term: string): string {
  const escaped = term.replace(/[.^$+?{}[\]|\\]/g, "\\$&");
  const body = escaped.replace(/\s+/g, "\\s+");
  return PURELY_NUMERIC.test(term) ? `\\m${body}\\M` : `\\m${body}`;
}

// Bank/card descriptors often abbreviate the merchant name (e.g. Facebook ad
// charges post as "FACEBK ..."). wordStartPattern() only matches literal
// prefixes, so searching the everyday name would never line up with the
// abbreviated descriptor actually stored. Each group lists interchangeable
// spellings for one merchant; searching any member matches rows stored under
// any other member. Product names count too: Claude is billed by Anthropic and
// the books keep only "Anthropic", so a search for "claude" found nothing.
const MERCHANT_ALIAS_GROUPS: string[][] = [
  ["facebook", "facebk"],
  ["claude", "anthropic"],
];

// Word-start regex patterns to OR together for a search term: the term
// itself, plus any known abbreviation aliases (MERCHANT_ALIAS_GROUPS above)
// so "facebook" also matches a descriptor stored as "FACEBK".
export function wordStartPatterns(term: string): string[] {
  const group = MERCHANT_ALIAS_GROUPS.find((g) => g.includes(term.toLowerCase()));
  return (group ?? [term]).map(wordStartPattern);
}

// The business_bank_feed search as one PostgREST or() clause: name + merchant
// at the start of a word, Plaid category as a substring, and — when the term
// looks like a number — the amount at either sign. Shared by the Bank Feed page
// and the Business transactions page (which lists feed lines that match the
// search but haven't been added to the books yet). Null when nothing usable.
export function bankFeedSearchOr(q: string): string | null {
  const term = sanitizeSearchTerm(q);
  if (!term) return null;
  const ors = wordStartPatterns(term).flatMap((ws) => [
    `name.imatch.${ws}`,
    `merchant_name.imatch.${ws}`,
  ]);
  ors.push(`plaid_category.ilike.*${term}*`);
  const numeric = term.replace(/[$,\s]/g, "");
  const num = Number(numeric);
  if (numeric !== "" && !Number.isNaN(num)) {
    ors.push(`amount.eq.${num}`, `amount.eq.${-num}`);
  }
  return ors.join(",");
}

// ── Typeahead matching ───────────────────────────────────────────────────────
//
// Suggestion matching is token-based, not contiguous-substring. Typing
// "jamie pri" has to reach the category `Private Loans:Jamie`, where the words
// appear in the opposite order to the way they were typed — an `includes()` of
// the whole string can never match that, and the dropdown came up empty for
// exactly the searches a person is most likely to type from memory.
//
// At most 4 tokens are honoured; past that the term is specific enough already
// and each extra token is another ANDed filter on the query.
const MAX_TOKENS = 4;

export function searchTokens(raw: string): string[] {
  return sanitizeSearchTerm(raw).toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_TOKENS);
}

// Characters that count as the start of a new word, so "pri" is a word-start
// hit in "Private Loans:Jamie" and in "Loans:Private", but not in "Surprise".
const WORD_BREAK = /[\s:,\-–—/&_.|]/;

// Higher is better; null means at least one token is missing, i.e. no match.
// Word-start hits dominate, then tokens appearing in the order they were typed,
// so "rent" leads with `Housing:Rent` rather than `Assets:Current`.
export function scoreTokenMatch(haystack: string, tokens: string[]): number | null {
  if (tokens.length === 0) return null;
  const hay = haystack.toLowerCase();
  let score = 0;
  let cursor = 0;
  let inOrder = true;
  for (const t of tokens) {
    const at = hay.indexOf(t);
    if (at < 0) return null;
    if (at === 0 || WORD_BREAK.test(hay[at - 1])) score += 2;
    const ordered = hay.indexOf(t, cursor);
    if (ordered < 0) inOrder = false;
    else cursor = ordered + t.length;
  }
  return inOrder ? score + 1 : score;
}

// ── Name + amount in one box ─────────────────────────────────────────────────
//
// "Hector 126" means the ~$126 Hector row, not a payee literally called
// "Hector 126". Before this split, the whole string went in as one term: the
// word-start pattern looked for "Hector\s+126" (nothing), and the amount test
// required the *entire* query to be numeric, so the 126 was ignored outright.
// Every mixed search returned nothing.
//
// Only a number at one END of a multi-word query is read as an amount. Pulling
// one out of the middle would rejoin the remaining words into a phrase that
// matches nothing ("Zelle 126 Hector" → "Zelle Hector"), which is worse than
// leaving it alone.
export type AmountMatch = {
  /** Absolute dollar amount. */
  value: number;
  /**
   * Exact cents, rather than "that many dollars, any cents". True when an `=`
   * was typed, or when cents were spelled out — writing "126.35" already says
   * which cents you mean.
   */
  exact: boolean;
};

export type ParsedSearch = {
  /** The name/category part. Equals the whole query when no amount was split off. */
  text: string;
  /** The amount to filter on, or null. */
  amount: AmountMatch | null;
  /** The amount exactly as typed (`=` included), for round-tripping into the box. */
  amountToken: string | null;
  /**
   * True only when text and amount came from *different* tokens, and so must be
   * ANDed ("Hector 126").
   */
  split: boolean;
  /**
   * The query is nothing but an amount ("100", "=100", "126.35").
   *
   * Such a query filters on the amount ALONE — no payee, notes or category
   * text matching. Those readings were the source of a recurring surprise:
   * searching 100 kept returning $3,100 and $4,110 rows because something in
   * their memo or check number contained "100". Anchoring the pattern to whole
   * words helped but could not fix it, since a memo reading literally "check
   * 100" is a genuine whole-word hit on a row worth $3,100.
   *
   * In a ledger, a number typed on its own means money. Searching a number as
   * text is the rarer intent, and the account filter already covers the case
   * that motivated it (finding an account by its last four).
   */
  amountOnly: boolean;
};

function amountOf(token: string): AmountMatch | null {
  let body = token;
  let forcedExact = false;
  if (body.startsWith("=")) {
    forcedExact = true;
    body = body.slice(1);
  }
  const cleaned = body.replace(/[$,]/g, "");
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const value = Math.abs(parseFloat(cleaned));
  if (!Number.isFinite(value)) return null;
  return { value, exact: forcedExact || cleaned.includes(".") };
}

export function parseSearchQuery(raw: string): ParsedSearch {
  const trimmed = raw.trim();
  const none = {
    text: trimmed,
    amount: null,
    amountToken: null,
    split: false,
    amountOnly: false,
  };
  if (!trimmed) return none;

  // "Hector = 126" and "Hector =126" mean the same thing, so a lone `=` is
  // folded onto the token that follows it before anything else looks at them.
  const tokens: string[] = [];
  for (const t of trimmed.split(/\s+/)) {
    if (tokens.length > 0 && tokens[tokens.length - 1] === "=") {
      tokens[tokens.length - 1] = `=${t}`;
    } else {
      tokens.push(t);
    }
  }

  if (tokens.length === 1) {
    const only = amountOf(trimmed);
    return {
      text: trimmed,
      amount: only,
      amountToken: only ? trimmed : null,
      split: false,
      amountOnly: only != null,
    };
  }

  const lastTok = tokens[tokens.length - 1];
  const last = amountOf(lastTok);
  if (last != null) {
    return {
      text: tokens.slice(0, -1).join(" "),
      amount: last,
      amountToken: lastTok,
      split: true,
      amountOnly: false,
    };
  }

  const firstTok = tokens[0];
  const first = amountOf(firstTok);
  if (first != null) {
    return {
      text: tokens.slice(1).join(" "),
      amount: first,
      amountToken: firstTok,
      split: true,
      amountOnly: false,
    };
  }

  return none;
}

// OR-list members for an amount filter.
//
// A whole number with no `=` means "that many dollars, any cents": "126" has to
// reach $126.35, because that is how people remember what they spent. Spelling
// out the cents, or writing `=`, pins it exactly.
//
// `transactions.amount` is signed, so each reading needs both halves — "126"
// must reach a $126 deposit and a -$126 charge alike.
// `business_transactions.amount` is a positive magnitude, where the negative
// half simply never matches and costs nothing.
//
// `alsoRequire` is ANDed into every member. Passing the name group here rather
// than wrapping this result in one keeps the nesting at or(and(or(…)…)) — the
// depth already proven by the account-alias clause in the personal page —
// instead of adding a level by nesting an or() of and()s inside another and().
export function amountClauses(m: AmountMatch, alsoRequire?: string): string[] {
  const group = (conds: string[]) => {
    const all = alsoRequire ? [alsoRequire, ...conds] : conds;
    return all.length === 1 ? all[0] : `and(${all.join(",")})`;
  };

  if (m.exact) {
    const eqs =
      m.value === 0 ? ["amount.eq.0"] : [`amount.eq.${m.value}`, `amount.eq.${-m.value}`];
    return eqs.map((c) => group([c]));
  }

  // [value, value+1) and its mirror, so 126 covers 126.00–126.99 and
  // -126.00 down to -126.99 but never 127 or -127.
  const hi = m.value + 1;
  return [
    group([`amount.gte.${m.value}`, `amount.lt.${hi}`]),
    group([`amount.lte.${-m.value}`, `amount.gt.${-hi}`]),
  ];
}

// ── What the filter pill says ────────────────────────────────────────────────
//
// The pill used to echo the raw query, so picking "$100.00 – $100.99" from the
// dropdown left a pill reading "100" — which is indistinguishable from the
// exact-match reading and hides the very choice that was just made. This
// renders what the filter is actually doing.
//
// Compact on purpose: the pill truncates, and "$100–100.99" carries the same
// information as "$100.00 – $100.99" in half the width.
function groupedAmount(n: number, withCents: boolean): string {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: withCents ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

export function describeSearchQuery(raw: string): string {
  const trimmed = raw.trim();
  const { text, amount, split, amountOnly } = parseSearchQuery(trimmed);
  if (!amount) return trimmed;

  // `= $100.00` deliberately mirrors the `=100` syntax that produces it, so the
  // pill doubles as a hint for how to ask for an exact amount next time.
  const dollars = Math.floor(amount.value);
  const label = amount.exact
    ? `= $${groupedAmount(amount.value, true)}`
    : `$${groupedAmount(dollars, false)}–${groupedAmount(dollars + 0.99, true)}`;

  if (amountOnly) return label;
  if (split && text) return `${text} · ${label}`;
  return trimmed;
}

/**
 * The Personal transactions search as one OR clause, shared by the list and
 * its CSV download so both hold the same rows. Null when nothing searchable
 * was typed.
 */
export function personalSearchClause(q: string): string | null {
  // Universal search, as an OR of every sensible reading of what was
  // typed. Payee/notes match at the start of a word ("pace" →
  // "PACEFINANCE", not "workSPACE"); category stays a broad substring.
  //
  //   1. the whole string as text — unless (2) applies
  //   2. a query that is ONLY a number: the amount alone, no text at all
  //   3. "Hector 126": name AND amount
  //
  // A whole number means that many dollars at any cents, so "Hector 126"
  // reaches $126.35. "Hector = 126" (or spelled-out cents) pins it exact.
  //
  // (3) is ADDED to (1), never substituted for it. Plenty of real payees
  // end in digits ("CHEVRON 1234", "ZELLE 8829"), and reading the trailing
  // number as an amount for those would turn a search that works today
  // into one that returns nothing. OR-ing the readings means the mixed
  // search gains rows and no search can ever lose any.
  const { text, amount, split, amountOnly } = parseSearchQuery(q);
  const orParts: string[] = [];

  const textClausesFor = (raw: string): string[] => {
    const term = sanitizeSearchTerm(raw);
    if (!term) return [];
    const parts: string[] = [];
    for (const ws of wordStartPatterns(term)) {
      parts.push(`payee.imatch.${ws}`, `notes.imatch.${ws}`);
    }
    parts.push(`category.ilike.%${term}%`);
    return parts;
  };

  // (1) the entire query, read literally — skipped when the query is
  //     nothing but an amount, since matching "100" against payee, notes
  //     and category text is what kept dragging $3,100 rows in.
  if (!amountOnly) orParts.push(...textClausesFor(q));

  if (amount != null) {
    if (split) {
      // (3) name AND amount. The name group is handed to amountClauses so
      // it lands *inside* each amount branch — or(and(or(…),…)), the same
      // nesting depth as the account-alias clause further down this file.
      const nameParts = textClausesFor(text);
      if (nameParts.length > 0) {
        orParts.push(...amountClauses(amount, `or(${nameParts.join(",")})`));
      }
    } else {
      // (2) bare number
      orParts.push(...amountClauses(amount));
    }
  }

  return orParts.length > 0 ? orParts.join(",") : null;
}
