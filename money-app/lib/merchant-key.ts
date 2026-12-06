// Reduce a raw bank descriptor to the merchant behind it.
//
// Banks wrap the same store in a different wrapper every time — "TUMI INC",
// "TUMI STORE #0421 SAN FRANCISCO CA", "SQ *TUMI", "PURCHASE AUTHORIZED ON
// 09/12 TUMI 800-2255456 NJ S304129". All four are one merchant, and the
// merchant-category cache (supabase/merchant_categories.sql) keys on that one
// answer so the model is asked about TUMI once rather than four times.
//
// This is deliberately NOT lib/payee-key.ts. That one is tuned for matching a
// *person* across Zelle/Venmo sends and keeps two words so "chris massenzio"
// survives; this one strips store numbers, cities, state codes and corporate
// suffixes to land on a brand. Using payeeKey here would treat "TUMI INC" and
// "TUMI STORE" as different merchants and ask about both.

// Descriptor preambles the bank adds before the merchant ever appears.
const LEADING_NOISE: RegExp[] = [
  /^purchase\s+authorized\s+on\s+\d{1,2}\/\d{1,2}\s*/,
  /^recurring\s+payment\s+authorized\s+on\s+\d{1,2}\/\d{1,2}\s*/,
  /^(?:recurring\s+)?(?:debit\s+)?card\s+purchase(?:\s+\d{1,2}\/\d{1,2})?\s*/,
  /^checkcard\s+\d{2,4}\s*/,
  /^pos\s+(?:debit|credit|purchase|withdrawal)\s*/,
  /^(?:visa|mastercard|debit|credit)\s+(?:debit|credit|purchase|payment)\s*/,
  /^ach\s+(?:debit|credit|payment|pmt)\s*/,
  /^(?:external\s+)?withdrawal\s*/,
  /^recurring\s+payment\s*/,
  /^purchase\s*/,
];

// Payment-processor tags glued to the front of the real merchant name. Square
// writes "SQ *BLUE BOTTLE", Toast writes "TST* BLUE BOTTLE" — the processor is
// not the merchant.
const PROCESSOR_PREFIX =
  /^(?:sq|tst|sp|pp|pypl|paypal|dd|doordash|ec|wl|in|py|gp|ci|kv|clv|zp|ib|apl)\s*\*+\s*/;

// Corporate/store furniture that carries no category signal. Removed only when
// something else survives — a merchant genuinely called "The Store" keeps it.
const FILLER = new Set([
  "inc", "incorporated", "llc", "l l c", "llp", "lp", "corp", "corporation",
  "co", "company", "ltd", "limited", "plc", "sa", "nv", "gmbh",
  "the", "store", "stores", "shop", "retail", "usa", "us", "online",
]);

// Trailing US state code the bank appends after the city.
const STATE_CODES = new Set([
  "al", "ak", "az", "ar", "ca", "co", "ct", "de", "fl", "ga", "hi", "id", "il",
  "in", "ia", "ks", "ky", "la", "me", "md", "ma", "mi", "mn", "ms", "mo", "mt",
  "ne", "nv", "nh", "nj", "nm", "ny", "nc", "nd", "oh", "ok", "or", "pa", "ri",
  "sc", "sd", "tn", "tx", "ut", "vt", "va", "wa", "wv", "wi", "wy", "dc",
]);

// A token that is a reference number rather than part of the name: a store
// number, an auth code, a masked card, a phone number. Brand names that
// legitimately contain digits ("7-eleven", "24 hour fitness", "76") are short
// and sit at the FRONT, which is why these only ever get stripped off the end.
function isReferenceToken(t: string): boolean {
  if (/^\d{3,}$/.test(t)) return true;             // 0421, 8002255456
  if (/^x+\d+$/.test(t)) return true;              // xxxx1234
  if (/^\d+x+\d*$/.test(t)) return true;           // 1234xxxx
  if (t.length >= 5 && /\d/.test(t) && /[a-z]/.test(t)) return true; // s304129, 2x4ab1cd3
  return false;
}

/**
 * Normalize a bank descriptor down to a stable merchant key.
 *
 * Returns "" when nothing identifiable survives — the caller should skip those
 * rather than cache a category against an empty key.
 */
export function merchantKey(payee: string | null | undefined): string {
  if (!payee) return "";

  let s = payee.toLowerCase().trim();

  // Peel descriptor preambles, repeatedly — "pos debit purchase authorized on
  // 09/12 tumi" stacks two of them.
  for (let i = 0; i < 4; i++) {
    const before = s;
    for (const re of LEADING_NOISE) s = s.replace(re, "");
    s = s.replace(PROCESSOR_PREFIX, "");
    s = s.trim();
    if (s === before) break;
  }

  // Keep a domain's brand but drop the TLD, so "amazon.com" and "AMAZON MKTP"
  // agree. Done before punctuation stripping, which would otherwise split
  // "amazon.com" into two tokens and leave "com" behind as a word.
  s = s.replace(/\b([a-z0-9-]{2,})\.(?:com|net|org|co|io|shop)\b(?:\/\S*)?/g, "$1");

  // Apostrophes close up rather than splitting, so "Lowe's" keys as "lowes"
  // and not as the two words "lowe" + "s".
  s = s.replace(/['‘’]/g, "");

  // Everything else becomes a word boundary. Ampersands survive as "and" so
  // "AT&T" and "AT AND T" don't split into different merchants.
  s = s.replace(/&/g, " and ");
  s = s.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "";

  let words = s.split(" ");

  // Everything from the first reference token onward is the bank's own
  // bookkeeping — a store number followed by the city and state ("tumi store
  // #0421 san francisco ca"). Truncating there beats stripping from the end,
  // which would leave the store number stranded in the middle and split one
  // merchant across a key per branch. Index 0 is exempt so a brand that opens
  // with digits ("7-eleven", "76") keeps its name.
  const refAt = words.findIndex((w, i) => i > 0 && isReferenceToken(w));
  if (refAt > 0) words = words.slice(0, refAt);

  // A state code can still trail a descriptor that carried no store number
  // ("tumi inc nj").
  if (words.length > 1 && STATE_CODES.has(words[words.length - 1])) words.pop();

  // Drop corporate filler, but never everything — "the store" keeps its words
  // rather than collapsing to an empty key.
  const stripped = words.filter((w) => !FILLER.has(w));
  if (stripped.length > 0) words = stripped;

  // Three words is enough to separate "amazon prime video" from "amazon fresh"
  // without letting a city name fragment the same brand into many keys.
  const key = words.slice(0, 3).join(" ");
  return key.length >= 2 ? key.slice(0, 48) : "";
}
