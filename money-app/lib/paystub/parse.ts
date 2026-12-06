/**
 * ADP earnings-statement (paystub) parser.
 *
 * ADP's PDF text layer pairs each label with the WRONG number (columns are
 * interleaved), so a plain text extract is useless. Instead we read every token
 * with its x/y position and rebuild the table geometrically — the same approach
 * that reconciles both sample stubs to the exact penny.
 *
 * This module is environment-agnostic on purpose: the caller opens the PDF and
 * hands us positioned tokens. In this app that caller is the BROWSER (see
 * PaycheckUploader), matching every other PDF feature here. Running pdfjs
 * server-side is a trap — its v5 build evaluates `new DOMMatrix()` at import
 * time and can only polyfill it from the optional `@napi-rs/canvas` native
 * package, which Vercel's function bundle doesn't trace (pdfjs loads it through
 * a dynamic createRequire). The result was every upload failing with
 * "DOMMatrix is not defined". Browsers have DOMMatrix natively, so parsing
 * there needs no polyfill, no native dep, and the PDF never leaves the machine.
 *
 * Every parse is self-validating: gross − taxes − deductions must equal net.
 * If it doesn't (`reconciles === false`) the caller must NOT auto-post it; the
 * layout differed and a human needs to look.
 */

export type PaystubLine = { code: string; label: string; amount: number }; // amount = positive magnitude

export type ParsedPaystub = {
  payDate: string | null; // ISO yyyy-mm-dd
  periodStart: string | null;
  periodEnd: string | null;
  gross: number | null;
  net: number | null;
  taxes: PaystubLine[];
  deductions: PaystubLine[];
  netDistribution: { label: string; amount: number }[]; // net split across deposit accounts
  reconciles: boolean;
  diff: number; // gross − taxes − deductions − net (0 when clean)
};

/** One text run from the PDF, with y flipped so 0 is the top of the page. */
export type Tok = { x: number; y: number; s: string };

/**
 * Turn a pdfjs `getTextContent().items` array into positioned tokens.
 * `viewportHeight` comes from `page.getViewport({ scale: 1 }).height` — the
 * x/y bands the parser matches on are in that unscaled coordinate space.
 */
export function toTokens(
  items: Array<{ str?: string; transform?: number[] }>,
  viewportHeight: number,
): Tok[] {
  return items
    .filter((i) => typeof i.str === "string" && i.str.trim() !== "" && Array.isArray(i.transform))
    .map((i) => ({ x: i.transform![4], y: viewportHeight - i.transform![5], s: i.str!.trim() }));
}

