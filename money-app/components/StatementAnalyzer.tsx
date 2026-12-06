"use client";

import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { StatementReconcile } from "@/components/StatementReconcile";
import { StatementCategorize } from "@/components/StatementCategorize";
import { createClient } from "@/lib/supabase/client";
import { extractInstitution, extractInstitutionFromFileName, extractInstitutionFromHeader } from "@/lib/institutions";
import { isIssuerBookkeepingLine } from "@/lib/issuer-bookkeeping-lines";
import { pdfTooBigForVision, readJsonReply } from "@/lib/ai-reader-client";

// A persisted reconciliation run (from the reconciliation_runs table), used to
// show per-account history in the folder view.
type ReconRun = {
  account_key: string;
  account_label: string;
  account_mask: string | null;
  statement_from: string;
  statement_to: string;
  statement_file: string | null;
  matched_count: number;
  mismatch_count: number;
  missing_count: number;
  only_in_app_count: number;
  details: { missing?: { date: string; payee: string; amount: number }[] } | null;
  reconciled_at: string;
};

// Group statements/runs by account: prefer the last-4 mask, else the
// institution/label — so a statement and its reconcile runs land together.
function accountGroupKey(opts: { mask?: string | null; label?: string | null; statementType?: string | null }): string {
  if (opts.mask) return `m:${opts.mask}`;
  const inst = (opts.label ?? "Unknown").trim().toLowerCase();
  // Include statement type so e.g. KeyBank Checking and KeyBank LOC (credit_card)
  // get separate folders even when neither has an account mask.
  const type = opts.statementType ?? "unknown";
  return `i:${inst}::${type}`;
}

const historyKey = (mode: "personal" | "business") =>
  `moneyapp.statement-analyzer.history.${mode}.v1`;
// In-memory display cap. Supabase is the real store (no limit) and the load
// path pulls every row, so this only bounds how many we hold in memory at once.
// It must be high enough to cover many accounts × years of monthly statements —
// at 120 a multi-account user could upload a new account and silently push older
// accounts off the displayed list (they stay safe in Supabase and return on
// reload, but it looks like data loss). The localStorage persist effect below
// sheds rawText / evicts the tail if the browser quota can't fit them all.
const HISTORY_MAX = 5000;
// User-set display names for account folders, keyed by group key. Used when the
// parser can't detect the institution (folder would otherwise read "Statement").
const FOLDER_LABELS_KEY = "moneyapp.statement-analyzer.folder-labels.v1";

// ── Types ─────────────────────────────────────────────────────────────────────

type Transaction = {
  date: string;
  payee: string;
  amount: number; // positive = money in, negative = money out
  // Sign of the amount AS PRINTED on the statement (before any normalization).
  // On credit-card statements this is the only reliable charge-vs-credit signal:
  // section headers get polluted by legal boilerplate ("...interest charges...")
  // and the payee can't tell a merchant refund from a charge of the same name
  // (e.g. BIG LITTLE GYMS credit vs charge). Undefined for AI/vision/text paths.
  stmtNeg?: boolean;
  // Account-SECTION this row was printed under, when a statement combines
  // multiple accounts on one page (credit unions like Kinecta print
  // "PRIMARY SAVINGS 01" and "PERSONAL LOC 01" sections in the same PDF). Used
  // downstream to keep a savings reconciliation from pulling in the loan
  // section's lines. Undefined when the statement has a single account.
  account?: string;
};

type Fee = { name: string; amount: number };

type StatementSummary = {
  fileName: string;
  statementType: "checking" | "savings" | "credit_card" | "line_of_credit" | "loan" | "unknown";
  period: { from: string | null; to: string | null };
  accountHint: string | null;
  accountMask: string | null;
  institution: string | null;
  totalCredits: number;
  totalDebits: number;
  transactions: Transaction[];
  topCategories: { name: string; total: number; count: number }[];
  topTransactions: Transaction[];
  // Interest / APR / fees
  interestCharged: number | null;
  apr: number | null;
  apy: number | null;
  interestMethod: string | null;
  fees: Fee[];
  ytdInterest: number | null;
  ytdFees: number | null;
  // Balance & payment due
  previousBalance: number | null;
  newBalance: number | null;
  beginningBalance: number | null;
  endingBalance: number | null;
  minimumPayment: number | null;
  paymentDueDate: string | null;
  creditLimit: number | null;
  availableCredit: number | null;
  rawText: string;
};

// ── Category rules (spending keyword → label) ─────────────────────────────────

const CATEGORY_RULES: [RegExp, string][] = [
  [/groceries|grocery|trader joe|whole foods|safeway|albertsons|kroger|publix|aldi|sprouts|wegmans|vons|ralphs|harris teeter|food lion|giant|meijer|heb |stop &/i, "Groceries"],
  [/restaurant|dining|cafe|coffee|starbucks|donut|pizza|burger|subway|chipotle|panera|dunkin|mcdonald|taco bell|chick-fil|grubhub|doordash|ubereats|seamless|instacart|door dash/i, "Dining & Drinks:Restaurants"],
  [/amazon|walmart|target|costco|sam.?s club|best buy|home depot|lowes|etsy|ebay|chewy|wayfair|overstock/i, "Shopping"],
  [/\bgas\b|fuel|chevron|shell|\bbp\b|exxon|mobil|arco|\b76\b|marathon|speedway|sunoco|circle k|wawa|sheetz|casey/i, "Auto & Transport:Gas & Fuel"],
  [/netflix|spotify|hulu|disney\+|apple\.com|youtube premium|amazon prime|subscription|streaming|paramount|peacock/i, "Bills & Utilities:Subscriptions"],
  [/uber(?! eats)|lyft|taxi|cab|transit|bus pass|train|metro|bart|\bmta\b|toll|e-zpass/i, "Auto & Transport"],
  [/gym|fitness|planet fitness|la fitness|anytime fitness|crossfit|yoga|peloton/i, "Personal Care:Gym"],
  [/pharmacy|cvs|walgreens|rite aid|drug store|walgreen|medical|doctor|dental|optometry|hospital|clinic|urgent care|rxs/i, "Health & Medical"],
  [/mortgage|utilities|electric|water bill|gas bill|internet|comcast|xfinity|spectrum|att\.com|t-mobile|verizon|at&t|hoa dues/i, "Bills & Utilities"],
  [/hotel|airbnb|vrbo|flight|airline|delta|united|southwest|american air|jetblue|marriott|hilton|hyatt|expedia|booking\.com/i, "Travel"],
  [/insurance|geico|progressive|state farm|allstate|nationwide|liberty mutual|amica/i, "Bills & Utilities:Insurance"],
  [/transfer|bill pay|autopay|payment to|online pmt|ext transfer/i, "Transfer"],
];

// Rows that look like balance summaries, not real transactions.
const BALANCE_ROW = /\b(previous|new)\s+balance\b|^balance\s+subject|\bnew\s*$/i;

function categorize(payee: string): string {
  const s = typeof payee === "string" ? payee : "";
  for (const [pattern, label] of CATEGORY_RULES) {
    if (pattern.test(s)) return label;
  }
  return "Other";
}

// ── CSV helpers ───────────────────────────────────────────────────────────────

function parseCsvRaw(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (cur !== "" || row.length > 0) { row.push(cur); out.push(row); row = []; cur = ""; }
        if (c === "\r" && text[i + 1] === "\n") i++;
      } else cur += c;
    }
  }
  if (cur !== "" || row.length > 0) { row.push(cur); out.push(row); }
  return out;
}