function toIso(mdy: string | undefined): string | null {
  const m = (mdy ?? "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  const [, mm, dd, yyyy] = m;
  return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
}

// Parse a joined token string as a signed dollar amount. ADP usually splits a
// number into per-group tokens ("-530","64" -> "-53064" -> -530.64), but some
// builds/templates keep the decimal ("$-530.64") — handle both.
function parseAmount(joined: string): number | null {
  const raw = joined.replace(/[*$,\s]/g, "");
  if (!/\d/.test(raw)) return null;
  const neg = raw.includes("-");
  const digits = raw.replace(/-/g, "");
  if (digits.includes(".")) return /^\d+\.\d+$/.test(digits) ? (neg ? -1 : 1) * parseFloat(digits) : null;
  if (!/^\d+$/.test(digits)) return null;
  const f = digits.length > 2 ? parseFloat(`${digits.slice(0, -2)}.${digits.slice(-2)}`) : parseFloat(digits);
  return neg ? -f : f;
}

// Read the tokens within an x-band on a row as a signed dollar amount.
function readAmount(line: Tok[], xlo: number, xhi: number): number | null {
  return parseAmount(
    line
      .filter((t) => t.x >= xlo && t.x <= xhi)
      .sort((a, b) => a.x - b.x)
      .map((t) => t.s)
      .join(""),
  );
}

// Read the FIRST amount cluster to the right of a label — column-agnostic, so
// it works whether the value sits in the left column (single-column stubs) or
// the right column (two-column stubs). Stops before the next column (YTD) by
// breaking on the first big x-gap.
function amountAfterLabel(line: Tok[], labelX: number): number | null {
  const nums = line
    .filter((t) => t.x > labelX + 20 && /^[$\-]?[\d.,]+$/.test(t.s))
    .sort((a, b) => a.x - b.x);
  if (!nums.length) return null;
  const cluster = [nums[0]];
  for (let i = 1; i < nums.length; i++) {
    if (nums[i].x - nums[i - 1].x < 30) cluster.push(nums[i]);
    else break;
  }
  return parseAmount(cluster.map((t) => t.s).join(""));
}

function readLabel(line: Tok[], xlo: number, xhi: number): string {
  return line
    .filter((t) => t.x >= xlo && t.x <= xhi)
    .sort((a, b) => a.x - b.x)
    .map((t) => t.s)
    .join(" ")
    .trim();
}

const TAX_RE = /(federal|state|social security|medicare|\bsdi\b|\bsui\b|\bfica\b|income tax|withholding)/i;
// Net-pay distribution rows — money being DEPOSITED, never a deduction. In
// single-column stubs these land in the left column, so they must be excluded
// there too.
//
// Two families, not one: checking (Cka Checking 1, Ckd Checking 4, …) and
// SAVINGS (Sva Savings 1, Svb Savings 2). Chris's 2024 stubs route part of net
// pay to savings, and with only the Ck* family excluded those rows were booked
// as deductions — $11,302.26 of them across 2024, which is exactly the amount
// by which 15 of that year's 26 stubs failed to reconcile.
//
// The code letter is matched loosely (any letter, not just a-d) and the label
// text is accepted as a fallback, so a new deposit slot doesn't silently
// reintroduce the bug.
const CK_RE = /^(?:Ck|Sv)[a-z]\b|^(?:checking|savings)\s*\d/i;

export function parsePaystubTokens(toks: Tok[]): ParsedPaystub {
  const fullText = [...toks].sort((a, b) => a.y - b.y || a.x - b.x).map((t) => t.s).join(" ");
  const payDate = toIso(fullText.match(/Pay Date:\s*(\d{1,2}\/\d{1,2}\/\d{4})/)?.[1]);
  const periodStart = toIso(fullText.match(/Period Beginning:\s*(\d{1,2}\/\d{1,2}\/\d{4})/)?.[1]);
  const periodEnd = toIso(fullText.match(/Period Ending:\s*(\d{1,2}\/\d{1,2}\/\d{4})/)?.[1]);

  // Bucket tokens into rows by y (3pt tolerance).
  const rows = new Map<number, Tok[]>();
  for (const t of toks) {
    const yk = Math.round(t.y / 3) * 3;
    const bucket = rows.get(yk);
    if (bucket) bucket.push(t);
    else rows.set(yk, [t]);
  }

  let gross: number | null = null;
  let net: number | null = null;
  const taxes: PaystubLine[] = [];
  const deductions: PaystubLine[] = [];
  const netDistribution: { label: string; amount: number }[] = [];

  for (const yk of [...rows.keys()].sort((a, b) => a - b)) {
    const line = rows.get(yk)!;
    const flat = line.map((t) => t.s).join(" ");
    // Gross/Net values live in different columns across ADP templates, so read
    // them relative to their own label rather than a fixed band.
    if (/Gross Pay/i.test(flat)) {
      const lx = line.find((t) => /Gross/i.test(t.s))?.x;
      if (lx != null) gross = amountAfterLabel(line, lx) ?? gross;
    }
    if (/Net Pay/i.test(flat)) {
      const lx = line.find((t) => /Net/i.test(t.s))?.x;
      if (lx != null) net = amountAfterLabel(line, lx) ?? net;
    }

    // Left column: Statutory taxes + "Other" deductions share this band; split by label.
    const lLabel = readLabel(line, 90, 180);
    const lVal = readAmount(line, 205, 265);
    if (lLabel && lVal != null && lVal < 0) {
      if (CK_RE.test(lLabel)) {
        netDistribution.push({ label: lLabel, amount: Math.abs(lVal) });
      } else {
        const entry: PaystubLine = { code: lLabel.split(" ")[0], label: lLabel, amount: Math.abs(lVal) };
        (TAX_RE.test(lLabel) ? taxes : deductions).push(entry);
      }
    }

    // Right-top column: benefit deductions (Spouse Life, Vision, 401K, …).
    const rLabel = readLabel(line, 350, 455);
    const rVal = readAmount(line, 455, 510);
    if (rLabel && rVal != null && rVal < 0 && !CK_RE.test(rLabel) && !/check/i.test(rLabel)) {
      deductions.push({ code: rLabel.split(" ")[0], label: rLabel, amount: Math.abs(rVal) });
    }
    // Net-check distribution across deposit accounts (Cka/Ckc/Ckd …).
    if (CK_RE.test(rLabel) && rVal != null) {
      netDistribution.push({ label: rLabel, amount: Math.abs(rVal) });
    }
  }

  const sumTax = taxes.reduce((a, b) => a + b.amount, 0);
  const sumDed = deductions.reduce((a, b) => a + b.amount, 0);
  const diff = gross != null && net != null ? Number((gross - sumTax - sumDed - net).toFixed(2)) : NaN;
  const reconciles = Number.isFinite(diff) && Math.abs(diff) < 0.02;

  return { payDate, periodStart, periodEnd, gross, net, taxes, deductions, netDistribution, reconciles, diff };
}