function parseDate(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) return `${slash[3]}-${slash[1].padStart(2, "0")}-${slash[2].padStart(2, "0")}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const slash2 = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})$/);
  if (slash2) {
    const yr = parseInt(slash2[3]) >= 50 ? `19${slash2[3]}` : `20${slash2[3]}`;
    return `${yr}-${slash2[1].padStart(2, "0")}-${slash2[2].padStart(2, "0")}`;
  }
  // Bare MM/DD or "Mon DD" without a year — new Date() returns year 2001 in V8.
  // Return null so callers can inject the correct year from context.
  if (/^\d{1,2}\/\d{1,2}$/.test(s)) return null;
  if (/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+\d{1,2}$/i.test(s)) return null;
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return null;
}

// Year context for assigning the correct year to *yearless* statement dates
// (bank statements routinely print "12/15" with no year). A single year is NOT
// enough: a Dec 2025 – Jan 2026 statement crosses a year boundary, so its
// January rows belong to 2026 while its December rows belong to 2025. Inferring
// from only the FROM year (or only the TO year) gets one of the two months wrong.
// fromYear/toYear bound the candidate years; periodFromMs/periodToMs (UTC epoch
// ms, or null when no real period was detected) let us snap each yearless row to
// whichever calendar year places it closest to the statement window.
type YearCtx = {
  fromYear: number;
  fromMonth: number;
  toYear: number;
  periodFromMs: number | null;
  periodToMs: number | null;
};

function yearCtxFromPeriod(period: { from: string | null; to: string | null }): YearCtx {
  const fallback = new Date().getFullYear();
  const f = period.from ? new Date(`${period.from}T00:00:00Z`) : null;
  const t = period.to ? new Date(`${period.to}T00:00:00Z`) : null;
  const fValid = !!f && !isNaN(f.getTime());
  const tValid = !!t && !isNaN(t.getTime());
  const fromYear = fValid ? f!.getUTCFullYear() : (tValid ? t!.getUTCFullYear() : fallback);
  const fromMonth = fValid ? f!.getUTCMonth() + 1 : 1;
  const toYear = tValid ? t!.getUTCFullYear() : fromYear;
  return {
    fromYear,
    fromMonth,
    toYear,
    periodFromMs: fValid ? f!.getTime() : null,
    periodToMs: tValid ? t!.getTime() : null,
  };
}

// When extractPeriod can't find a billing period (the PDF header is broken
// across lines or uses an unsupported format), infer the year context from
// explicit dated strings in the raw text (MM/DD/YYYY, MM/YYYY, YYYY-MM-DD).
// If two consecutive years appear, the statement crosses a year boundary —
// e.g. 12/15/2025 and 01/14/2026 → fromYear=2025, fromMonth=11 (or 12),
// toYear=2026. correctYearForCtx uses fromMonth as the threshold: months at
// or above it stay in fromYear, months below it go to toYear.
function yearCtxFromYearHint(text: string): YearCtx {
  const currentYear = new Date().getFullYear();

  // Build year → set-of-months from every explicit dated string in the text.
  const yearMonths = new Map<number, Set<number>>();
  const addYM = (year: number, month: number) => {
    if (year < 2019 || year > currentYear + 1 || month < 1 || month > 12) return;
    if (!yearMonths.has(year)) yearMonths.set(year, new Set());
    yearMonths.get(year)!.add(month);
  };
  // MM/DD/YYYY and MM/YYYY
  for (const m of text.matchAll(/\b(\d{1,2})\/(?:\d{1,2}\/)?(\d{4})\b/g))
    addYM(parseInt(m[2]), parseInt(m[1]));
  // YYYY-MM-DD
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-\d{2}\b/g))
    addYM(parseInt(m[1]), parseInt(m[2]));

  // Check for cross-year: any year y (≤ current) that also has y+1 in the doc.
  // Use the MIN month of year y as fromMonth so ALL earlier-year months stay in
  // fromYear. E.g. Nov+Dec 2025 + Jan 2026 → fromMonth=11, so months 11,12
  // get fromYear(2025) and month 1 gets toYear(2026).
  const sorted = [...yearMonths.keys()].filter(y => y <= currentYear).sort((a, b) => a - b);
  for (const y of sorted) {
    if (yearMonths.has(y + 1)) {
      const months = yearMonths.get(y)!;
      const fromMonth = months.size > 0 ? Math.min(...months) : 12;
      return { fromYear: y, fromMonth, toYear: y + 1, periodFromMs: null, periodToMs: null };
    }
  }

  // Single-year statement: use the earliest year found with explicit dated strings.
  if (sorted.length > 0) {
    return { fromYear: sorted[0], fromMonth: 1, toYear: sorted[0], periodFromMs: null, periodToMs: null };
  }

  // Last resort: first bare 4-digit year anywhere in the text.
  for (const m of text.matchAll(/\b(20\d{2})\b/g)) {
    const y = parseInt(m[1]);
    if (y >= 2019 && y <= currentYear) {
      return { fromYear: y, fromMonth: 1, toYear: y, periodFromMs: null, periodToMs: null };
    }
  }
  return { fromYear: currentYear, fromMonth: 1, toYear: currentYear, periodFromMs: null, periodToMs: null };
}

// Shared helper: try extractPeriod first, fall back to yearCtxFromYearHint.
// Used by both the PDF-text and OCR paths to prevent divergence.
function resolveYearCtx(text: string): YearCtx {
  const period = extractPeriod(text);
  return (period.from || period.to)
    ? yearCtxFromPeriod(period)
    : yearCtxFromYearHint(text);
}

// Given an ISO date that was parsed with the FROM year injected, choose the
// correct calendar year for the row. When we know the real statement window,
// pick whichever nearby year lands the row's month/day closest to that window —
// this handles both a Dec→Jan cross-year statement (January rows take the later
// year) AND a stray late-December charge inside a January-only statement (it
// takes the prior year). Without a window, fall back to the start-month rollover
// rule (any month before the start month rolled into the next year).
function correctYearForCtx(iso: string, ctx: YearCtx): string {
  const month = parseInt(iso.slice(5, 7), 10);
  const day = parseInt(iso.slice(8, 10), 10);
  if (ctx.periodFromMs !== null && ctx.periodToMs !== null) {
    let best = ctx.fromYear;
    let bestDist = Infinity;
    for (const y of [ctx.fromYear - 1, ctx.fromYear, ctx.toYear, ctx.toYear + 1]) {
      const t = Date.UTC(y, month - 1, day);
      const dist = t < ctx.periodFromMs ? ctx.periodFromMs - t
        : t > ctx.periodToMs ? t - ctx.periodToMs
        : 0;
      if (dist < bestDist) { bestDist = dist; best = y; }
    }
    return `${best}${iso.slice(4)}`;
  }
  if (ctx.fromYear === ctx.toYear) return iso;
  const year = month < ctx.fromMonth ? ctx.toYear : ctx.fromYear;
  return `${year}${iso.slice(4)}`;
}

function parseAmt(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/[$,\s]/g, "").replace(/^\((.+)\)$/, "-$1");
  const n = Number(s);
  return isNaN(n) || s === "" ? null : n;
}

function parseCSV(text: string): Transaction[] {
  const lines = text.split(/\r?\n/);
  let hdrIdx = 0;
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const l = lines[i].toLowerCase();
    if (l.includes("date") && (l.includes("amount") || l.includes("debit") || l.includes("description") || l.includes("payee"))) {
      hdrIdx = i; break;
    }
  }
  const rows = parseCsvRaw(lines.slice(hdrIdx).join("\n"));
  if (rows.length < 2) return [];

  const h = rows[0].map(x => x.trim().toLowerCase());
  const dateCol = h.findIndex(x => ["transaction date","date","posted date","posting date","trans. date","trans date"].includes(x));
  const payeeCol = h.findIndex(x => ["description","payee","merchant","name","memo","original description","transaction description"].includes(x));
  const amtCol = h.findIndex(x => ["amount","transaction amount"].includes(x));
  const debitCol = h.findIndex(x => ["debit","withdrawals","withdrawal","charges"].includes(x));
  const creditCol = h.findIndex(x => ["credit","deposits","deposit","payments"].includes(x));

  if (dateCol < 0 || payeeCol < 0 || (amtCol < 0 && debitCol < 0 && creditCol < 0)) return [];

  const txns: Transaction[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const date = parseDate(row[dateCol] ?? "");
    if (!date) continue;
    const payee = (row[payeeCol] ?? "").trim();
    if (!payee || /opening bal|beginning bal/i.test(payee)) continue;
    if (PAYMENT_THANK_YOU.test(payee)) continue;

    let amount: number;
    if (amtCol >= 0) {
      const a = parseAmt(row[amtCol] ?? "");
      if (a === null) continue;
      amount = a;
    } else {
      const debit = debitCol >= 0 ? (parseAmt(row[debitCol] ?? "") ?? 0) : 0;
      const credit = creditCol >= 0 ? (parseAmt(row[creditCol] ?? "") ?? 0) : 0;
      amount = credit - debit;
    }
    txns.push({ date, payee, amount });
  }
  return txns;
}

// ── PDF extraction (position-aware) ──────────────────────────────────────────

type PdfItem = { str: string; x: number; y: number };
type PdfRow  = { y: number; text: string; items: PdfItem[] };

async function extractPDFData(
  file: File
): Promise<{ rows: PdfRow[]; fullText: string; pageWidth: number }> {
  const pdfjsLib = await import("pdfjs-dist");
  if (pdfjsLib.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }

  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;

  const allItems: PdfItem[] = [];
  let pageWidth = 600;
  let yOffset = 0;

  for (let p = 1; p <= pdf.numPages; p++) {
    const page    = await pdf.getPage(p);
    const vp      = page.getViewport({ scale: 1 });
    if (p === 1) pageWidth = vp.width;
    const pageH   = vp.height;

    // Some PDFs (notably some AMEX statements) cause pdfjs to throw or return
    // unexpected shapes from getTextContent. Wrap per-page so one bad page
    // doesn't kill the whole parse, and so we can iterate items safely.
    let items: unknown[] = [];
    try {
      const content = await page.getTextContent();
      const raw = (content as { items?: unknown } | null)?.items;
      if (Array.isArray(raw)) items = raw;
    } catch {
      // Skip this page; continue with others.
    }

    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      const obj = raw as { str?: unknown; transform?: unknown };
      if (typeof obj.str !== "string" || !obj.str.trim()) continue;
      if (!Array.isArray(obj.transform) || obj.transform.length < 6) continue;
      const tx4 = Number(obj.transform[4]);
      const tx5 = Number(obj.transform[5]);
      if (!Number.isFinite(tx4) || !Number.isFinite(tx5)) continue;
      allItems.push({
        str: obj.str,
        x:   Math.round(tx4),
        // Convert PDF bottom-up y to top-down, accumulate across pages
        y:   Math.round(yOffset + pageH - tx5),
      });
    }
    yOffset += pageH + 50;
  }

  // Group items into rows using ±4 px y-tolerance
  const groups: { y: number; items: PdfItem[] }[] = [];
  for (const item of allItems) {
    const g = groups.find(g => Math.abs(g.y - item.y) <= 4);
    if (g) g.items.push(item);
    else groups.push({ y: item.y, items: [item] });
  }

  const rows: PdfRow[] = groups
    .sort((a, b) => a.y - b.y)
    .map(g => {
      const sorted = [...g.items].sort((a, b) => a.x - b.x);
      return { y: g.y, items: sorted, text: sorted.map(i => i.str).join(" ").trim() };
    })
    .filter(r => r.text.length > 0);

  return { rows, fullText: rows.map(r => r.text).join("\n"), pageWidth };
}

// ── Column layout detection ───────────────────────────────────────────────────

// Pull items from a row that look like monetary amounts (must end in .##)
function amtItems(items: PdfItem[]): { value: number; x: number }[] {
  const out: { value: number; x: number }[] = [];
  if (!Array.isArray(items)) return out;
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const s = item.str.trim();
    if (!/^-?\$?[\d,]+\.\d{2}$|^\(\$?[\d,]+\.\d{2}\)$/.test(s)) continue;
    const v = parseAmt(s);
    if (v !== null) out.push({ value: v, x: item.x });
  }
  return out;
}

type ColLayout = "single" | "tx+balance" | "debit|credit" | "debit|credit|balance";

function detectLayout(datedRows: PdfRow[]): { layout: ColLayout; splitX: number | null } {
  const xs: number[] = [];
  for (const r of datedRows) xs.push(...amtItems(r.items).map(a => a.x));
  if (xs.length === 0) return { layout: "single", splitX: null };

  // Cluster by finding gaps > 40 px between unique x-positions
  const sorted  = [...new Set(xs)].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] > 40) clusters.push([]);
    clusters[clusters.length - 1].push(sorted[i]);
  }
  const centers = clusters.map(c => Math.round(c.reduce((a, b) => a + b, 0) / c.length));

  if (centers.length >= 3) {
    // debit column | credit column | balance column
    return { layout: "debit|credit|balance", splitX: (centers[0] + centers[1]) / 2 };
  }
  if (centers.length === 2) {
    // Either debit|credit (no running balance) or tx+balance
    // If most dated rows have exactly ONE amount it's debit|credit; two → tx+balance
    const twoAmt = datedRows.filter(r => amtItems(r.items).length >= 2).length;
    const layout: ColLayout = twoAmt > datedRows.length / 2 ? "tx+balance" : "debit|credit";
    return { layout, splitX: (centers[0] + centers[1]) / 2 };
  }
  return { layout: "single", splitX: null };
}

// ── Main PDF transaction parser ───────────────────────────────────────────────

const DATE_RES = [
  /^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/,
  /^(\d{4}-\d{2}-\d{2})\b/,
  /^((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+\d{1,2}(?:,?\s*\d{4})?)\b/i,
];

const SKIP_ROW = /^(date|description|payee|amount|debit|credit|balance|total|subtotal|beginning|ending|opening|closing|statement|transaction|reference|posting|page|account|summary|activity|period|billing|previous|minimum payment|payment due|credit limit|available credit|finance charge|interest charge|fees charged|reward)/i;
// CC payment "thank you" credits are the card's receipt of a payment — not a business expense.
// They appear on every CC statement but must never be imported as feed transactions.
const PAYMENT_THANK_YOU = /payment\s+thank\s+you|thank\s+you.*payment/i;

// An account-SECTION header inside a multi-account statement. Credit unions like
// Kinecta print several accounts on one page, each introduced by an ALL-CAPS
// account name followed by a short account/sub-account number and nothing else,
// e.g. "PRIMARY SAVINGS 01" then later "PERSONAL LOC 01". Captures the name so
// each transaction under it can be tagged with its owning account — used to stop
// a savings reconciliation from vacuuming up the loan section's lines. The line
// must have no date and no dollar amount (checked by the caller), so this won't
// match transaction rows or things like "LOS ANGELES CA 90034" (5-digit ZIP).
const ACCT_SECTION_HEADER = /^([A-Z][A-Z &.'/-]{2,40})\s+(\d{1,4})$/;

// "Daily ledger balances" / "Daily balance summary" (Bank of America et al.) —
// a date+balance recap table whose rows look exactly like transactions
// ("02/01 555.16 02/06 774.16 02/12 130.70"). Everything under this header is
// skipped until the next real section starts.
const DAILY_BALANCE_HEADER = /\bdaily\s+(?:ledger\s+)?balances?\b/i;
// A "payee" made of nothing but date and amount tokens is a balance-table row
// that leaked through (the columns to the right of the amount we grabbed).
const DATES_AMOUNTS_ONLY = /^(?:(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|-?\$?[\d,]+\.\d{2})\s*)+$/;

function rowDate(text: string, ctx: YearCtx): { date: string; afterDate: string } | null {
  for (const re of DATE_RES) {
    const m = text.match(re);
    if (!m) continue;
    let d = parseDate(m[1]);
    // Handle yearless dates — parseDate returns null for these to avoid V8's 2001
    // default. Inject the FROM year, then correct cross-year (Dec→Jan) months.
    if (!d && /^\d{1,2}\/\d{1,2}$/.test(m[1])) {
      d = parseDate(`${m[1]}/${ctx.fromYear}`);
      if (d) d = correctYearForCtx(d, ctx);
    }
    if (!d && /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+\d{1,2}$/i.test(m[1])) {
      d = parseDate(`${m[1]}, ${ctx.fromYear}`);
      if (d) d = correctYearForCtx(d, ctx);
    }
    if (d) return { date: d, afterDate: text.slice(m[0].length).trim() };
  }
  return null;
}

const AMT_PAT = /-?\$?[\d,]+\.\d{2}|\(\$?[\d,]+\.\d{2}\)/g;

function parseTransactionsFromRows(rows: PdfRow[], ctx?: YearCtx): Transaction[] {
  const yr = ctx ?? yearCtxFromPeriod({ from: null, to: null });

  // Identify all dated rows to infer column layout
  const datedRows = rows.filter(r => !SKIP_ROW.test(r.text) && rowDate(r.text, yr));
  const { layout, splitX } = detectLayout(datedRows);

  // Track section context: "WITHDRAWALS" section → force negative, "DEPOSITS" → force positive
  let sectionSign: 1 | -1 | null = null;
  // Track the account-section header a row falls under (multi-account statements).
  let currentSection: string | null = null;
  // Inside a "Daily ledger balances" recap table — rows there are NOT transactions.
  let inBalanceTable = false;

  const txns: Transaction[] = [];
  let i = 0;

  while (i < rows.length) {
    const { text, items } = rows[i];

    // Detect section headers (no date, no amount) to infer sign for unsigned amounts
    if (!rowDate(text, yr) && amtItems(items).length === 0) {
      if (DAILY_BALANCE_HEADER.test(text)) inBalanceTable = true;
      else if (/\b(withdrawals?|debits?|charges?)\b/i.test(text)) { sectionSign = -1; inBalanceTable = false; }
      else if (/\b(deposits?|credits?|payments? received)\b/i.test(text)) { sectionSign = 1; inBalanceTable = false; }
      // A new account section (e.g. "PRIMARY SAVINGS 01") resets the deposit/
      // withdrawal sub-section sign and re-scopes which account rows belong to.
      const acct = text.match(ACCT_SECTION_HEADER);
      if (acct) { currentSection = acct[1].trim(); sectionSign = null; inBalanceTable = false; }
    }

    if (SKIP_ROW.test(text) || !rowDate(text, yr)) { i++; continue; }
    if (inBalanceTable) { i++; continue; }

    const parsed = rowDate(text, yr)!;
    let { date } = parsed;

    // Remove Chase-style duplicate post-date ("MM/DD MM/DD Description")
    let afterDate = parsed.afterDate;
    const postDateM = afterDate.match(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+/);
    if (postDateM && parseDate(postDateM[1])) afterDate = afterDate.slice(postDateM[0].length);

    // Collect merged items — look ahead for multi-line descriptions
    let j = i + 1;
    let hasAmount = amtItems(items).length > 0;

    while (!hasAmount && j < rows.length) {
      const nextRow = rows[j];
      const nt = nextRow.text;
      if (rowDate(nt, yr)) break;                          // next transaction starts
      if (/^[A-Z][A-Z\s&.-]{4,}$/.test(nt) && amtItems(nextRow.items).length === 0) break; // section header
      if (SKIP_ROW.test(nt) && amtItems(nextRow.items).length === 0) { j++; continue; }
      afterDate += " " + nt;
      if (amtItems(nextRow.items).length > 0) hasAmount = true;
      j++;
    }

    const allItems = rows.slice(i, j).flatMap(r => r.items);
    const amts    = amtItems(allItems);
    if (amts.length === 0) { i = j; continue; }

    // ── Determine amount from column layout ──────────────────────────────────
    let amount: number;

    if ((layout === "debit|credit" || layout === "debit|credit|balance") && splitX !== null) {
      // Skip the rightmost amount if it looks like a running balance (3 columns)
      const candidates = layout === "debit|credit|balance"
        ? amts.filter(a => a.x < Math.max(...amts.map(a => a.x)) - 20 || amts.length <= 2)
        : amts;

      const debitAmts  = candidates.filter(a => a.x <  splitX && a.value !== 0);
      const creditAmts = candidates.filter(a => a.x >= splitX && a.value !== 0);

      if      (debitAmts.length > 0 && creditAmts.length === 0) amount = -Math.abs(debitAmts[0].value);
      else if (creditAmts.length > 0 && debitAmts.length === 0) amount =  Math.abs(creditAmts[0].value);
      else if (debitAmts.length > 0)                            amount = -Math.abs(debitAmts[0].value);
      else { i = j; continue; }

    } else if (layout === "tx+balance") {
      // First amount = transaction, second = running balance — take first
      amount = amts[0].value;

    } else {
      // Single column — take first amount
      amount = amts[0].value;
    }

    // Capture the sign exactly as printed, before any section adjustment — this
    // is what normalizeCreditCardSigns uses to tell charges from credits on a
    // card statement (statement-minus = money in for a card).
    const stmtNeg = amount < 0;

    // Apply section sign when amount arrives unsigned (all positive in a WITHDRAWALS section)
    if (sectionSign !== null && amount > 0) amount = sectionSign * amount;

    // ── Build payee ──────────────────────────────────────────────────────────
    let payee = afterDate.replace(AMT_PAT, "").replace(/\s+/g, " ").trim();
    payee = payee.replace(/[,.*•·|:]+$/, "").trim();
    // Strip any stray date at the start (Discover has category after description)
    payee = payee.replace(/^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+/, "").trim();

    if (!payee || payee.length < 2 || payee.length > 120) { i = j; continue; }
    if (Math.abs(amount) > 500_000)                        { i = j; continue; }
    if (SKIP_ROW.test(payee))                              { i = j; continue; }
    if (PAYMENT_THANK_YOU.test(payee))                     { i = j; continue; }
    if (isIssuerBookkeepingLine(payee))                     { i = j; continue; }
    if (DATES_AMOUNTS_ONLY.test(payee))                    { i = j; continue; }

    // Carry the as-printed sign so credit-card normalization can tell a charge
    // from a credit by the statement's own +/−, not by payee keywords.
    txns.push({ date, payee, amount, stmtNeg, ...(currentSection ? { account: currentSection } : {}) });
    i = j;
  }

  return txns;
}

// Fallback: plain-text regex scan (used only when row-based returns nothing)
function parseTransactionsFromText(text: string, ctx?: YearCtx): Transaction[] {
  const txns: Transaction[] = [];
  const lines = text.split(/\n/).map(l => l.trim()).filter(Boolean);
  const yr    = ctx ?? yearCtxFromPeriod({ from: null, to: null });

  const patterns = [
    /^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s{2,}(.+?)\s{2,}(-?\$?[\d,]+\.\d{2})(?:\s+-?\$?[\d,]+\.\d{2})?$/,
    /^(\d{4}-\d{2}-\d{2})\s+(.+?)\s{2,}(-?\$?[\d,]+\.\d{2})(?:\s+-?\$?[\d,]+\.\d{2})?$/,
    /^((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+\d{1,2}(?:,?\s*\d{4})?)\s{2,}(.+?)\s{2,}(-?\$?[\d,]+\.\d{2})/i,
    /^(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\s+(.+?)\s+(-?\$?[\d,]+\.\d{2})$/,
  ];

  const BALANCE_DESC = /\b(previous|new)\s+balance\b|^new\s*$/i;

  // Same guard as the row parser: skip the "Daily ledger balances" recap table.
  let inBalanceTable = false;

  for (const line of lines) {
    if (DAILY_BALANCE_HEADER.test(line)) { inBalanceTable = true; continue; }
    if (inBalanceTable) {
      // Balance-table lines are all dates+amounts; any line with real words ends the table.
      if (DATES_AMOUNTS_ONLY.test(line) || SKIP_ROW.test(line)) continue;
      inBalanceTable = false;
    }
    if (SKIP_ROW.test(line)) continue;
    for (const pat of patterns) {
      const m = line.match(pat);
      if (!m) continue;
      const rawDate = m[1], payee = m[2].trim(), rawAmt = m[3];
      if (SKIP_ROW.test(payee) || BALANCE_DESC.test(payee) || PAYMENT_THANK_YOU.test(payee) || isIssuerBookkeepingLine(payee) || payee.length < 2 || payee.length > 100) break;
      if (DATES_AMOUNTS_ONLY.test(payee)) break;
      let date = parseDate(rawDate);
      if (!date && /^\d{1,2}\/\d{1,2}$/.test(rawDate)) {
        date = parseDate(`${rawDate}/${yr.fromYear}`);
        if (date) date = correctYearForCtx(date, yr);
      }
      if (!date && /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+\d{1,2}$/i.test(rawDate)) {
        date = parseDate(`${rawDate}, ${yr.fromYear}`);
        if (date) date = correctYearForCtx(date, yr);
      }
      if (!date) break;
      const amount = parseAmt(rawAmt);
      if (amount === null) break;
      // Same as the row parser: keep the printed sign so credit-card
      // normalization can tell charges from credits without payee guessing.
      txns.push({ date, payee, amount, stmtNeg: amount < 0 });
      break;
    }
  }
  return txns;
}

// ── Statement metadata ────────────────────────────────────────────────────────

// Markers that describe THIS statement's own account as a deposit account —
// its account header ("Your checking account") or its transaction-section
// headings ("Deposits and other credits" / "Withdrawals and other debits").
//
// Deliberately NARROWER than the checking test further down: a credit-card
// statement freely says "checking account" and "debit card" in its payment fine
// print ("...the checking account will be debited", "Text to Pay is not
// available for debit card payments" — every Citi card statement does), so
// those phrases alone cannot prove a deposit account. Only headings that name
// the statement's own structure can, and no card statement has them.
//
// Verified against all 556 readable statement PDFs on disk: this set reclassifies
// exactly the two mislabeled BofA checking months and nothing else. Anything
// added here must be re-checked the same way — "electronic withdrawal" was tried
// and dropped because Amex card statements print "Permission for Electronic
// Withdrawal" in their payment terms.
const DEPOSIT_ACCOUNT_STRUCTURE =
  /your checking account|checking summary|demand deposit|deposits? and other credits|withdrawals? and other debits|deposits? and additions/i;

function detectType(text: string): StatementSummary["statementType"] {
  // Loans and lines of credit are labeled by their own keywords below; they can
  // also carry "minimum payment due" / "balance transfer", so exclude them from
  // the credit-card pre-check.
  // NOTE: "credit line" is intentionally NOT here — every credit-card statement
  // prints "Credit Line $X,XXX" / "Available Credit Line", so matching it would
  // mislabel ordinary cards (e.g. all U.S. Bank cards) as line_of_credit. A real
  // line of credit says "Line of Credit" / "HELOC", which we still match.
  const looksLikeLoanOrLine = /mortgage|home loan|loan statement|installment loan|auto loan|personal loan|line of credit|\bheloc\b|home equity line|revolving line/i.test(text);
  // Credit-card-defining markers that a deposit (savings/checking) account never
  // carries. Checked BEFORE the savings phrases so an Amex card statement that
  // merely ADVERTISES a savings product in its marketing ("American Express High
  // Yield Savings account") isn't mislabeled "savings" and split off into a
  // phantom account folder.
  //
  // Deposit accounts are excluded the same way loans are: BofA business
  // checking statements carry a debit-card rewards footnote ("...c) cash
  // advances or purchases of cash-like items...") that BofA only prints some
  // months. On those months this pre-check fired, typed a checking statement
  // "credit_card", and handed it to normalizeCreditCardSigns — which re-derives
  // every sign from the majority/minority printed sign, a rule that is simply
  // wrong for a checking account. That silently flipped 9 rows of Montier
  // ••••4192 (Jul + Oct 2024) in the 2024 backfill, turning withdrawals into
  // deposits and vice versa. Statement structure beats marketing fine print.
  if (!looksLikeLoanOrLine && !DEPOSIT_ACCOUNT_STRUCTURE.test(text) && /membership rewards|minimum payment due|pay over time|cash advance|balance transfers?\b/i.test(text)) return "credit_card";
  // Strong savings phrases are definitive — no checking statement would contain
  // "Savings Account" or "Share Savings". Checking statements CAN appear inside
  // a savings statement's transaction list ("Transfer from Checking Account"),
  // so we do NOT race these against "checking account".
  if (/savings account|savings summary|high.?yield savings|share savings|regular savings/i.test(text)) return "savings";
  // Checking is checked after strong savings to avoid false positives on
  // savings statements that reference the member's checking account in a payee.
  // A "debit card" / "check card" is a hard checking signal — credit-card
  // statements never carry one — so it also pre-empts the weak credit-card
  // catch-all below (a BofA checking statement lists its "Visa Debit Card",
  // which would otherwise match \bvisa\b and mislabel the account credit_card).
  if (/checking account|checking summary|demand deposit|\bdebit card\b|\bcheck card\b|personal checking|business checking|adv(?:antage)? (?:plus )?banking|core checking|interest checking|e.?checking|free checking/i.test(text)) return "checking";
  // Weak savings catch-all — only reached when no strong savings or checking
  // phrase exists. A checking statement can mention "savings" in a payee
  // ("Transfer to Savings") but those are ruled out above.
  if (/line of credit|\bLOC\b|personal line|preferred line|heloc|home equity line|revolving line/i.test(text)) return "line_of_credit";
  if (/mortgage|home loan|loan statement|installment loan|auto loan|personal loan/i.test(text)) return "loan";
  // Use word boundaries on Visa/Mastercard so a payee like "VISA PAYMENT" in a savings
  // account's transaction list doesn't hijack the label. "statement of account" was
  // removed — it's a generic header on checking/savings statements too, and was
  // mislabeling BofA checking statements as credit_card (splitting one account into
  // separate Checking/Credit Card folders).
  if (/credit card|\bvisa\b|\bmastercard\b|amex|american express|\bdiscover\b|credit account/i.test(text)) return "credit_card";
  return /\bsavings\b/i.test(text) ? "savings" : "unknown";
}

// CSV / Excel exports: decide the account type from the file name and the
// lines up to the column header, never from the transaction rows. A checking
// export that lists "AMEX EPAYMENT" or "VISA ..." payments was typed a credit
// card from those payees, and every row was then re-signed as card activity:
// paychecks became money out and the card payments money in. A running-balance
// column, or a bank's own checking row types, mark a bank account.
const TABULAR_EXT = /\.(csv|tsv|txt|xlsx?)$/i;
function detectTabularType(text: string, fileName: string): StatementSummary["statementType"] {
  const lines = text.split(/\r?\n/);
  let hdrIdx = 0;
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const l = lines[i].toLowerCase();
    if (l.includes("date") && (l.includes("amount") || l.includes("debit") || l.includes("description") || l.includes("payee"))) {
      hdrIdx = i; break;
    }
  }
  const header = lines[hdrIdx] ?? "";
  const fromHead = detectType(`${fileName}\n${lines.slice(0, hdrIdx + 1).join("\n")}`);
  if (fromHead !== "unknown") return fromHead;
  const bankRows = /(^|,)\s*"?(running bal\.?|balance)"?\s*(,|$)/i.test(header)
    || /\b(DEBIT_CARD|CHECKCARD|ACH_DEBIT|ACH_CREDIT|CHECK_PAID|DSLIP|check or slip)\b/i.test(text);
  if (bankRows) return /savings/i.test(fileName) ? "savings" : "checking";
  return detectType(text);
}

/** Two loaded statements are the same account when bank, type and last-4
 *  agree. With no last-4 (CSV exports carry none) only the same file counts:
 *  null === null used to merge two different cards from the same bank, so
 *  card B's lines showed as missing on card A and "Add all" filed them there. */
function sameAccountAs(a: StatementSummary, b: StatementSummary): boolean {
  if (a.institution !== b.institution || a.statementType !== b.statementType) return false;
  if (a.accountMask == null || b.accountMask == null) return a.fileName === b.fileName;
  return a.accountMask === b.accountMask;
}

// Stable dedup key: same institution + mask → same statement slot.
// Without a mask, fall back to institution + type. Without institution either,
// fall back to filename so unrelated uploads don't accidentally collide.
function summaryKey(s: Pick<StatementSummary, "institution" | "accountMask" | "statementType" | "fileName" | "period">): string {
  const inst = s.institution ?? "unknown";
  // Identify the account…
  const account = s.accountMask
    ? `${inst}::${s.accountMask}`
    : s.institution
      ? `${inst}::${s.statementType}`
      : `file::${s.fileName}`;
  // …then the specific statement within that account by its period, so two
  // months of the same account stay as separate, individually-deletable
  // entries instead of one overwriting the other. Fall back to the file name
  // when no period could be parsed.
  //
  // When from === to (single-day "period"), the date almost certainly came from
  // a single transaction's date, not a real billing period — vision PDFs with
  // one payment row hit this. Use the filename as the discriminator instead so
  // 12 monthly statements with the same payment date don't all get the same key.
  const period =
    s.period?.from || s.period?.to
      ? s.period?.from === s.period?.to
        ? `${s.period?.from ?? "?"}_${s.fileName}`
        : `${s.period?.from ?? "?"}_${s.period?.to ?? "?"}`
      : s.fileName;
  return `${account}::${period}`;
}

function extractMask(text: string): string | null {
  const patterns = [
    /account\s*(?:number|#|no\.?)[:\s]+[*Xx•#\d\s-]*(\d{4})\b/i,
    /\*{3,}(\d{4})\b/,
    /x{3,}(\d{4})\b/i,
    /ending in\s+(\d{4})\b/i,
    /last\s+4[:\s]+(\d{4})\b/i,
    // Fallback: pound-sign-masked account headers the patterns above miss, e.g.
    // "Account: #### #### #### 0860" or "Account Ending in: #### #### #### 9380"
    // (U.S. Bank). The negative lookbehind on "for " skips per-card subtotal
    // lines like "Total for Account #### #### #### 7838" — that's an
    // authorized-user sub-card, not the statement's own account number.
    /(?<!for )\baccount\b(?:\s*(?:ending in|number|no\.?|#))?[:\s#]*(?:[*Xx•#]{2,}[\s-]*){2,}(\d{4})\b/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[1];
  }
  return null;
}

function accountHint(text: string): string | null {
  const mask = extractMask(text);
  return mask ? `••••${mask}` : null;
}

function extractPeriod(text: string): { from: string | null; to: string | null } {
  function loose(s: string): string | null {
    return parseDate(s.trim().replace(/\s+/g, " "));
  }
  // A spelled-out date like "Apr 07, 2026" / "April 7 2026" and a numeric
  // date like "04/07/2026" — used by the bare-range patterns below.
  const MDY = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{1,2},?\\s+\\d{2,4}";
  const NUM = "\\d{1,2}/\\d{1,2}/\\d{2,4}";
  const patterns = [
    /statement\s+period[:\s]+([^\n–—\-]{4,25})\s*(?:through|to|–|—|-)\s*([^\n]{4,25})/i,
    /billing\s+(?:period|cycle)[:\s]+([^\n–—\-]{4,25})\s*(?:through|to|–|—|-)\s*([^\n]{4,25})/i,
    /period[:\s]+([^\n–—\-]{4,25})\s*(?:through|to|–|—|-)\s*([^\n]{4,25})/i,
    /from[:\s]+([^\n]{5,25})\s+to\s+([^\n]{5,25})/i,
    // Bare date range anchored to a "N days in Billing Cycle" hint — common on
    // statement headers that have no "statement period:" label.
    new RegExp(`(${MDY}|${NUM})\\s*(?:through|to|–|—|-)\\s*(${MDY}|${NUM})\\s*[|·]?\\s*\\d+\\s*days?\\s+in\\s+billing`, "i"),
    // Last resort: a bare spelled-out date range (e.g. "Apr 07, 2026 - May 07, 2026").
    new RegExp(`(${MDY})\\s*(?:through|to|–|—|-)\\s*(${MDY})`, "i"),
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (!m) continue;
    // Only accept a match when BOTH captures parse as real dates. The looser
    // "billing period/cycle" and "period:" patterns can latch onto prose like
    // "...billing cycle posts ... to ... the balance..." and capture non-dates;
    // bailing there would wrongly short-circuit before the bare-range patterns.
    const from = loose(m[1]);
    const to = loose(m[2]);
    if (from && to) return { from, to };
  }
  // U.S. Bank style header: "Open Date: 02/17/2024  Closing Date: 03/18/2024".
  // The two labels aren't a "X to Y" range, and PDF extraction may split them
  // across rows, so find each date independently.
  const openM  = text.match(new RegExp(`open(?:ing)?\\s+date[:\\s]*(${MDY}|${NUM})`, "i"));
  const closeM = text.match(new RegExp(`clos(?:e|ing)\\s+date[:\\s]*(${MDY}|${NUM})`, "i"));
  if (openM && closeM) {
    const from = loose(openM[1]);
    const to = loose(closeM[1]);
    if (from && to) return { from, to };
  }
  return { from: null, to: null };
}

// ── Interest, APR, fees, balance extraction ──────────────────────────────────
//
// PDF text extraction often splits "label" and "value" across rows because
// they're in different columns visually. So instead of expecting "Label $X.XX"
// on one line, find the label first, then grab the NEXT money/date/% value
// within a reasonable window.

const MONEY_RE = /-?\$?\s?([\d,]+\.\d{2})|\(\$?\s?([\d,]+\.\d{2})\)/;
const PERCENT_RE = /([\d.]+)\s*%/;
const DATE_AFTER_RE = /(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{2,4})?)/i;

function moneyToNum(s: string): number | null {
  const cleaned = s.trim().replace(/[$,\s]/g, "").replace(/^\((.+)\)$/, "-$1");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

// Find the next monetary amount within `window` chars after `labelRe` matches.
// Returns the absolute value (sign discarded; callers know what sign to expect).
function findMoneyAfter(text: string, labelRe: RegExp, window = 120): number | null {
  const m = labelRe.exec(text);
  if (!m || m.index === undefined) return null;
  const after = text.slice(m.index + m[0].length, m.index + m[0].length + window);
  const v = MONEY_RE.exec(after);
  if (!v) return null;
  return moneyToNum(v[1] ?? v[2] ?? "");
}

// Like findMoneyAfter but only looks on the same line as the label — prevents
// a fee regex from grabbing the new-balance or next-section total.
function findMoneyOnSameLine(text: string, labelRe: RegExp): number | null {
  const m = labelRe.exec(text);
  if (!m || m.index === undefined) return null;
  const start = m.index + m[0].length;
  const lineEnd = text.indexOf("\n", start);
  const after = lineEnd === -1 ? text.slice(start) : text.slice(start, lineEnd);
  const v = MONEY_RE.exec(after);
  if (!v) return null;
  return moneyToNum(v[1] ?? v[2] ?? "");
}

// Summary-field money lookup: prefer a value on the label's OWN line (almost
// always the right one), then fall back to a windowed scan for column-split
// layouts where the value wraps onto a following line. This is the safe default
// for any "Label: $X" summary field — same-line first avoids grabbing a distant
// number (a later total, an adjacent row) that the raw window can latch onto.
function findMoneyNear(text: string, labelRe: RegExp, window = 80): number | null {
  const same = findMoneyOnSameLine(text, labelRe);
  if (same !== null) return same;
  return findMoneyAfter(text, labelRe, window);
}

function findPercentAfter(text: string, labelRe: RegExp, window = 60): number | null {
  const m = labelRe.exec(text);
  if (!m || m.index === undefined) return null;
  const after = text.slice(m.index + m[0].length, m.index + m[0].length + window);
  const v = PERCENT_RE.exec(after);
  if (!v) return null;
  const n = Number(v[1]);
  return Number.isFinite(n) ? n : null;
}

// Percent on the label's own line, else windowed fallback — mirrors
// findMoneyNear. Helps APR tables that list several rates (purchase / cash /
// penalty) so we take the one on the label's line, not the first one nearby.
function findPercentNear(text: string, labelRe: RegExp, window = 60): number | null {
  const m = labelRe.exec(text);
  if (!m || m.index === undefined) return null;
  const start = m.index + m[0].length;
  const lineEnd = text.indexOf("\n", start);
  const sameLine = lineEnd === -1 ? text.slice(start) : text.slice(start, lineEnd);
  const onLine = PERCENT_RE.exec(sameLine);
  if (onLine) {
    const n = Number(onLine[1]);
    if (Number.isFinite(n)) return n;
  }
  return findPercentAfter(text, labelRe, window);
}

function findDateAfter(text: string, labelRe: RegExp, window = 60): string | null {
  const m = labelRe.exec(text);
  if (!m || m.index === undefined) return null;
  const after = text.slice(m.index + m[0].length, m.index + m[0].length + window);
  const v = DATE_AFTER_RE.exec(after);
  if (!v) return null;
  const yr = new Date().getFullYear();
  let d = parseDate(v[1]);
  if (!d && /^\d{1,2}\/\d{1,2}$/.test(v[1])) d = parseDate(`${v[1]}/${yr}`);
  if (!d && /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\.?\s+\d{1,2}$/i.test(v[1])) d = parseDate(`${v[1]}, ${yr}`);
  return d;
}

function extractInterestCharged(text: string): number | null {
  const labels: RegExp[] = [
    /total\s+interest\s+(?:charged\s+)?(?:for\s+this\s+period|this\s+period)/i,
    /interest\s+charged\s+(?:on\s+purchases|this\s+period)/i,
    /interest\s+charge(?:d|s)?/i,
    /finance\s+charge(?:s)?/i,
  ];
  for (const re of labels) {
    const v = findMoneyNear(text, re, 80);
    // Sanity cap: the broad "interest charge" pattern can hit the
    // "INTEREST CHARGE CALCULATION" section header and grab the
    // Balance Subject to Interest Rate (a large balance) instead of
    // the actual interest dollar amount. Real interest < $10k/month.
    if (v !== null && Math.abs(v) < 10_000) return Math.abs(v);
  }
  return null;
}

function extractApr(text: string): number | null {
  const labels: RegExp[] = [
    /(?:purchase\s+)?annual\s+percentage\s+rate(?:\s+\(apr\))?/i,
    /(?:purchase\s+)?\bapr\b/i,
    /interest\s+rate/i,
  ];
  for (const re of labels) {
    const v = findPercentNear(text, re, 60);
    if (v !== null && v > 0 && v < 100) return v;
  }
  return null;
}

function extractApy(text: string): number | null {
  const labels: RegExp[] = [
    /annual\s+percentage\s+yield(?:\s+\(apy\))?/i,
    /\bapy\b/i,
  ];
  for (const re of labels) {
    const v = findPercentNear(text, re, 60);
    if (v !== null && v >= 0 && v < 100) return v;
  }
  return null;
}

function extractInterestMethod(text: string): string | null {
  const patterns: RegExp[] = [
    /average\s+daily\s+balance(?:\s+\([^)]+\))?/i,
    /daily\s+periodic\s+rate/i,
    /two[-\s]cycle\s+average\s+daily\s+balance/i,
    /adjusted\s+balance\s+method/i,
    /previous\s+balance\s+method/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[0].trim().replace(/\s+/g, " ");
  }
  return null;
}

function extractFees(text: string): Fee[] {
  const out: Fee[] = [];
  const feeLabels: { name: string; re: RegExp }[] = [
    { name: "Annual Membership Fee", re: /annual\s+(?:membership\s+)?fee/i },
    { name: "Late Payment Fee",      re: /late\s+(?:payment\s+)?fee/i },
    { name: "Foreign Transaction Fee", re: /foreign\s+(?:transaction|currency)\s+fee/i },
    { name: "Cash Advance Fee",      re: /cash\s+advance\s+fee/i },
    { name: "Returned Payment Fee",  re: /returned\s+(?:payment|check)\s+fee/i },
    { name: "Overlimit Fee",         re: /over[-\s]?limit\s+fee/i },
    { name: "Balance Transfer Fee",  re: /balance\s+transfer\s+fee/i },
    { name: "Monthly Maintenance Fee", re: /(?:monthly\s+)?(?:service|maintenance)\s+fee/i },
    { name: "Overdraft Fee",         re: /overdraft\s+fee/i },
    { name: "ATM Fee",               re: /atm\s+(?:withdrawal\s+|usage\s+)?fee/i },
    { name: "Wire Transfer Fee",     re: /wire\s+(?:transfer\s+)?fee/i },
  ];
  for (const { name, re } of feeLabels) {
    const v = findMoneyOnSameLine(text, re);
    if (v === null || v === 0) continue;
    out.push({ name, amount: Math.abs(v) });
  }
  return out;
}

function extractYtdInterest(text: string): number | null {
  const labels: RegExp[] = [
    /total\s+interest\s+(?:charged\s+)?in\s+\d{4}/i,
    /year[-\s]?to[-\s]?date\s+interest(?:\s+charged)?/i,
    /\bytd\s+interest\b/i,
  ];
  for (const re of labels) {
    // Same-line first (avoids a subtotal beating the grand total), then a
    // wider window for statements where the value wraps to the next line.
    const v = findMoneyNear(text, re, 200);
    if (v !== null) return Math.abs(v);
  }
  return null;
}

function extractYtdFees(text: string): number | null {
  const labels: RegExp[] = [
    /total\s+fees?\s+(?:charged\s+)?in\s+\d{4}/i,
    /year[-\s]?to[-\s]?date\s+fees?/i,
    /\bytd\s+fees?\b/i,
  ];
  for (const re of labels) {
    const v = findMoneyNear(text, re, 200);
    if (v !== null) return Math.abs(v);
  }
  return null;
}

function extractPreviousBalance(text: string): number | null {
  const v = findMoneyNear(text, /previous\s+balance/i, 80);
  return v !== null ? Math.abs(v) : null;
}

function extractNewBalance(text: string): number | null {
  const labels: RegExp[] = [
    /new\s+balance(?:\s+total)?/i,
    /\bbalance\s+due\b/i,
    /current\s+balance/i,
  ];
  for (const re of labels) {
    const v = findMoneyNear(text, re, 80);
    if (v !== null) return Math.abs(v);
  }
  return null;
}

function extractBeginningBalance(text: string): number | null {
  const v = findMoneyNear(text, /(?:beginning|opening|starting)\s+balance/i, 80);
  return v !== null ? Math.abs(v) : null;
}

function extractEndingBalance(text: string): number | null {
  const v = findMoneyNear(text, /(?:ending|closing)\s+balance/i, 80);
  return v !== null ? Math.abs(v) : null;
}

function extractMinimumPayment(text: string): number | null {
  const labels: RegExp[] = [
    /minimum\s+payment\s+due/i,
    /minimum\s+(?:amount\s+)?(?:payment|due)/i,
    /\bminimum\s+pmt\b/i,
  ];
  for (const re of labels) {
    const v = findMoneyNear(text, re, 80);
    if (v !== null) return Math.abs(v);
  }
  return null;
}

function extractPaymentDueDate(text: string): string | null {
  const labels: RegExp[] = [
    /payment\s+due\s+date/i,
    /\bdue\s+date\b/i,
    /payment\s+due/i,
  ];
  for (const re of labels) {
    const d = findDateAfter(text, re, 60);
    if (d) return d;
  }
  return null;
}

function extractCreditLimit(text: string): number | null {
  const labels: RegExp[] = [
    /(?:total\s+)?credit\s+(?:line|limit)/i,
    /credit\s+access\s+line/i,
  ];
  for (const re of labels) {
    const v = findMoneyNear(text, re, 80);
    if (v !== null) return Math.abs(v);
  }
  return null;
}

function extractAvailableCredit(text: string): number | null {
  const v = findMoneyNear(text, /available\s+credit/i, 80);
  return v !== null ? Math.abs(v) : null;
}

// Credit-card inflows: a charge RAISES your balance (spending → money out),
// while a payment or credit LOWERS it (money in). The generic column/sign
// heuristic gets this backwards on cards that print charges as bare positive
// numbers — the balance then "grows" via green "Money In", and the spending
// category breakdown (negatives only) comes out empty. Card statements always
// label payments and credits clearly, so for credit cards we re-derive the sign
// from the payee instead of trusting the column guess.
const CC_INFLOW =
  /\b(payment|thank\s*you|auto\s*pay|autopay|refund|reversal|charge\s*back|chargeback|statement\s+credit|cash\s*back|cashback|rewards?\s+credit|credit\s+adjustment)\b/i;
// "LATE PAYMENT FEE" and "RETURNED PAYMENT" (a payment that bounced) contain
// the word "payment" but add to what is owed, so they count as money out.
const CC_NOT_INFLOW = /\bfees?\b|\breturned\s+(payment|pmt)\b|\bpayment\s+returned\b|\bnsf\b/i;
const isCardInflowPayee = (payee: string) => CC_INFLOW.test(payee) && !CC_NOT_INFLOW.test(payee);

// Re-sign credit-card transactions so charges = money out (negative) and
// payments/credits = money in (positive). Idempotent.
//
// Preferred signal: the sign AS PRINTED on the statement. Card statements print
// the two directions with opposite signs, so whichever sign the MAJORITY of rows
// carry is "charges" (spending dominates) and the minority is credits/payments —
// regardless of which convention the issuer uses (Amex prints charges positive,
// credits negative; some print the reverse). This beats the payee guess, which
// can't tell a merchant refund from a charge of the same name, and beats section
// headers, which get polluted by legal boilerplate ("...interest charges...").
//
// Falls back to the payee keyword guess only when the statement isn't
// sign-bearing (every row printed positive) or has no sign info (AI/vision/text).
function normalizeCreditCardSigns(txns: Transaction[]): Transaction[] {
  const signed = txns.filter((t) => t.stmtNeg !== undefined);
  const neg = signed.filter((t) => t.stmtNeg).length;
  const pos = signed.length - neg;
  const signBearing = neg > 0 && pos > 0;
  // Anchor on rows we can independently identify as inflows (payments, refunds,
  // statement credits) and take the sign the issuer printed on THOSE. Deciding
  // it by frequency alone — "credits are the rarer sign" — inverts every row on
  // a statement where credits happen to outnumber charges, e.g. a payoff month.
  const anchors = signed.filter((t) => isCardInflowPayee(t.payee));
  const anchorNeg = anchors.filter((t) => t.stmtNeg).length;
  const creditIsNeg = anchors.length > 0
    ? anchorNeg * 2 >= anchors.length
    : neg <= pos; // no identifiable inflow — fall back to frequency
  return txns.map((t) => {
    const mag = Math.abs(t.amount);
    const inflow = (signBearing && t.stmtNeg !== undefined)
      ? t.stmtNeg === creditIsNeg
      : isCardInflowPayee(t.payee);
    return { ...t, amount: inflow ? mag : -mag };
  });
}

// ── Build summary ─────────────────────────────────────────────────────────────

// Account details Claude returns from the AI-Vision endpoint for image-based
// PDFs (which have no extractable text for the regex detectors to read).
type VisionMeta = {
  apr?: number | null;
  newBalance?: number | null;
  minPayment?: number | null;
  institution?: string | null;
  accountType?: string | null;
  last4?: string | null;
  periodFrom?: string | null;
  periodTo?: string | null;
};

const STATEMENT_TYPES: StatementSummary["statementType"][] = [
  "savings", "checking", "credit_card", "line_of_credit", "loan", "unknown",
];

// Fold the AI-Vision account details into a summary built from empty text.
// Each field only fills in when the text-based detector came up empty, so a
// normal (text) statement is never overridden by a worse AI guess.
function applyVisionMeta(summary: StatementSummary, meta: VisionMeta | null | undefined): StatementSummary {
  if (!meta) return summary;
  // Normalize the lender name to our canonical label (e.g. "Kinecta Federal
  // Credit Union" → "Kinecta") so it groups with text-parsed months.
  const inst = meta.institution ? (extractInstitution(meta.institution) ?? meta.institution.trim()) : null;
  const type = meta.accountType && (STATEMENT_TYPES as string[]).includes(meta.accountType)
    ? (meta.accountType as StatementSummary["statementType"])
    : null;
  // Always produce a 4-digit mask: left-pad with "0" so "301" → "0301".
  // This prevents a leading-zero drop by AI Vision from creating a phantom folder.
  const raw4 = meta.last4 ? meta.last4.replace(/\D/g, "").slice(-4) : null;
  const last4 = raw4 ? raw4.padStart(4, "0") : null;
  return {
    ...summary,
    institution: summary.institution ?? inst,
    statementType: summary.statementType !== "unknown" ? summary.statementType : (type ?? summary.statementType),
    accountMask: summary.accountMask ?? (last4 || null),
    apr: summary.apr ?? (meta.apr ?? null),
    newBalance: summary.newBalance ?? (meta.newBalance ?? null),
    minimumPayment: summary.minimumPayment ?? (meta.minPayment ?? null),
    // Prefer Vision's explicit billing period over dates derived from transactions:
    // vision PDFs often have a single payment row whose date becomes period.from,
    // making every monthly statement look like the same period. Vision knows the
    // real "Statement Period" header, so use it when present.
    period: (meta.periodFrom || meta.periodTo)
      ? { from: meta.periodFrom ?? null, to: meta.periodTo ?? null }
      : summary.period,
  };
}

// The AI text/Vision endpoints return free-form JSON. Validate every row before
// it reaches buildSummary (skewed totals) or the import endpoint (a malformed
// date fails the DB insert; a non-numeric amount becomes NaN). Dates are
// normalised through parseDate so "2026-1-5" / "01/05/2026" still land; rows
// with an unparseable date, non-finite amount, or empty payee are dropped.
function sanitizeParsedTxns(raw: unknown): Transaction[] {
  if (!Array.isArray(raw)) return [];
  const out: Transaction[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as { date?: unknown; payee?: unknown; amount?: unknown };
    const date = typeof o.date === "string" ? parseDate(o.date) : null;
    if (!date) continue;
    const amount = typeof o.amount === "number" ? o.amount : Number(o.amount);
    if (!Number.isFinite(amount)) continue;
    const payee = typeof o.payee === "string" ? o.payee.trim() : "";
    if (!payee) continue;
    // A statement's "Daily ledger balances" recap leaks from the AI/vision
    // extractor as phantom transactions whose "payee" is just a date ("04/21")
    // or a bare number, with the running balance as the amount. A real
    // transaction always has a description. The row/text parsers already drop
    // these (DATES_AMOUNTS_ONLY / SKIP_ROW); apply the same guard here so the AI
    // path can't reintroduce the balance table as fake "missing" transactions.
    if (DATES_AMOUNTS_ONLY.test(payee) || SKIP_ROW.test(payee)) continue;
    // Same reason the row/text parsers drop these: an issuer bookkeeping line is
    // a bucket change inside the card, not money in or out.
    if (isIssuerBookkeepingLine(payee)) continue;
    out.push({ date, payee, amount });
  }
  return out;
}

// Send an image-based PDF to Claude's native PDF reader and return the parsed
// transactions plus the account details it identified. Shared by the manual
// "Scan with AI Vision" button and the auto/batch upload path.
async function visionExtract(file: File): Promise<{ txns: Transaction[]; meta: VisionMeta | null }> {
  const tooBig = pdfTooBigForVision(file);
  if (tooBig) throw new Error(tooBig);
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  const pdf = btoa(binary);
  const res = await fetch("/api/vision-extract-transactions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pdf }),
  });
  const json = await readJsonReply<{ transactions?: { date: string; payee: string; amount: number }[]; meta?: VisionMeta | null; error?: string }>(res);
  if (!res.ok || json.error) throw new Error(json.error ?? "AI Vision failed");
  const txns = sanitizeParsedTxns(json.transactions);
  return { txns, meta: json.meta ?? null };
}

function buildSummary(
  txns: Transaction[],
  text: string,
  fileName: string,
  typeOverride?: StatementSummary["statementType"],
): StatementSummary {
  // Drop $0.00 rows. They add nothing to reconciliation (amount matching can't
  // use them) and are almost always parse artifacts — e.g. PDF text reflow can
  // turn a sentence like "...closing date when Payments - the deadline is 8
  // p.m. ET. Other Credits $0.00" into a bogus zero-dollar transaction.
  txns = txns.filter((t) => t.amount !== 0);

  // Drop "Daily ledger balances" recap rows that leak as phantom transactions.
  // Their "payee" is a bare balance date ("01/13") or number with no merchant
  // text, and the amount is a running balance. The per-parser DATES_AMOUNTS_ONLY
  // guards miss BofA's smushed 3-column layout ("01/01 9,224.6701/07 2,146.84
  // 01/13 6,041.82"), so enforce a path-independent rule here at the one point
  // every parser funnels through: a real transaction description always contains
  // a letter — a balance date/number never does.
  txns = txns.filter((t) => /[a-z]/i.test(t.payee));

  // For credit cards the column heuristic can't be trusted (charges often print
  // as bare positives). Re-derive sign from the payee so charges = money out.
  const statementType = typeOverride ?? detectType(text);
  if (statementType === "credit_card") txns = normalizeCreditCardSigns(txns);

  const period = extractPeriod(text);
  if (!period.from && txns.length > 0) {
    const dates = txns.map(t => t.date).sort();
    period.from = dates[0];
    period.to = dates[dates.length - 1];
  }

  const totalCredits = txns.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const totalDebits = Math.abs(txns.filter(t => t.amount < 0).reduce((s, t) => s + t.amount, 0));

  const catMap = new Map<string, { total: number; count: number }>();
  for (const t of txns) {
    if (t.amount >= 0) continue;
    const cat = categorize(t.payee);
    const prev = catMap.get(cat) ?? { total: 0, count: 0 };
    catMap.set(cat, { total: prev.total + Math.abs(t.amount), count: prev.count + 1 });
  }
  const topCategories = [...catMap.entries()]
    .map(([name, v]) => ({ name, ...v }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 6);

  const topTransactions = [...txns]
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
    .slice(0, 8);

  return {
    fileName,
    statementType,
    period,
    accountHint: accountHint(text),
    accountMask: extractMask(text),
    // Filename is the most reliable signal for CSVs (they don't repeat the bank
    // name throughout the file the way PDFs do). For CSVs, only scan the first
    // few lines (metadata/header area) so payee mentions like "VENMO PAYMENT"
    // in transaction rows can't hijack the institution label.
    institution: extractInstitutionFromFileName(fileName)
      ?? (fileName.toLowerCase().endsWith(".csv")
           // CSVs don't repeat the bank name throughout, so scan only the first
           // few lines (metadata/header) — payee rows like "VENMO PAYMENT" must
           // not hijack the label.
           ? extractInstitution(text.split(/\r?\n/).slice(0, 8).join("\n"), 1)
           // PDFs: the issuer always prints in the header. Detect from there
           // first so a stray "American Express" transfer line in the
           // transaction list can't relabel a Kinecta statement.
           : extractInstitutionFromHeader(text)),
    totalCredits,
    totalDebits,
    transactions: txns,
    topCategories,
    topTransactions,
    interestCharged: extractInterestCharged(text),
    apr: extractApr(text),
    apy: extractApy(text),
    interestMethod: extractInterestMethod(text),
    fees: extractFees(text),
    ytdInterest: extractYtdInterest(text),
    ytdFees: extractYtdFees(text),
    previousBalance: extractPreviousBalance(text),
    newBalance: extractNewBalance(text),
    beginningBalance: extractBeginningBalance(text),
    endingBalance: extractEndingBalance(text),
    minimumPayment: extractMinimumPayment(text),
    paymentDueDate: extractPaymentDueDate(text),
    creditLimit: extractCreditLimit(text),
    availableCredit: extractAvailableCredit(text),
    rawText: text,
  };
}

// ── Formatters ────────────────────────────────────────────────────────────────

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string | null) {
  if (!iso) return "—";
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const TYPE_LABEL: Record<StatementSummary["statementType"], string> = {
  checking: "Checking",
  savings: "Savings",
  credit_card: "Credit Card",
  line_of_credit: "Line of Credit",
  loan: "Loan",
  unknown: "Statement",
};

// ── Component ─────────────────────────────────────────────────────────────────

type SavedStatement = {
  key: string;
  savedAt: string; // ISO timestamp
  summary: StatementSummary;
};

export function StatementAnalyzer({ mode = "personal" }: { mode?: "personal" | "business" }) {
  const [dragging, setDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocrFile, setOcrFile] = useState<File | null>(null);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const [ocrResult, setOcrResult] = useState<{ text: string; fileName: string } | null>(null);
  const [visionFile, setVisionFile] = useState<File | null>(null);
  const [aiParsing, setAiParsing] = useState(false);
  const [aiParsedResult, setAiParsedResult] = useState<{
    txns: Transaction[];
    rawText: string;
    fileName: string;
    // Account details Claude returns from the AI-Vision path. The PDF is
    // image-based so there's no text for buildSummary to detect the bank/type
    // from — these are the only signal for filing it in the right folder.
    meta?: VisionMeta | null;
  } | null>(null);
  const [autoOpenCategorize, setAutoOpenCategorize] = useState(false);
  // Per-file progress when many statements are uploaded at once (batch auto-import).
  const [batchQueue, setBatchQueue] = useState<{ name: string; status: "queued" | "working" | "done" | "error"; detail?: string }[] | null>(null);
  const [history, setHistory] = useState<SavedStatement[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [folderLabels, setFolderLabels] = useState<Record<string, string>>({});
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sbRef = useRef(createClient());
  const userIdRef = useRef<string | null>(null);

  // The currently-viewed statement is whichever one in history is active,
  // falling back to the most-recently-saved one when none is explicitly active.
  const summary: StatementSummary | null =
    history.find((h) => h.key === activeKey)?.summary ??
    history[0]?.summary ??
    null;

  // Compute the full date range across ALL statements for the same account so
  // the Reconcile panel auto-spans the whole year when 12 months are loaded.
  const accountDateRange = useMemo(() => {
    if (!summary) return null;
    const sameAccount = history.filter(h => {
      return sameAccountAs(h.summary, summary);
    });
    const froms = sameAccount.map(h => h.summary.period?.from).filter(Boolean) as string[];
    const tos   = sameAccount.map(h => h.summary.period?.to).filter(Boolean) as string[];
    if (froms.length === 0 || tos.length === 0) return null;
    return { from: [...froms].sort()[0], to: [...tos].sort().at(-1)! };
  }, [history, summary]);

  // Aggregate transactions across ALL statements for the same account, so that
  // when the Reconcile panel spans the whole year (12 months loaded) it checks
  // every month's transactions against MoneyApp — not just the one statement
  // that happens to be active (which may be an empty $0-activity month).
  const accountTransactions = useMemo(() => {
    if (!summary) return null;
    const sameAccount = history.filter(h => {
      return sameAccountAs(h.summary, summary);
    });
    if (sameAccount.length <= 1) return null; // nothing to aggregate
    // Overlapping statements repeat the same line, so a line seen in an earlier
    // statement is dropped. Within ONE statement two identical same-day charges
    // are both real: the count per statement keeps the second one (it used to
    // be dropped, so results changed with how many months were loaded).
    const seen = new Set<string>();
    const all: Transaction[] = [];
    for (const h of sameAccount) {
      const occ = new Map<string, number>();
      for (const t of h.summary.transactions) {
        const base = `${t.date}|${t.payee}|${t.amount}`;
        const n = (occ.get(base) ?? 0) + 1;
        occ.set(base, n);
        const k = `${base}#${n}`;
        if (seen.has(k)) continue;
        seen.add(k);
        all.push(t);
      }
    }
    return all;
  }, [history, summary]);

  // Summary-only amounts (interest, fees, credits/adjustments, non-itemized
  // advances) that the bank shows in the statement summary box but NOT as dated
  // line-items. The bank feed records them as real dated transactions, so they'd
  // otherwise show as false "only in app" discrepancies. We surface them so
  // Reconcile can mark the matching app rows as explained. We skip any summary
  // amount that equals an itemized transaction in the same statement (so an
  // itemized advance/payment isn't double-counted as an adjustment).
  const accountAdjustments = useMemo(() => {
    if (!summary) return null;
    const sameAccount = history.filter(h => {
      return sameAccountAs(h.summary, summary);
    });
    const LABELS: { re: RegExp; label: string }[] = [
      { re: /other credits and adjustments/i, label: "Other Credits & Adjustments" },
      { re: /interest charged/i, label: "Interest Charged" },
      { re: /fees\/deferred amounts charged/i, label: "Fees Charged" },
      { re: /advances and other debits/i, label: "Advances & Other Debits" },
    ];
    const adj: { amount: number; from: string | null; to: string | null; label: string }[] = [];
    for (const h of sameAccount) {
      const hs = h.summary;
      const text = hs.rawText || "";
      if (!text) continue;
      const itemized = new Set((hs.transactions || []).map(t => Math.abs(t.amount).toFixed(2)));
      for (const { re, label } of LABELS) {
        const amt = findMoneyNear(text, re, 80);
        if (amt == null) continue;
        const a = Math.abs(amt);
        if (a < 0.005) continue;                  // skip $0.00 lines
        if (itemized.has(a.toFixed(2))) continue; // already a dated line-item
        adj.push({ amount: a, from: hs.period?.from ?? null, to: hs.period?.to ?? null, label });
      }
    }
    return adj.length > 0 ? adj : null;
  }, [history, summary]);

  // All statements for the active account, oldest-first. Used for the
  // all-statements interest total and the "Sync to Debt page" action.
  const sameAccountSummaries = useMemo(() => {
    if (!summary) return [];
    return history
      .filter(h => {
        return sameAccountAs(h.summary, summary);
      })
      .map(h => h.summary)
      .sort((a, b) =>
        (a.period?.to ?? a.period?.from ?? "").localeCompare(b.period?.to ?? b.period?.from ?? ""));
  }, [history, summary]);

  // Interest + fees summed across every loaded statement for the account, so the
  // summary can show a full-year total alongside the active statement's figures.
  const accountInterestTotals = useMemo(() => {
    if (sameAccountSummaries.length <= 1) return null;
    let interest = 0, fees = 0, anyInterest = false, anyFees = false;
    for (const s of sameAccountSummaries) {
      if (s.interestCharged != null) { interest += s.interestCharged; anyInterest = true; }
      const f = (s.fees ?? []).reduce((sum, x) => sum + x.amount, 0);
      if (f > 0) { fees += f; anyFees = true; }
    }
    return {
      interest: anyInterest ? interest : null,
      fees: anyFees ? fees : null,
      count: sameAccountSummaries.length,
    };
  }, [sameAccountSummaries]);

  // Hydrate history — Supabase primary, localStorage fallback.
  useEffect(() => {
    let cancelled = false;
    // Drop stale localStorage schema versions.
    try { window.localStorage.removeItem("moneyapp.statement-analyzer.summary.v1"); } catch { /* ignore */ }
    try { window.localStorage.removeItem("moneyapp.statement-analyzer.summary.v2"); } catch { /* ignore */ }

    const healEntry = (e: SavedStatement): SavedStatement => {
      let summary = e.summary;
      const text = summary?.rawText;
      if (text) {
        const p = extractPeriod(text);
        if (p.from && p.to && (p.from !== summary.period?.from || p.to !== summary.period?.to)) {
          summary = { ...summary, period: p };
        }
        // Re-run detectType to fix misclassified statements (e.g. "personal loan"
        // now correctly maps to loan, savings/checking corrections from improved regex).
        const correctedType = TABULAR_EXT.test(summary.fileName ?? "")
          ? detectTabularType(text, summary.fileName)
          : detectType(text);
        if (correctedType !== summary.statementType) {
          summary = { ...summary, statementType: correctedType };
        }
        // Re-run extractMask too, so improved mask regexes back-fill statements
        // whose last-4 the old parser missed (e.g. U.S. Bank's "#### #### ####
        // 0860" headers). This re-unites maskless months into their real account
        // folder instead of leaving them in a separate "no-mask" folder. The
        // regex only ever fills a missing mask — it never overwrites one already
        // parsed — so this can't reshuffle correctly-filed statements.
        const correctedMask = extractMask(text);
        if (correctedMask && correctedMask !== summary.accountMask) {
          summary = { ...summary, accountMask: correctedMask, accountHint: `••••${correctedMask}` };
        }
      }
      const key = summaryKey(summary);
      return summary !== e.summary || key !== e.key ? { ...e, summary, key } : e;
    };

    (async () => {
      const sb = sbRef.current;
      const { data: { user } } = await sb.auth.getUser();
      if (cancelled) return;
      const uid = user?.id ?? null;
      userIdRef.current = uid;

      if (uid) {
        // One-time migration: move any localStorage statements into Supabase.
        try {
          const localRaw = window.localStorage.getItem(historyKey(mode));
          if (localRaw) {
            const localParsed = JSON.parse(localRaw) as SavedStatement[];
            if (Array.isArray(localParsed) && localParsed.length > 0) {
              const healed = localParsed.map(healEntry);
              const { error: migErr } = await sb.from("statement_history").upsert(
                healed.map(e => ({ id: e.key, user_id: uid, mode, data: e, created_at: e.savedAt })),
                { onConflict: "id,user_id,mode" }
              );
              // Keep the device copy until the account copy is saved; it used
              // to be deleted either way, losing statements on a failed save.
              if (migErr) throw migErr;
            }
            window.localStorage.removeItem(historyKey(mode));
          }
        } catch { /* ignore — Supabase load below will still run */ }

        // Load all statements from Supabase.
        const { data: rows } = await sb
          .from("statement_history")
          .select("data, created_at")
          .eq("user_id", uid)
          .eq("mode", mode)
          .order("created_at", { ascending: false });

        if (cancelled) return;

        if (rows && rows.length > 0) {
          const raw = rows.map(r => r.data as SavedStatement);
          const healed = raw.map(healEntry);

          // Re-upsert rows whose shape changed (including key changes).
          const changed = healed.filter((h, i) => JSON.stringify(h) !== JSON.stringify(raw[i]));
          if (changed.length > 0) {
            await sb.from("statement_history").upsert(
              changed.map(e => ({ id: e.key, user_id: uid, mode, data: e, created_at: e.savedAt })),
              { onConflict: "id,user_id,mode" }
            );
          }
          // When a row's key changed (e.g. type flipped from checking→savings),
          // the upsert above created a new row with the new key but left the old
          // key row alive. Those ghost rows survive deletes (which use the new key)
          // and reappear on every reload. Delete them now.
          const orphanedKeys = raw
            .filter((r, i) => healed[i].key !== r.key)
            .map(r => r.key);
          if (orphanedKeys.length > 0) {
            await sb.from("statement_history").delete()
              .in("id", orphanedKeys).eq("user_id", uid).eq("mode", mode);
          }

          // Dedup by key — multiple ghost rows can heal to the same key.
          const seen = new Set<string>();
          const deduped = healed.filter(h => {
            if (seen.has(h.key)) return false;
            seen.add(h.key);
            return true;
          });

          setHistory(deduped);
          if (deduped[0]) setActiveKey(deduped[0].key);
        }
      } else {
        // Not logged in — fall back to localStorage.
        try {
          const raw = window.localStorage.getItem(historyKey(mode));
          if (raw) {
            const parsed = JSON.parse(raw) as SavedStatement[];
            if (Array.isArray(parsed)) {
              const healed = parsed.map(healEntry);
              setHistory(healed);
              if (healed[0]) setActiveKey(healed[0].key);
            }
          }
        } catch {
          window.localStorage.removeItem(historyKey(mode));
        }
      }

      // Folder labels live in localStorage (display-only, low-stakes).
      try {
        const labelsRaw = window.localStorage.getItem(FOLDER_LABELS_KEY);
        if (labelsRaw) setFolderLabels(JSON.parse(labelsRaw) as Record<string, string>);
      } catch { /* ignore */ }
    })();

    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist the history list whenever it changes.
  useEffect(() => {
    if (history.length === 0) {
      try { window.localStorage.removeItem(historyKey(mode)); } catch { /* ignore */ }
      return;
    }
    // Try full save.
    try {
      window.localStorage.setItem(historyKey(mode), JSON.stringify(history));
      return;
    } catch { /* quota */ }
    // Strip rawText and try again — keeps the statement list alive across reloads.
    let slim = history.map((h) =>
      h.summary?.rawText ? { ...h, summary: { ...h.summary, rawText: "" } } : h
    );
    try {
      window.localStorage.setItem(historyKey(mode), JSON.stringify(slim));
      return;
    } catch { /* still too big */ }

    // When signed in, Supabase is the real store and localStorage is only a
    // redundant offline cache — so a browser-quota overflow must NOT evict the
    // in-memory list or warn about "removed" statements (nothing is lost; they
    // all reload from Supabase). Best-effort: keep as many newest rows in the
    // cache as fit, silently, then stop.
    const loggedIn = userIdRef.current != null;
    if (loggedIn) {
      let cache = slim;
      while (cache.length > 0) {
        try { window.localStorage.setItem(historyKey(mode), JSON.stringify(cache)); return; }
        catch { cache = cache.slice(0, cache.length - 1); }
      }
      try { window.localStorage.removeItem(historyKey(mode)); } catch { /* ignore */ }
      return;
    }

    // Not signed in — localStorage IS the only store, so eviction is real data
    // management. Auto-evict the oldest statements (tail of the newest-first
    // array) until the save succeeds, then sync state so in-memory matches.
    let evicted = 0;
    while (slim.length > 1) {
      slim = slim.slice(0, slim.length - 1);
      evicted++;
      try {
        window.localStorage.setItem(historyKey(mode), JSON.stringify(slim));
        setHistory(slim);
        setStorageWarning(
          `Storage full — ${evicted} oldest statement${evicted !== 1 ? "s were" : " was"} removed automatically to make room. Delete unused accounts to free up space.`
        );
        return;
      } catch { /* keep evicting */ }
    }
    // Truly can't save anything — in-memory only for this session.
    setStorageWarning("Storage is full. Delete some old statements to save new uploads across sessions.");
  }, [history]);

  const addToHistory = useCallback((s: StatementSummary) => {
    const key = summaryKey(s);
    const entry: SavedStatement = { key, savedAt: new Date().toISOString(), summary: s };
    const uid = userIdRef.current;
    if (uid) {
      // Checked: a failed save used to show the statement until the next
      // reload and then lose it without a word.
      sbRef.current.from("statement_history").upsert(
        [{ id: key, user_id: uid, mode, data: entry, created_at: entry.savedAt }],
        { onConflict: "id,user_id,mode" }
      ).then(({ error }) => {
        if (error) setStorageWarning(`Couldn't save "${s.fileName}" to your account (${error.message}). It shows now but will be gone after a reload; load it again to retry.`);
      });
    }
    setHistory((prev) => {
      const without = prev.filter((h) => h.key !== key);
      return [entry, ...without].slice(0, HISTORY_MAX);
    });
    setActiveKey(key);
  }, [mode]);

  const removeFromHistory = useCallback((key: string) => {
    const uid = userIdRef.current;
    if (uid) {
      // Delete across ALL modes for this key — a ghost stored under a different
      // mode (e.g. personal vs business migration artifact) would silently survive
      // a mode-filtered delete and reappear on every reload.
      sbRef.current.from("statement_history").delete()
        .eq("id", key).eq("user_id", uid)
        .then(({ error }) => { if (error) console.error("statement delete failed", error, key); });
    }
    setHistory((prev) => prev.filter((h) => h.key !== key));
    setActiveKey((cur) => (cur === key ? null : cur));
  }, []);

  const removeGroupFromHistory = useCallback((keys: string[]) => {
    const uid = userIdRef.current;
    if (uid) {
      sbRef.current.from("statement_history").delete()
        .in("id", keys).eq("user_id", uid)
        .then(({ error }) => { if (error) console.error("statement group delete failed", error, keys); });
    }
    const set = new Set(keys);
    setHistory((prev) => prev.filter((h) => !set.has(h.key)));
    setActiveKey((cur) => (cur && set.has(cur) ? null : cur));
  }, []);

  // `auto` = batch mode: image-based PDFs go straight to AI Vision and are filed
  // into folders automatically (no manual prompt), and failures throw so the
  // batch runner can record a per-file error instead of replacing the whole UI.
  const processFile = useCallback(async (file: File, auto = false) => {
    if (!auto) { setError(null); setOcrFile(null); setLoading(true); }
    try {
      const ext = file.name.toLowerCase();
      let txns: Transaction[] = [];
      let text = "";
      let tabular = false; // CSV / Excel: type comes from the header, not the rows

      // Detect the real file type from its content signature, not just the
      // extension. Statements are often saved without a .pdf/.csv extension
      // (Finder shows them as "Document" and the OS greys them out in the
      // picker), so route by magic bytes when the extension is missing/wrong.
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      const isPdfSig = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46; // "%PDF"
      const isZipSig = head[0] === 0x50 && head[1] === 0x4b; // "PK" → xlsx (zip container)
      const isCsvExt = ext.endsWith(".csv") || ext.endsWith(".tsv") || ext.endsWith(".txt");
      const isXlsxExt = ext.endsWith(".xlsx") || ext.endsWith(".xls");
      const isPdfExt = ext.endsWith(".pdf");

      if (isXlsxExt || (isZipSig && !isCsvExt && !isPdfExt)) {
        // Excel: read the first sheet and convert it to CSV, then reuse the
        // same column-detection + parsing path as a plain CSV upload.
        const buf = await file.arrayBuffer();
        const XLSX = await import("xlsx");
        const wb = XLSX.read(new Uint8Array(buf), { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        text = ws ? XLSX.utils.sheet_to_csv(ws) : "";
        txns = parseCSV(text);
        tabular = true;
      } else if (isPdfExt || (isPdfSig && !isCsvExt)) {
        let rows: PdfRow[] = [];
        let fullText = "";
        let browserReadFailed = false;

        try {
          const data = await extractPDFData(file);
          rows = data.rows;
          fullText = data.fullText;
        } catch {
          browserReadFailed = true;
        }

        // If browser couldn't extract enough text, this is an image-based PDF.
        if (browserReadFailed || fullText.trim().length < 100) {
          if (auto) {
            const { txns: vtx, meta } = await visionExtract(file);
            // A month with no draws or payments is a valid empty statement —
            // save it so it files in the right folder. Only fail if Vision
            // returned nothing at all (no meta either), meaning the PDF is
            // truly unreadable.
            const hasAccountInfo = meta && (meta.institution || meta.last4);
            if (vtx.length === 0 && !hasAccountInfo) {
              throw new Error("AI Vision found no transactions and could not identify the account.");
            }
            addToHistory(applyVisionMeta(buildSummary(vtx, "", file.name), meta));
            return;
          }
          // Single upload: offer the manual "Scan with AI Vision" prompt.
          setVisionFile(file);
          setOcrResult({ text: "", fileName: file.name });
          return;
        }

        text = fullText;
        try {
          const stmtCtx = resolveYearCtx(text);
          const raw = parseTransactionsFromRows(rows, stmtCtx);
          const all = raw.length > 0 ? raw : parseTransactionsFromText(text, stmtCtx);
          // Filter out balance/header rows (e.g. "Previous Balance", "New Balance")
          // that appear in loan statements and are not real transactions.
          txns = all.filter(t => !BALANCE_ROW.test(t.payee.trim()));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new Error(
            `Couldn't parse transactions from this PDF (${msg}). Try uploading the CSV export instead.`
          );
        }

        // Regex couldn't find real transactions — auto-try AI parsing before
        // showing the manual "Layout not recognized" prompt. This handles batch
        // uploads where the ocrResult prompt would be silently hidden by SummaryView.
        if (txns.length === 0) {
          // A statement can legitimately have ZERO transactions — e.g. a
          // $0-balance, no-activity month on a credit line. If we recognized
          // real statement structure (a period or any balance/limit field),
          // record it as a valid empty statement instead of dead-ending at
          // "Layout not recognized" or burning an AI call that finds nothing.
          // Only a balance that didn't move proves "no activity". Almost every
          // statement prints a period or a balance, so accepting any of those
          // filed unreadable layouts as empty months and the AI reader below
          // never got a turn.
          const emptySummary = buildSummary([], fullText, file.name);
          const prevBal = emptySummary.previousBalance;
          const newBal = emptySummary.newBalance;
          const showsNoActivity = prevBal != null && newBal != null && Math.abs(prevBal - newBal) < 0.005;
          if (showsNoActivity) {
            addToHistory(emptySummary);
            return;
          }

          const redacted = fullText
            .replace(/\b\d{9,}\b/g, "[ACCT]")
            .replace(/[X*x•]{3,}\d{3,}/g, "[ACCT]")
            .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[SSN]")
            .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g, "[PHONE]");
          if (redacted.trim().length >= 20) {
            if (!auto) setAiParsing(true);
            let autoAiSucceeded = false;
            try {
              const res = await fetch("/api/extract-transactions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: redacted }),
              });
              if (res.ok) {
                const json = await res.json();
                // The reader signs each row (negative = money out); passing that
                // on lets card statements keep it instead of re-guessing from
                // the payee, which turned refunds and fees around.
                const aiTxns = sanitizeParsedTxns(json.transactions).map((t) => ({ ...t, stmtNeg: t.amount < 0 }));
                if (aiTxns.length > 0) {
                  addToHistory(buildSummary(aiTxns, fullText, file.name));
                  autoAiSucceeded = true;
                }
              }
            } catch {
              // Network error — fall through to manual prompt / vision
            } finally {
              if (!auto) setAiParsing(false);
            }
            if (autoAiSucceeded) return;
          }
          // Text AI couldn't parse it. In batch mode try AI Vision as a last
          // resort; for a single upload, offer the manual prompt.
          if (auto) {
            const { txns: vtx, meta } = await visionExtract(file);
            if (vtx.length === 0) throw new Error("No transactions found (text + AI Vision).");
            addToHistory(applyVisionMeta(buildSummary(vtx, "", file.name), meta));
            return;
          }
          setVisionFile(file);
          setOcrResult({ text: fullText, fileName: file.name });
          return;
        }
      } else {
        // Default: treat as CSV / delimited text — covers .csv and any
        // extension-less plain-text export.
        text = await file.text();
        txns = parseCSV(text);
        tabular = true;
      }

      if (txns.length === 0) {
        throw new Error(
          "No transactions found. If this is a PDF, try downloading the CSV export from your bank instead — it's more reliably structured."
        );
      }

      addToHistory(buildSummary(txns, text, file.name, tabular ? detectTabularType(text, file.name) : undefined));
    } catch (e) {
      if (auto) throw e;
      setError(e instanceof Error ? e.message : "Something went wrong parsing the file.");
    } finally {
      if (!auto) setLoading(false);
    }
  }, [addToHistory]);

  // Batch auto-import: run every selected file through the pipeline (image-based
  // PDFs are sent to AI Vision automatically) and file each into its folder,
  // showing per-file progress so nothing fails silently.
  const processBatch = useCallback(async (files: File[]) => {
    setError(null);
    setBatchQueue(files.map((f) => ({ name: f.name, status: "queued" as const })));
    for (let i = 0; i < files.length; i++) {
      setBatchQueue((q) => q?.map((it, idx) => (idx === i ? { ...it, status: "working" } : it)) ?? q);
      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await processFile(files[i], true);
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e instanceof Error ? e : new Error("Failed");
        }
      }
      if (lastErr) {
        setBatchQueue((q) => q?.map((it, idx) => (idx === i ? { ...it, status: "error", detail: lastErr!.message } : it)) ?? q);
      } else {
        setBatchQueue((q) => q?.map((it, idx) => (idx === i ? { ...it, status: "done" } : it)) ?? q);
      }
    }
  }, [processFile]);

  // In-browser OCR fallback — renders PDF pages to canvas, reads text with Tesseract.
  // Nothing leaves your device.
  const tryOcr = useCallback(async (file: File) => {
    setOcrFile(null);
    setVisionFile(file); // keep file reference for vision fallback
    setError(null);
    setOcrProgress(0);
    try {
      const pdfjsLib = await import("pdfjs-dist");
      if (pdfjsLib.GlobalWorkerOptions) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      }
      const { createWorker } = await import("tesseract.js");

      const worker = await createWorker("eng", 1, {
        logger: (m: { status: string; progress: number }) => {
          if (m.status === "recognizing text") {
            setOcrProgress(Math.round(m.progress * 100));
          }
        },
      });

      const buf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
      let allText = "";

      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 3 }); // 3× scale for better OCR accuracy on faint/low-DPI scans
        const canvas = document.createElement("canvas");
        canvas.width = vp.width;
        canvas.height = vp.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) continue;
        // White background so Tesseract doesn't interpret transparent pixels as black
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
        const { data: { text } } = await worker.recognize(canvas);
        allText += text + "\n";
        setOcrProgress(Math.round((p / pdf.numPages) * 100));
      }

      await worker.terminate();

      // Derive the statement year context from the OCR'd text so a prior-year or
      // Dec→Jan statement assigns each yearless row to the correct calendar year.
      const ocrCtx = resolveYearCtx(allText);
      const rawTxns = parseTransactionsFromText(allText, ocrCtx);
      // Filter out balance/header rows that slip through (e.g. "Previous Balance", "New Balance")
      const txns = rawTxns.filter(t => !BALANCE_ROW.test(t.payee.trim()));

      if (txns.length === 0) {
        // Regex parser couldn't handle this layout — store text and offer AI parsing.
        setOcrResult({ text: allText, fileName: file.name });
      } else {
        addToHistory(buildSummary(txns, allText, file.name));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "OCR failed.");
    } finally {
      setOcrProgress(null);
    }
  }, [addToHistory]);

  // AI-powered text parser — used when OCR extracts text but the regex parser
  // can't recognize the layout (e.g. loan payment history tables).
  // Only the redacted plain text is sent — the PDF never leaves the device.
  const parseWithAi = useCallback(async (rawText: string, fileName: string): Promise<void> => {
    setAiParsing(true);
    setError(null);
    // Redact sensitive patterns before sending (keep dates with slashes, dollar amounts, text)
    const redacted = rawText
      .replace(/\b\d{9,}\b/g, "[ACCT]")
      .replace(/[X*x•]{3,}\d{3,}/g, "[ACCT]")
      .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[SSN]")
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g, "[PHONE]");
    if (redacted.trim().length < 20) {
      setAiParsing(false);
      setError(
        `Only ${redacted.trim().length} characters were extracted from this PDF — not enough to parse. ` +
        `Try downloading a CSV export from Kinecta's website instead.`
      );
      return;
    }
    try {
      const res = await fetch("/api/extract-transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: redacted }),
      });
      const json = await readJsonReply<{ transactions?: unknown; error?: string }>(res);
      if (!res.ok || json.error) throw new Error(json.error ?? "AI parsing failed");
      const txns = sanitizeParsedTxns(json.transactions);
      if (txns.length === 0) throw new Error("AI couldn't find any transactions in this statement.");
      setAiParsedResult({ txns, rawText, fileName });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setAiParsing(false);
    }
  }, [addToHistory]);

  // Send the raw PDF to Claude for native PDF reading.
  // Used when pdfjs text extraction and OCR both fail (e.g. Kinecta image-based PDFs).
  const parseWithVision = useCallback(async (file: File): Promise<void> => {
    setAiParsing(true);
    setError(null);
    try {
      const { txns, meta } = await visionExtract(file);
      if (txns.length === 0) throw new Error("AI couldn't find any transactions in this statement.");
      setAiParsedResult({ txns, rawText: "", fileName: file.name, meta });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setAiParsing(false);
    }
  }, []);

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const files = Array.from(e.dataTransfer.files);
      // Many files at once → auto-import them all into folders; one file keeps the
      // careful single-upload flow (manual AI-Vision prompt for scanned PDFs).
      if (files.length > 1) await processBatch(files);
      else for (const file of files) await processFile(file);
    },
    [processFile, processBatch]
  );

  const onFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = "";
      if (files.length > 1) await processBatch(files);
      else for (const file of files) await processFile(file);
    },
    [processFile, processBatch]
  );

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="flex min-h-[560px]">

        {/* ── LEFT SIDEBAR: account navigation ── */}
        <div className="w-72 shrink-0 border-r border-border flex flex-col bg-surface/30">
          {/* Sidebar header */}
          <div className="px-4 py-3 border-b border-border flex items-center justify-between shrink-0">
            <span className="text-[11px] font-semibold text-faint uppercase tracking-wide">
              {history.length > 0 ? `Accounts` : "No statements yet"}
            </span>
            <button
              onClick={() => inputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-green-600 hover:bg-green-700 text-white text-[11px] font-semibold transition-colors"
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
              </svg>
              Upload
            </button>
            <input ref={inputRef} type="file" multiple className="hidden" onChange={onFileChange} />
          </div>

          {/* Account folders — scrollable */}
          <div className="flex-1 overflow-y-auto">
            {history.length > 0 ? (
              <AccountFolders
                history={history}
                activeKey={summary ? summaryKey(summary) : null}
                onPick={(k) => setActiveKey(k)}
                onRemove={removeFromHistory}
                onRemoveGroup={removeGroupFromHistory}
              />
            ) : (
              <div className="p-5 text-center">
                <svg className="w-8 h-8 mx-auto text-faint mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <p className="text-xs text-faint">Upload a statement to get started</p>
              </div>
            )}
          </div>

          {/* Delete active statement — tucked at the bottom of the sidebar */}
          {summary && (
            <div className="px-4 py-3 border-t border-border shrink-0">
              <button
                onClick={() => { if (activeKey) removeFromHistory(activeKey); setError(null); }}
                className="w-full text-xs text-muted hover:text-neg transition-colors text-left"
                title="Delete only the statement shown here — others are kept"
              >
                Delete this statement
              </button>
            </div>
          )}
        </div>

        {/* ── RIGHT CONTENT: statement view ── */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Storage-full warning */}
          {storageWarning && (
            <div className="mx-5 mt-3 flex items-start gap-2 px-3 py-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 shrink-0">
              <svg className="w-3.5 h-3.5 mt-0.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              <span className="flex-1">{storageWarning}</span>
              <button onClick={() => setStorageWarning(null)} className="text-amber-800/60 hover:text-amber-800 ml-1">✕</button>
            </div>
          )}

          {/* Drop zone — shown when no statement is active */}
          {!summary && !loading && (
            <div className="flex-1 flex items-center justify-center p-8">
              <div
                onDrop={onDrop}
                onDragOver={e => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onClick={() => inputRef.current?.click()}
                className={`w-full max-w-sm border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors select-none ${
                  dragging ? "border-green-400 bg-pos/10" : "border-border hover:border-ring hover:bg-surface"
                }`}
              >
                <div className="w-12 h-12 mx-auto rounded-xl bg-surface flex items-center justify-center mb-3">
                  <svg className="w-6 h-6 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
                <p className="text-sm font-medium text-foreground">Drop your statement here</p>
                <p className="text-xs text-faint mt-1">PDF, CSV, or Excel</p>
                <div className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 bg-surface rounded-lg">
                  <svg className="w-3.5 h-3.5 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                  <span className="text-xs text-muted font-medium">Stays on your device</span>
                </div>
              </div>
            </div>
          )}

      {/* Fallback prompts + errors. Rendered OUTSIDE the !summary drop-zone so an
          image-based PDF (which routes to OCR / AI Vision) or a parse error still
          surfaces when statements are already on screen — otherwise the upload
          silently does nothing. */}
      {(ocrFile || ocrProgress !== null || ocrResult || aiParsing || aiParsedResult || error || batchQueue) && (
        <div className="px-5 pb-5">
          {/* Batch auto-import progress — one row per uploaded file */}
          {batchQueue && (
            <div className="mt-3 px-4 py-3 bg-surface border border-border rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-foreground">
                  {batchQueue.every((b) => b.status === "done" || b.status === "error")
                    ? `Imported ${batchQueue.filter((b) => b.status === "done").length} of ${batchQueue.length} statements`
                    : `Importing ${batchQueue.length} statements…`}
                </p>
                {batchQueue.every((b) => b.status === "done" || b.status === "error") && (
                  <button onClick={() => setBatchQueue(null)} className="text-xs text-muted hover:text-foreground">
                    Dismiss
                  </button>
                )}
              </div>
              <div className="rounded-lg border border-border overflow-hidden bg-card divide-y divide-border max-h-64 overflow-y-auto">
                {batchQueue.map((b, i) => (
                  <div key={i} className="px-3 py-1.5 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="truncate text-foreground">{b.name}</span>
                      <span className={`shrink-0 ${b.status === "done" ? "text-pos" : b.status === "error" ? "text-neg" : "text-muted"}`}>
                        {b.status === "queued" ? "Queued" : b.status === "working" ? "Reading…" : b.status === "done" ? "✓ Filed" : "✗ Failed"}
                      </span>
                    </div>
                    {b.status === "error" && b.detail && (
                      <p className="mt-0.5 text-neg/70 text-[10px] leading-tight">{b.detail}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* In-browser OCR fallback — nothing leaves the device */}
          {ocrFile && ocrProgress === null && (
            <div className="mt-3 px-4 py-4 bg-surface border border-border rounded-xl space-y-2">
              <div className="flex items-center gap-2">
                <svg className="w-4 h-4 text-muted shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
                <p className="text-sm font-semibold text-foreground">Browser can&apos;t read the text in this PDF</p>
              </div>
              <p className="text-xs text-muted">
                Use OCR to scan the page visually — runs entirely in your browser.
                Nothing leaves your device. Takes 20–60 seconds depending on page count.
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() => tryOcr(ocrFile)}
                  className="px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold transition-colors"
                >
                  Scan with OCR — stays on device
                </button>
                <button
                  onClick={() => setOcrFile(null)}
                  className="text-xs text-muted hover:text-foreground"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* OCR progress bar */}
          {ocrProgress !== null && (
            <div className="mt-3 px-4 py-4 bg-surface border border-border rounded-xl space-y-2">
              <p className="text-xs font-semibold text-foreground">Scanning with OCR…</p>
              <div className="h-2 bg-surface rounded-full overflow-hidden">
                <div
                  className="h-full bg-green-500 rounded-full transition-all duration-300"
                  style={{ width: `${ocrProgress}%` }}
                />
              </div>
              <p className="text-xs text-muted">{ocrProgress}% — running in your browser</p>
            </div>
          )}

          {/* PDF text or OCR extracted — offer AI parsing */}
          {ocrResult && !aiParsing && (
            <div className="mt-3 px-4 py-4 bg-surface border border-border rounded-xl space-y-2">
              {ocrResult.text.trim().length >= 20 ? (
                <>
                  <p className="text-sm font-semibold text-foreground">Layout not recognized — let AI read it</p>
                  <p className="text-xs text-muted">
                    Text was extracted but the automatic parser couldn&apos;t read the layout.
                    Claude can read it instead — sensitive patterns are stripped before anything is sent.
                  </p>
                  <button
                    onClick={() => parseWithAi(ocrResult.text, ocrResult.fileName)}
                    className="mt-1 px-4 py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold transition-colors"
                  >
                    Parse with AI →
                  </button>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-foreground">No text found — try AI Vision</p>
                  <p className="text-xs text-muted">
                    This PDF appears to be image-based (no embedded text). Claude can read it
                    visually — pages are sent as images and analyzed directly.
                  </p>
                  <button
                    onClick={() => {
                      const file = ocrFile ?? visionFile;
                      if (file) parseWithVision(file);
                    }}
                    className="mt-1 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                  >
                    Scan with AI Vision →
                  </button>
                </>
              )}
            </div>
          )}

          {aiParsing && (
            <div className="mt-3 px-4 py-4 bg-surface border border-border rounded-xl flex items-center gap-3">
              <div className="w-5 h-5 border-2 border-border border-t-green-500 rounded-full animate-spin shrink-0" />
              <p className="text-xs text-muted">Claude is reading the statement…</p>
            </div>
          )}

          {/* AI parsed — show confirmation before adding to analysis */}
          {aiParsedResult && (
            <div className="mt-3 px-4 py-4 bg-pos/10 border border-pos/30 rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-pos">
                  AI found {aiParsedResult.txns.length} transaction{aiParsedResult.txns.length !== 1 ? "s" : ""}
                </p>
                <button
                  onClick={() => { setAiParsedResult(null); }}
                  className="text-xs text-pos hover:text-pos"
                >
                  Cancel
                </button>
              </div>
              <div className="rounded-lg border border-pos/30 overflow-hidden bg-card divide-y divide-green-50">
                {aiParsedResult.txns.map((t, i) => (
                  <div key={i} className="flex items-center justify-between px-3 py-2 text-xs">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="text-faint shrink-0 w-14">
                        {new Date(t.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                      <span className="text-foreground truncate font-medium">{t.payee}</span>
                    </div>
                    <span className={`font-semibold shrink-0 ml-3 ${t.amount >= 0 ? "text-pos" : "text-foreground"}`}>
                      {t.amount >= 0 ? "+" : "−"}${Math.abs(t.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                ))}
              </div>
              <button
                onClick={() => {
                  const { txns, rawText, fileName, meta } = aiParsedResult;
                  setAiParsedResult(null);
                  setOcrResult(null);
                  setAutoOpenCategorize(true);
                  // Fold in the AI-Vision account details so an image-based PDF
                  // (no text → blank institution/type) still files in the right
                  // folder instead of a generic unnamed bucket.
                  addToHistory(applyVisionMeta(buildSummary(txns, rawText, fileName), meta));
                }}
                className="w-full py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors"
              >
                Use these transactions →
              </button>
            </div>
          )}

          {error && (
            <div className="mt-3 px-4 py-3 bg-neg/10 border border-neg/30 rounded-xl text-sm text-neg">
              {error}
            </div>
          )}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="p-10 flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-border border-t-green-500 rounded-full animate-spin" />
          <p className="text-sm text-muted">Analyzing your statement…</p>
        </div>
      )}

      {/* Results */}
      {summary && <SummaryView
        summary={summary}
        mode={mode}
        folderLabel={folderLabels[accountGroupKey({ mask: summary.accountMask, label: summary.institution, statementType: summary.statementType })] ?? null}
        accountDateRange={accountDateRange}
        accountTransactions={accountTransactions}
        accountAdjustments={accountAdjustments}
        accountInterestTotals={accountInterestTotals}
        accountStatements={sameAccountSummaries}
        autoOpenCategorize={autoOpenCategorize}
        onCategorizeOpened={() => setAutoOpenCategorize(false)}
      />}
        </div>{/* end right panel */}
      </div>{/* end flex row */}
    </div>
  );
}

// Pushes a set of same-account statements to the Debt page: updates the matching
// debt account (balance / APR / min-payment from the newest statement) and logs a
// balance + interest history snapshot per statement. The apply-statement endpoint
// dedupes history by account+date, so re-syncing is safe (no duplicate rows).
function DebtSync({ statements }: { statements: StatementSummary[] }) {
  const supabase = useMemo(() => createClient(), []);
  const [accounts, setAccounts] = useState<{ id: string; name: string }[]>([]);
  const [debtId, setDebtId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const institution = statements.find((s) => s.institution)?.institution ?? null;
  const mask = statements.find((s) => s.accountMask)?.accountMask ?? null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("debt_accounts")
        .select("id, name")
        .order("name", { ascending: true });
      if (cancelled) return;
      const list = (data ?? []).map((r) => ({ id: String(r.id), name: String(r.name ?? "") }));
      setAccounts(list);
      // Pre-select a debt account whose name matches the institution or mask.
      const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
      const inst = institution ? norm(institution) : "";
      // The last-4 decides first. The bank name alone only picks when exactly
      // one debt has it: with "Citi 4861" and "Citi 5426" it used to pick the
      // first alphabetically for a 5426 statement, and Sync overwrote the
      // other card's balance and APR.
      const byMask = mask !== null ? list.filter((a) => a.name.includes(mask)) : [];
      const byInst = inst ? list.filter((a) => norm(a.name).includes(inst)) : [];
      const guess = byMask.length === 1
        ? byMask[0]
        : byMask.length > 1
          ? (byMask.filter((a) => inst && norm(a.name).includes(inst)).length === 1
            ? byMask.find((a) => inst && norm(a.name).includes(inst))
            : undefined)
          : byInst.length === 1 ? byInst[0] : undefined;
      if (guess) setDebtId(guess.id);
    })();
    return () => { cancelled = true; };
  }, [supabase, institution, mask]);

  async function sync() {
    if (!debtId) return;
    setBusy(true);
    setMsg(null);
    try {
      let ok = 0, failed = 0;
      for (let i = 0; i < statements.length; i++) {
        const s = statements[i]; // already sorted oldest -> newest
        const isNewest = i === statements.length - 1;
        const statementDate = s.period?.to ?? s.period?.from;
        if (!statementDate) { failed++; continue; }
        const payments = findMoneyNear(s.rawText ?? "", /\bPayments\b/i, 80);
        const body: Record<string, unknown> = {
          log_history: s.newBalance != null,
          statement_date: statementDate,
          skip_account_update: !isNewest,
          // Clear any mismatched-date rows for this month before writing the
          // clean month-end row (removes leftovers from the older uploader).
          ...(s.period?.from && s.period?.to && { clear_period_from: s.period.from, clear_period_to: s.period.to }),
          ...(s.newBalance != null && { balance: s.newBalance }),
          ...(s.interestCharged != null && { interest_charged: s.interestCharged }),
          ...(payments != null && payments > 0 && { payment_made_override: payments }),
          ...(isNewest && s.apr != null && { interest_rate: s.apr }),
          ...(isNewest && s.minimumPayment != null && { min_monthly_payment: s.minimumPayment }),
          ...(isNewest && s.ytdInterest != null && { interest_ytd: s.ytdInterest }),
        };
        const res = await fetch(`/api/debt/${debtId}/apply-statement`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (res.ok) ok++; else failed++;
      }
      setDone(true);
      setMsg(`Updated the Debt page: ${ok} statement${ok === 1 ? "" : "s"} synced${failed ? `, ${failed} skipped` : ""}.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="px-5 py-4 border-t border-border">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-semibold text-muted uppercase tracking-wide mr-auto">Sync to Debt page</p>
        {done && debtId && (
          <a href={`/personal/debt/${debtId}`} target="_blank" rel="noopener noreferrer" className="text-xs text-pos underline">
            Open Debt account →
          </a>
        )}
      </div>
      <p className="text-xs text-faint mt-1">
        Updates the debt account&apos;s balance, APR and minimum payment (from the newest statement) and logs a balance + interest history point for each of these {statements.length} statement{statements.length === 1 ? "" : "s"}. Safe to re-run.
      </p>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <select
          value={debtId}
          onChange={(e) => { setDebtId(e.target.value); setDone(false); setMsg(null); }}
          disabled={busy || accounts.length === 0}
          className="px-2 py-1.5 rounded-lg bg-surface text-foreground text-xs font-medium disabled:opacity-40 cursor-pointer max-w-[240px]"
        >
          <option value="">{accounts.length === 0 ? "No debt accounts found" : "Choose debt account…"}</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <button
          onClick={() => sync()}
          disabled={busy || !debtId}
          className="px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold disabled:opacity-40 transition-colors"
        >
          {busy ? "Syncing…" : "Sync to Debt page"}
        </button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
        <a href="/personal/debt" target="_blank" rel="noopener noreferrer" className="ml-auto text-xs text-faint hover:text-muted underline">
          Manage accounts →
        </a>
      </div>
    </div>
  );
}

// ── Results view ──────────────────────────────────────────────────────────────

function SummaryView({ summary: s, mode = "personal", folderLabel = null, accountDateRange, accountTransactions, accountAdjustments, accountInterestTotals, accountStatements, autoOpenCategorize, onCategorizeOpened }: { summary: StatementSummary; mode?: "personal" | "business"; folderLabel?: string | null; accountDateRange?: { from: string; to: string } | null; accountTransactions?: Transaction[] | null; accountAdjustments?: { amount: number; from: string | null; to: string | null; label: string }[] | null; accountInterestTotals?: { interest: number | null; fees: number | null; count: number } | null; accountStatements?: StatementSummary[]; autoOpenCategorize?: boolean; onCategorizeOpened?: () => void }) {
  const [catOpen, setCatOpen] = useState(false);
  const net = s.totalCredits - s.totalDebits;

  // Build a human-readable label. Prefer the user's custom folder name if set,
  // otherwise fall back to the auto-detected institution + type + mask.
  const accountLabel = folderLabel ?? [
    s.institution,
    TYPE_LABEL[s.statementType],
    s.accountMask ? `••••${s.accountMask}` : null,
  ].filter(Boolean).join(" ");
  const periodLabel = (s.period.from || s.period.to)
    ? `${fmtDate(s.period.from)} – ${fmtDate(s.period.to)}`
    : null;

  return (
    <div className="divide-y divide-border">
      <div className="px-5 py-3 flex items-center gap-3 bg-surface/40 flex-wrap">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-foreground">{accountLabel}</span>
            <span className="px-2 py-0.5 bg-surface border border-border rounded-full text-[10px] font-medium text-muted">
              {TYPE_LABEL[s.statementType]}
            </span>
            {s.accountHint && (
              <span className="text-[10px] text-faint">{s.accountHint}</span>
            )}
          </div>
          {periodLabel && (
            <p className="text-xs text-faint mt-0.5">{periodLabel} · {s.transactions.length} transactions</p>
          )}
        </div>
      </div>

      {/* No-activity statements (e.g. a $0-balance month) parse fine but have
          nothing to import — say so explicitly instead of showing empty tables. */}
      {s.transactions.length === 0 && (
        <div className="px-5 py-3 text-xs text-muted bg-surface/50">
          No transactions this period — this statement shows no account activity.
        </div>
      )}

      {/* Cash flow tiles */}
      <div className="grid grid-cols-3 divide-x divide-border">
        <StatCell label="Money In" value={`$${fmt(s.totalCredits)}`} color="text-pos" />
        <StatCell label="Money Out" value={`$${fmt(s.totalDebits)}`} color="text-foreground" />
        <StatCell
          label="Net"
          value={`${net >= 0 ? "+" : "−"}$${fmt(Math.abs(net))}`}
          color={net >= 0 ? "text-pos" : "text-neg"}
        />
      </div>

      {/* Reconcile against MoneyApp data — shown first so it's the primary action */}
      <StatementReconcile
        key={`recon::${summaryKey(s)}`}
        mode={mode}
        input={{
          accountMask: s.accountMask,
          period: s.period,
          fullAccountDateRange: accountDateRange ?? undefined,
          transactions: accountTransactions ?? s.transactions,
          summaryAdjustments: accountAdjustments ?? undefined,
          fileName: s.fileName,
          institution: s.institution,
          statementType: s.statementType,
        }}
      />

      {/* Statement details — hero numbers + key-value list */}
      {(s.previousBalance !== null || s.newBalance !== null || s.beginningBalance !== null ||
        s.endingBalance !== null || s.minimumPayment !== null || s.paymentDueDate !== null ||
        s.creditLimit !== null || s.availableCredit !== null || s.interestCharged !== null ||
        s.apr !== null || s.apy !== null || s.ytdInterest !== null || s.ytdFees !== null ||
        s.fees.length > 0) && (
        <div className="px-5 py-4 space-y-4">
          {/* Hero row: current balance + due date/payment */}
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint mb-1">
                {s.newBalance !== null ? "New Balance" : s.endingBalance !== null ? "Ending Balance" : "Balance"}
              </p>
              <p className="text-3xl font-bold text-foreground tabular-nums">
                ${fmt(s.newBalance ?? s.endingBalance ?? s.beginningBalance ?? 0)}
              </p>
              {s.previousBalance !== null && (
                <p className="text-xs text-faint mt-0.5">
                  prev ${fmt(s.previousBalance)}
                </p>
              )}
            </div>
            {(s.paymentDueDate || s.minimumPayment !== null) && (
              <div className="text-right shrink-0">
                {s.paymentDueDate && (
                  <>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-faint mb-1">Due</p>
                    <p className="text-lg font-bold text-warn">{fmtDate(s.paymentDueDate)}</p>
                  </>
                )}
                {s.minimumPayment !== null && (
                  <p className="text-xs text-warn mt-0.5">min ${fmt(s.minimumPayment)}</p>
                )}
              </div>
            )}
          </div>

          {/* Key-value detail list */}
          {(() => {
            const rows: { label: string; value: string; color?: string; indent?: boolean }[] = [];
            if (s.creditLimit !== null) rows.push({ label: "Credit limit", value: `$${fmt(s.creditLimit)}` });
            if (s.availableCredit !== null) rows.push({ label: "Available credit", value: `$${fmt(s.availableCredit)}`, color: "text-pos" });
            if (s.apr !== null) rows.push({ label: "APR", value: `${s.apr.toFixed(2)}%` });
            if (s.apy !== null) rows.push({ label: "APY", value: `${s.apy.toFixed(2)}%`, color: "text-pos" });
            if (s.interestCharged !== null) rows.push({ label: "Interest this period", value: `$${fmt(s.interestCharged)}`, color: "text-neg" });
            const totalFees = s.fees.reduce((sum, f) => sum + f.amount, 0);
            if (totalFees > 0) rows.push({ label: "Fees this period", value: `$${fmt(totalFees)}`, color: "text-neg" });
            s.fees.forEach(f => rows.push({ label: f.name, value: `$${fmt(f.amount)}`, color: "text-neg", indent: true }));
            if (s.ytdInterest !== null) rows.push({ label: "YTD interest", value: `$${fmt(s.ytdInterest)}`, color: "text-neg" });
            if (s.ytdFees !== null) rows.push({ label: "YTD fees", value: `$${fmt(s.ytdFees)}`, color: "text-neg" });
            if (s.interestMethod) rows.push({ label: "Calc method", value: s.interestMethod });
            if (rows.length === 0) return null;
            return (
              <div className="rounded-xl border border-border overflow-hidden divide-y divide-border">
                {rows.map((r) => (
                  <div key={r.label} className={`flex items-center justify-between px-3 py-2 text-xs ${r.indent ? "bg-surface/40" : ""}`}>
                    <span className={`${r.indent ? "text-faint pl-3" : "text-muted"}`}>{r.indent ? `↳ ${r.label}` : r.label}</span>
                    <span className={`font-semibold tabular-nums ${r.color ?? "text-foreground"}`}>{r.value}</span>
                  </div>
                ))}
              </div>
            );
          })()}

          {/* All-statements running total */}
          {accountInterestTotals && (accountInterestTotals.interest !== null || accountInterestTotals.fees !== null) && (
            <p className="text-[11px] text-faint">
              Across all {accountInterestTotals.count} statements:
              {accountInterestTotals.interest !== null && <> Interest <span className="font-semibold text-neg">${fmt(accountInterestTotals.interest)}</span></>}
              {accountInterestTotals.fees !== null && <> · Fees <span className="font-semibold text-neg">${fmt(accountInterestTotals.fees)}</span></>}
            </p>
          )}
        </div>
      )}

      {/* Spending by category — collapsible */}
      {s.topCategories.length > 0 && (
        <div className="px-5 py-3 border-t border-border">
          <button
            onClick={() => setCatOpen((v) => !v)}
            className="w-full flex items-center justify-between text-left"
          >
            <span className="text-xs font-semibold text-muted uppercase tracking-wide">
              Top Spending
            </span>
            <span className="text-[10px] text-faint flex items-center gap-1">
              {s.topCategories.length} categories
              <svg className={`w-3 h-3 transition-transform ${catOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
            </span>
          </button>
          {catOpen && (
            <div className="space-y-2.5 mt-3">
              {s.topCategories.map(cat => {
                const pct = s.totalDebits > 0 ? (cat.total / s.totalDebits) * 100 : 0;
                return (
                  <div key={cat.name}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-foreground">{cat.name}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-faint">{cat.count}×</span>
                        <span className="text-xs font-semibold text-foreground">${fmt(cat.total)}</span>
                      </div>
                    </div>
                    <div className="h-1 bg-surface rounded-full overflow-hidden">
                      <div className="h-full bg-green-500 rounded-full" style={{ width: `${Math.min(pct, 100)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Push balance / interest / min-payment + history to the Debt page */}
      {mode === "personal" && accountStatements && accountStatements.length > 0 &&
        s.statementType !== "checking" && s.statementType !== "savings" && (
        <DebtSync key={`debt::${summaryKey(s)}`} statements={accountStatements} />
      )}

      {/* Categorize transactions with AI — personal only (business uses the bank feed) */}
      {mode === "personal" && <StatementCategorize key={`cat::${summaryKey(s)}`} storageKey={summaryKey(s)} transactions={s.transactions} institution={s.institution ?? undefined} accountMask={s.accountMask} autoOpen={autoOpenCategorize} onOpened={onCategorizeOpened} />}
    </div>
  );
}

function FolderIcon() {
  return (
    <svg className="w-4 h-4 text-warn shrink-0" fill="currentColor" viewBox="0 0 20 20">
      <path d="M2 6a2 2 0 012-2h3.6l1.2 1.5H16a2 2 0 012 2V14a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" />
    </svg>
  );
}

// Saved statements grouped into per-account folders. Each folder expands to show
// that account's statements plus its reconciliation history (read from the
// reconciliation_runs table): when it was checked and what was matched/missing.
function AccountFolders({
  history,
  activeKey,
  onPick,
  onRemove,
  onRemoveGroup,
}: {
  history: SavedStatement[];
  activeKey: string | null;
  onPick: (key: string) => void;
  onRemove: (key: string) => void;
  onRemoveGroup: (keys: string[]) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [runs, setRuns] = useState<ReconRun[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(FOLDER_LABELS_KEY);
      if (raw) setLabels(JSON.parse(raw) as Record<string, string>);
    } catch { /* ignore */ }
  }, []);

  function startEdit(key: string, current: string) {
    setDraft(current);
    setEditingKey(key);
  }
  function saveLabel(key: string) {
    const name = draft.trim();
    setLabels((prev) => {
      const next = { ...prev };
      if (name) next[key] = name; else delete next[key];
      try { window.localStorage.setItem(FOLDER_LABELS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
    setEditingKey(null);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from("reconciliation_runs")
        .select(
          "account_key, account_label, account_mask, statement_from, statement_to, statement_file, matched_count, mismatch_count, missing_count, only_in_app_count, details, reconciled_at",
        )
        .order("reconciled_at", { ascending: false })
        .limit(500);
      if (!cancelled) setRuns((data as ReconRun[] | null) ?? []);
    })();
    return () => { cancelled = true; };
  }, [supabase]);

  const groups = useMemo(() => {
    // A monthly statement's account mask is only as reliable as the parser's
    // regex on that month's PDF layout — some months it finds the last-4, some
    // months it misses it (or detects a different type). Grouping naively by
    // mask-or-type then splits ONE real account across two folders: a "••••9380"
    // folder for the months where the mask parsed and a "Bank Statement" folder
    // for the months where it didn't. So first learn each institution's
    // canonical mask: if every masked statement for that bank shares a single
    // last-4, treat that as the account's mask and let the months where it was
    // missed inherit it — re-uniting them into one folder.
    // Even when a month DOES parse a last-4, the parser can latch onto the wrong
    // 4 digits on an odd statement layout (a member number, a fragment, etc.),
    // splitting one real account into a stray second folder (e.g. Kinecta LOC
    // shows ••••0301 on 5 months but ••••3163 on one). So within each
    // institution+type, if a single mask clearly dominates (parsed on 2+ months)
    // and another appears on just one, treat the lone one as a misread and fold
    // it into the dominant mask. We require a unique dominant and only fold
    // count-of-one strays — a mask seen on 2+ months is left alone as a likely
    // genuine second account (e.g. the two US Bank cards).
    const bucketKey = (inst: string, type: string | null | undefined) =>
      `${inst}::${type ?? "unknown"}`;
    const maskCounts = new Map<string, Map<string, number>>();
    for (const h of history) {
      const s = h.summary;
      if (!s.accountMask || !s.institution) continue;
      const bk = bucketKey(s.institution.trim().toLowerCase(), s.statementType);
      const counts = maskCounts.get(bk) ?? new Map<string, number>();
      counts.set(s.accountMask, (counts.get(s.accountMask) ?? 0) + 1);
      maskCounts.set(bk, counts);
    }
    const maskRemap = new Map<string, Map<string, string>>(); // bucket -> stray -> dominant
    for (const [bk, counts] of maskCounts) {
      if (counts.size <= 1) continue;
      let maxCount = 0;
      let dominant: string | null = null;
      let tie = false;
      for (const [mask, c] of counts) {
        if (c > maxCount) { maxCount = c; dominant = mask; tie = false; }
        else if (c === maxCount) tie = true;
      }
      if (tie || !dominant || maxCount < 2) continue;
      const r = new Map<string, string>();
      for (const [mask, c] of counts) if (mask !== dominant && c === 1) r.set(mask, dominant);
      if (r.size) maskRemap.set(bk, r);
    }
    const canonicalMask = (s: StatementSummary): string | null => {
      if (!s.accountMask) return null;
      if (!s.institution) return s.accountMask;
      const bk = bucketKey(s.institution.trim().toLowerCase(), s.statementType);
      return maskRemap.get(bk)?.get(s.accountMask) ?? s.accountMask;
    };

    const masksByInst = new Map<string, Set<string>>();
    for (const h of history) {
      const s = h.summary;
      const cm = canonicalMask(s);
      if (!cm || !s.institution) continue;
      const inst = s.institution.trim().toLowerCase();
      const set = masksByInst.get(inst) ?? new Set<string>();
      set.add(cm);
      masksByInst.set(inst, set);
    }
    const maskFor = (s: StatementSummary): string | null => {
      const cm = canonicalMask(s);
      if (cm) return cm;
      if (!s.institution) return null;
      const set = masksByInst.get(s.institution.trim().toLowerCase());
      // Only inherit when there's exactly one mask for the bank — if the bank
      // has two distinct cards we can't tell which a maskless month belongs to.
      return set && set.size === 1 ? [...set][0] : null;
    };

    // A bank can print the SAME last-4 on two different accounts — often it's
    // really a member number, not a per-account number — e.g. Kinecta Savings
    // and Kinecta Line of Credit both showing ••••0301. Grouping by mask alone
    // then dumps both accounts into one folder. So fold the statement TYPE into
    // the folder key too. Months the parser tagged "unknown" inherit the
    // dominant real type for that mask, so one unreadable month doesn't split
    // off into a generic "Statement" folder.
    const typeCountsByMask = new Map<string, Map<string, number>>();
    for (const h of history) {
      const s = h.summary;
      const mask = maskFor(s);
      const t = s.statementType ?? "unknown";
      if (!mask || t === "unknown") continue;
      const counts = typeCountsByMask.get(mask) ?? new Map<string, number>();
      counts.set(t, (counts.get(t) ?? 0) + 1);
      typeCountsByMask.set(mask, counts);
    }
    const dominantTypeByMask = new Map<string, string>();
    // Per mask, fold a stray TYPE (seen on just one month) into the dominant type
    // when one type clearly dominates (a unique max seen on 2+ months). This
    // re-unites ONE real account that the type detector mislabeled on a few
    // months — e.g. a BofA checking account whose months mostly read "checking"
    // but a couple misread as "credit_card"/"savings" off a stray "Visa"/header.
    // We require the dominant to be unique and seen 2+ times and only fold
    // count-of-one strays, so two GENUINELY different accounts sharing a mask
    // (e.g. Kinecta Savings 23 + Line of Credit 12 on ••••0301) are left split.
    const typeRemap = new Map<string, Map<string, string>>(); // mask -> strayType -> dominant
    for (const [mask, counts] of typeCountsByMask) {
      let best: string | null = null;
      let bestC = 0;
      let tie = false;
      for (const [t, c] of counts) {
        if (c > bestC) { bestC = c; best = t; tie = false; }
        else if (c === bestC) tie = true;
      }
      if (best) dominantTypeByMask.set(mask, best);
      if (tie || !best || bestC < 2) continue;
      const r = new Map<string, string>();
      for (const [t, c] of counts) {
        if (t === best) continue;
        // Fold a minority type into the dominant when it's clearly a stray:
        // a single mistyped month, OR no more than a quarter of the dominant's
        // month count (e.g. BofA Checking 37 + a stray Credit Card 2 on the
        // same ••••4192 → one folder). A type seen on a COMPARABLE number of
        // months (e.g. Kinecta Savings 23 + Line of Credit 12 on one member
        // number ••••0301) is a genuine second account, so it's left split.
        if (c === 1 || c <= bestC * 0.25) r.set(t, best);
      }
      if (r.size) typeRemap.set(mask, r);
    }
    const typeFor = (s: StatementSummary, mask: string | null): string => {
      const t = s.statementType ?? "unknown";
      // "unknown" months inherit the mask's dominant type…
      if (t === "unknown") return (mask && dominantTypeByMask.get(mask)) ?? "unknown";
      // …and a lone mistyped month folds into the dominant type for its mask.
      return (mask && typeRemap.get(mask)?.get(t)) ?? t;
    };

    // runKey stays mask-only (the original accountGroupKey) so it keeps matching
    // reconciliation runs, which only store a mask and no type. The display key
    // adds the resolved type so two accounts sharing a mask get separate folders.
    const map = new Map<string, { mask: string | null; runKey: string; type: string; statements: SavedStatement[] }>();
    for (const h of history) {
      const s = h.summary;
      const mask = maskFor(s);
      const type = typeFor(s, mask);
      const runKey = accountGroupKey({ mask, label: s.institution, statementType: type });
      const key = mask ? `m:${mask}::${type}` : runKey;
      const g = map.get(key) ?? { mask, runKey, type, statements: [] };
      g.statements.push(h);
      if (!g.mask && mask) g.mask = mask;
      map.set(key, g);
    }

    // Name each folder from the whole group, not just whichever statement landed
    // in it first: use any institution we detected across the months, plus the
    // group's RESOLVED type (the one the folder key was built from, after stray
    // mistyped months were folded into the dominant) — so a merged folder gets
    // the dominant type's name, not whichever raw month happened to be first.
    return [...map.entries()].map(([key, g]) => {
      const inst = g.statements.map((h) => h.summary.institution).find(Boolean) ?? null;
      const knownType = g.type !== "unknown"
        ? (g.type as StatementSummary["statementType"])
        : g.statements.map((h) => h.summary.statementType).find((t) => t !== "unknown");
      const typeLabel = knownType ? TYPE_LABEL[knownType] : null;
      const label = inst ? (typeLabel ? `${inst} ${typeLabel}` : inst) : (typeLabel ?? TYPE_LABEL.unknown);
      return { key, runKey: g.runKey, label, mask: g.mask, statements: g.statements };
    }).sort((a, b) => a.label.localeCompare(b.label));
  }, [history]);

  // runsByGroup — keyed two ways so we match regardless of whether the run
  // stored a mask (key = "m:9380") or fell back to label ("i:...").
  const runsByGroup = useMemo(() => {
    const map = new Map<string, ReconRun[]>();
    for (const r of runs) {
      const key = accountGroupKey({ mask: r.account_mask, label: r.account_label });
      const arr = map.get(key) ?? [];
      arr.push(r);
      map.set(key, arr);
      // Also index by raw mask alone so we catch the case where the folder
      // runKey differs from what was stored (e.g. label mismatch).
      if (r.account_mask) {
        const mk = `m:${r.account_mask}`;
        if (mk !== key) {
          const arr2 = map.get(mk) ?? [];
          arr2.push(r);
          map.set(mk, arr2);
        }
      }
    }
    return map;
  }, [runs]);

  // Per-statement reconciliation status based on date-range overlap with saved
  // runs. "ok" = run covers the period and nothing was missing/mismatched.
  // "issues" = run covers it but had missing or mismatch rows.
  // "unchecked" = no run covers this period.
  function stmtReconStatus(gRuns: ReconRun[], from: string | null, to: string | null): "ok" | "issues" | "unchecked" {
    if (!from && !to) return "unchecked";
    for (const r of gRuns) {
      const rf = r.statement_from ?? "";
      const rt = r.statement_to ?? "";
      // Overlaps if run-start <= stmt-end AND run-end >= stmt-start
      const overlaps = rf <= (to || from || "") && rt >= (from || to || "");
      if (overlaps) {
        return r.missing_count === 0 && r.mismatch_count === 0 ? "ok" : "issues";
      }
    }
    return "unchecked";
  }

  return (
    <div className="px-3 py-2 space-y-1">
      <div className="space-y-1">
        {groups.map((g) => {
          const open = expanded === g.key;
          // Try both the canonical runKey and a bare mask key so we match
          // regardless of how the run was originally keyed.
          const gRuns = runsByGroup.get(g.runKey)
            ?? (g.mask ? runsByGroup.get(`m:${g.mask}`) : undefined)
            ?? [];
          const last = gRuns[0];
          const displayLabel = labels[g.key] ?? g.label;
          const editing = editingKey === g.key;

          // Compute folder-level recon summary: count ok / issues / unchecked
          const stmtStatuses = g.statements.map((h) =>
            stmtReconStatus(gRuns, h.summary.period?.from ?? null, h.summary.period?.to ?? null)
          );
          const nOk = stmtStatuses.filter((s) => s === "ok").length;
          const nIssues = stmtStatuses.filter((s) => s === "issues").length;
          const allOk = nOk === g.statements.length;
          const noneChecked = nOk === 0 && nIssues === 0;

          return (
            <div key={g.key} className="rounded-lg border border-border/50 bg-card overflow-hidden">
              {editing ? (
                <div className="w-full flex items-center gap-2 px-3 py-2.5">
                  <FolderIcon />
                  <input
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") saveLabel(g.key); if (e.key === "Escape") setEditingKey(null); }}
                    placeholder="Account name"
                    className="flex-1 min-w-0 text-sm border border-ring rounded-md px-2 py-1 outline-none focus:border-green-400"
                  />
                  <button onClick={() => saveLabel(g.key)} className="px-2.5 py-1 text-xs font-semibold rounded-md bg-green-600 text-white hover:bg-green-700">Save</button>
                  <button onClick={() => setEditingKey(null)} className="px-2 py-1 text-xs text-muted hover:text-foreground">Cancel</button>
                </div>
              ) : (
                <div className="group flex items-start pr-1 hover:bg-surface">
                  <button
                    onClick={() => {
                      setExpanded(open ? null : g.key);
                      if (!open && g.statements.length > 0) onPick(g.statements[0].key);
                    }}
                    className="flex-1 flex items-start gap-2 px-3 py-2.5 text-left min-w-0"
                  >
                    <svg className={`mt-0.5 w-3 h-3 shrink-0 text-faint transition-transform ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <FolderIcon />
                        <span className="text-xs font-semibold text-foreground truncate">{displayLabel}</span>
                        {!noneChecked && (
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${allOk ? "bg-pos" : "bg-warn"}`} />
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 pl-5">
                        {g.mask && <span className="text-[10px] text-faint">••••{g.mask}</span>}
                        <span className="text-[10px] text-faint">{g.statements.length} stmt{g.statements.length === 1 ? "" : "s"}</span>
                        {noneChecked && <span className="text-[10px] text-faint/60">· not checked</span>}
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-0.5 py-2.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <button
                      onClick={() => startEdit(g.key, displayLabel)}
                      title="Rename this account folder"
                      className="text-faint hover:text-muted p-1 rounded"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                    </button>
                    <button
                      onClick={() => { if (confirm(`Delete all ${g.statements.length} statements in "${displayLabel}"? This cannot be undone.`)) onRemoveGroup(g.statements.map(s => s.key)); }}
                      title="Delete all statements in this folder"
                      className="text-faint hover:text-neg p-1 rounded"
                    >
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                    </button>
                  </div>
                </div>
              )}

              {open && (() => {
                // Sort oldest → newest, then group by year.
                const sorted = [...g.statements].sort((a, b) => {
                  const ka = a.summary.period?.from || a.summary.period?.to || a.summary.fileName;
                  const kb = b.summary.period?.from || b.summary.period?.to || b.summary.fileName;
                  return ka < kb ? -1 : ka > kb ? 1 : 0;
                });
                const byYear = new Map<string, typeof sorted>();
                for (const h of sorted) {
                  const yr = (h.summary.period?.from || h.summary.period?.to || "").slice(0, 4) || "—";
                  const arr = byYear.get(yr) ?? [];
                  arr.push(h);
                  byYear.set(yr, arr);
                }

                return (
                  <div className="px-3 pb-3 pt-1 space-y-3 border-t border-border">
                    {/* Statements grouped by year */}
                    <div className="space-y-2 mt-2">
                      {[...byYear.entries()].map(([yr, stmts]) => (
                        <div key={yr}>
                          <p className="text-[10px] font-semibold text-faint uppercase tracking-wide mb-1">{yr}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {stmts.map((h) => {
                              const s = h.summary;
                              const active = h.key === activeKey;
                              const sub = (s.period.from || s.period.to)
                                ? `${fmtDate(s.period.from)} – ${fmtDate(s.period.to)}`
                                : s.fileName;
                              const rs = stmtReconStatus(gRuns, s.period?.from ?? null, s.period?.to ?? null);
                              const chipClass = active
                                ? "bg-pos/10 text-pos border-pos/30"
                                : rs === "ok"
                                  ? "bg-pos/8 text-pos border-pos/20 hover:border-pos/40"
                                  : rs === "issues"
                                    ? "bg-warn/8 text-warn border-warn/20 hover:border-warn/40"
                                    : "bg-card text-foreground border-border hover:border-ring hover:bg-surface";
                              return (
                                <div key={h.key} className={`group inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-lg text-xs border ${chipClass}`}>
                                  {rs === "ok" && !active && <span className="text-pos text-[9px] font-bold">✓</span>}
                                  {rs === "issues" && !active && <span className="text-warn text-[9px] font-bold">!</span>}
                                  <button onClick={() => onPick(h.key)} title="Click to analyze this statement" className="truncate max-w-[200px] cursor-pointer">{sub}</button>
                                  <button onClick={(e) => { e.stopPropagation(); onRemove(h.key); }} className="w-4 h-4 rounded flex items-center justify-center text-faint hover:bg-surface hover:text-foreground" aria-label="Remove">×</button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Reconciliation history */}
                    {gRuns.length > 0 && (
                      <div>
                        <p className="text-[10px] font-semibold text-faint uppercase tracking-wide mb-1.5">Reconciliation history</p>
                        <ul className="space-y-1">
                          {gRuns.map((r, i) => {
                            const rk = `${g.key}:${i}`;
                            const dOpen = openRun === rk;
                            const miss = r.details?.missing ?? [];
                            return (
                              <li key={rk} className="rounded-lg border border-border bg-surface/60">
                                <button onClick={() => setOpenRun(dOpen ? null : rk)} className="w-full flex items-center justify-between gap-3 px-2.5 py-1.5 text-left text-xs">
                                  <span className="text-muted truncate">
                                    {fmtDate(r.reconciled_at.slice(0, 10))}
                                    <span className="text-faint"> · {fmtDate(r.statement_from)}–{fmtDate(r.statement_to)}</span>
                                  </span>
                                  <span className="shrink-0 flex items-center gap-2 font-medium">
                                    <span className="text-pos">{r.matched_count} ok</span>
                                    {r.mismatch_count > 0 && <span className="text-warn">{r.mismatch_count} off</span>}
                                    {r.missing_count > 0 && <span className="text-neg">{r.missing_count} missing</span>}
                                  </span>
                                </button>
                                {dOpen && (
                                  miss.length > 0 ? (
                                    <div className="px-2.5 pb-2 border-t border-border pt-1.5">
                                      <p className="text-[10px] text-faint mb-1">Missing from MoneyApp at that check:</p>
                                      <ul className="space-y-0.5">
                                        {miss.slice(0, 30).map((m, j) => (
                                          <li key={j} className="flex items-center justify-between gap-3 text-[11px]">
                                            <span className="text-muted truncate">{m.payee || "—"} · {fmtDate(m.date)}</span>
                                            <span className={`shrink-0 ${m.amount < 0 ? "text-neg" : "text-pos"}`}>{m.amount < 0 ? "−" : "+"}${fmt(Math.abs(m.amount))}</span>
                                          </li>
                                        ))}
                                      </ul>
                                      {miss.length > 30 && <p className="text-[10px] text-faint mt-1">+{miss.length - 30} more</p>}
                                    </div>
                                  ) : (
                                    <div className="px-2.5 pb-2 border-t border-border pt-1.5 text-[11px] text-pos">Everything matched — nothing missing.</div>
                                  )
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BalanceTile({
  label,
  value,
  accent = "text-foreground",
}: {
  label: string;
  value: string;
  accent?: string;
}) {
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs text-faint">{label}</p>
      <p className={`text-base font-bold mt-0.5 ${accent}`}>{value}</p>
    </div>
  );
}

function StatCell({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="px-4 py-4 text-center">
      <p className="text-xs text-faint mb-1">{label}</p>
      <p className={`text-base font-bold ${color}`}>{value}</p>
    </div>
  );
}