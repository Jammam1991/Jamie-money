import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  extractCreditSummary,
  extractInquiries,
  extractNegativeItems,
  extractReportAccounts,
  extractScoreReasons,
  parseAuthorizedUser,
  type CreditInquiry,
  type CreditSummary,
  type NegativeItem,
  type ReportAccount,
  type ScoreReasons,
} from "@/lib/credit-score-factors";
import { refuseNonOwner } from "@/lib/owner-access";

export const runtime = "nodejs";

export interface ParsedCreditReport {
  ficoScore: number | null;
  reportDate: string | null;
  accounts: ParsedAccount[];
  /** "What's helping" / "What's hurting" score factors, when the report has them. */
  reasons: ScoreReasons | null;
  /** Collections, charge-offs and other derogatory items — open or closed. */
  negatives: NegativeItem[];
  /** Experian's "At a glance" totals. */
  summary: CreditSummary | null;
  /** Hard inquiries with the date each drops off. */
  inquiries: CreditInquiry[];
  /** Every account as the bureau reports it — open and closed. */
  reportAccounts: ReportAccount[];
}

export interface ParsedAccount {
  name: string;
  balance: number;
  apr: number | null;
  minPayment: number | null;
  missed: boolean;
  type: "credit_card" | "auto_loan" | "mortgage" | "personal_loan" | "student_loan" | "line_of_credit" | "other";
  /** Bureau reported this as an authorized-user account — not this person's debt. */
  authorizedUser: boolean;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function parseMoney(s: string): number | null {
  const v = parseFloat(s.replace(/[$,\s]/g, ""));
  return isNaN(v) ? null : v;
}

function guessType(text: string): ParsedAccount["type"] {
  const t = text.toLowerCase();
  if (/visa|mastercard|amex|american express|discover|revolving|credit card|charge card/.test(t)) return "credit_card";
  if (/auto|car |vehicle|motor |truck|ford motor|gm financial|toyota|honda|hyundai|bmw|mercedes|subaru|nissan|chrysler|carmax/.test(t)) return "auto_loan";
  if (/heloc|home equity line/.test(t)) return "line_of_credit";
  if (/mortgage|home loan|real estate|rocket mortgage|quicken|mr\. cooper|nationstar|pennymac|flagstar/.test(t)) return "mortgage";
  if (/student|education|sallie mae|navient|nelnet|great lakes|fedloan|mohela/.test(t)) return "student_loan";
  if (/personal loan|consumer loan|signature loan|sofi|lending club|prosper|marcus/.test(t)) return "personal_loan";
  if (/line of credit|\bloc\b|heloc/.test(t)) return "line_of_credit";
  if (/installment/.test(t)) return "personal_loan";
  return "other";
}

// ── Extractors ────────────────────────────────────────────────────────────────

function extractFico(text: string): number | null {
  // Experian downloadable PDF: "FICO® Score 8\n702\n" or "FICO Score 8\n702"
  const ficoLine = text.match(/FICO[®™\s]*Score[^\n]{0,15}\n(\d{3})(?:\n|$)/i);
  if (ficoLine) {
    const n = parseInt(ficoLine[1], 10);
    if (n >= 300 && n <= 850) return n;
  }

  const patterns = [
    /FICO[®™\s]*Score[^:\n]{0,50}?[\s:]+([3-8]\d{2})\b/i,
    /your\s+FICO[®™\s]*Score[^:\n]{0,50}([3-8]\d{2})\b/i,
    /FICO[®™\s]*Score[^:\n]{0,50}\bis\s+([3-8]\d{2})\b/i,
    /Credit Score[^:\n]{0,20}?[\s:]+([3-8]\d{2})\b/i,
    /VantageScore[^:\n]{0,20}?[\s:]+([3-8]\d{2})\b/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n >= 300 && n <= 850) return n;
    }
  }

  // Fallback: 3-digit number near "score" — scan ±300 chars
  const si = text.search(/\bscore\b/i);
  if (si >= 0) {
    const nearby = text.slice(Math.max(0, si - 100), si + 300);
    for (const n of (nearby.match(/\b([3-8]\d{2})\b/g) ?? [])) {
      const v = parseInt(n, 10);
      if (v >= 300 && v <= 850) return v;
    }
  }
  return null;
}

function extractReportDate(text: string): string | null {
  const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  const abbr   = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];

  function parseDate(s: string): string | null {
    const mdy = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (mdy) return `${mdy[3]}-${mdy[1].padStart(2, "0")}-${mdy[2].padStart(2, "0")}`;
    const long = s.match(/(\w+)\s+(\d{1,2}),?\s+(\d{4})/i);
    if (long) {
      const ml = long[1].toLowerCase();
      const idx = months.findIndex(m => ml === m) >= 0
        ? months.findIndex(m => ml === m)
        : abbr.findIndex(a => ml.startsWith(a));
      if (idx >= 0) return `${long[3]}-${String(idx + 1).padStart(2, "0")}-${long[2].padStart(2, "0")}`;
    }
    return null;
  }

  const patterns = [
    /Date generated[:\s]+([^\n\r]{5,35})/i,
    /Report\s+Date[:\s]+([^\n]{5,35})/i,
    /As\s+of[:\s]+([^\n]{5,35})/i,
    /Date\s+Pulled[:\s]+([^\n]{5,35})/i,
    /Requested\s+on[:\s]+([^\n]{5,35})/i,
    /Generated[:\s]+([^\n]{5,35})/i,
    /Prepared[:\s]+([^\n]{5,35})/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) {
      const d = parseDate(m[1].trim());
      if (d) return d;
    }
  }
  return null;
}

// Detect Experian browser-print PDFs — these use a scrambled font encoding
// and contain no readable text, only page header/footer cruft.
function isBrowserPrintPdf(text: string): boolean {
  if (!/mfe\/credit\/printable-report/.test(text)) return false;
  const lines = text.split("\n");
  const realLines = lines.filter(l => {
    const t = l.trim();
    if (t.length < 5) return false;
    if (/^\d+\/\d+\/\d+,.*Experian/i.test(t)) return false;
    if (/^https?:\/\//.test(t)) return false;
    const asciiCount = [...t].filter(c => { const n = c.charCodeAt(0); return n >= 32 && n < 127; }).length;
    return asciiCount > 4;
  });
  return realLines.length < 10;
}

// Parse Experian's downloadable PDF format.
// Structure: labeled fields with no separator (e.g. "Account nameCAPITAL ONE").
// Personal info and creditor contact info sections are explicitly skipped.
function extractAccounts(text: string): ParsedAccount[] {
  const raw = text.split("\n").map(l => l.trim()).filter(Boolean);

  // Drop page headers/footers (timestamp, URL, running header on each page)
  const lines = raw.filter(l =>
    !/^\d+\/\d+\/\d+,/.test(l) &&
    !/^https?:\/\//.test(l) &&
    !/^Prepared For .{1,50}Date generated:/i.test(l)
  );

  type Section = "header" | "personal" | "accounts" | "done";
  let section: Section = "header";
  let inContactInfo = false;

  interface CurrentAccount {
    name: string;
    open: boolean;
    balance: number | null;
    minPayment: number | null;
    missed: boolean;
    type: ParsedAccount["type"];
    typeRaw: string;
    authorizedUser: boolean;
  }

  let current: CurrentAccount | null = null;
  const accounts: ParsedAccount[] = [];

  function saveCurrent() {
    if (!current) return;
    if (!current.open) { current = null; return; }
    if (!current.name) { current = null; return; }
    accounts.push({
      name: current.name,
      balance: current.balance ?? 0,
      apr: null,
      minPayment: current.minPayment,
      missed: current.missed,
      type: current.type,
      authorizedUser: current.authorizedUser,
    });
    current = null;
  }

  for (const line of lines) {
    // ── Section transitions ─────────────────────────────────────────────────
    if (/^Personal information$/i.test(line)) { section = "personal"; continue; }
    if (/^Open accounts$/i.test(line))        { section = "accounts"; inContactInfo = false; continue; }
    if (/^(Closed accounts|Collections|Negative items|Inquiries|Public records?)$/i.test(line)) {
      saveCurrent();
      section = "done";
      continue;
    }

    if (section !== "accounts") continue;

    // ── Contact info block (creditor address) — skip ────────────────────────
    if (/^Contact info$/i.test(line))  { inContactInfo = true;  continue; }
    if (/^Account info$/i.test(line))  { inContactInfo = false; continue; }
    if (inContactInfo) continue;

    // ── Account name = start of a new account ───────────────────────────────
    const nameM = line.match(/^Account name(.+)/i);
    if (nameM) {
      saveCurrent();
      current = {
        name: nameM[1].trim(),
        open: true,
        balance: null,
        minPayment: null,
        missed: false,
        type: "other",
        typeRaw: "",
        authorizedUser: false,
      };
      continue;
    }

    if (!current) continue;

    // ── Responsibility ("Individual", "Joint", "Authorized user") ────────────
    const respM = line.match(/^Responsibility(.+)/i);
    if (respM) {
      current.authorizedUser = parseAuthorizedUser(respM[1].trim());
      continue;
    }

    // ── Open / closed ────────────────────────────────────────────────────────
    const openM = line.match(/^Open\/closed(.+)/i);
    if (openM) { current.open = /^open/i.test(openM[1].trim()); continue; }

    // ── Balance (skip "Balance updated …" and "Highest balance …") ──────────
    if (!/^Balance updated/i.test(line) && !/^Highest balance/i.test(line)) {
      const balM = line.match(/^Balance\$([\d,]+(?:\.\d{2})?)/i);
      if (balM) {
        const v = parseMoney(balM[1]);
        if (v !== null) current.balance = v;
        continue;
      }
    }

    // ── Monthly payment ──────────────────────────────────────────────────────
    const minM = line.match(/^Monthly payment\$([\d,]+(?:\.\d{2})?)/i);
    if (minM) {
      const v = parseMoney(minM[1]);
      if (v !== null) current.minPayment = v;
      continue;
    }

    // ── Account type ─────────────────────────────────────────────────────────
    const typeM = line.match(/^Account type(.+)/i);
    if (typeM) {
      current.typeRaw = typeM[1].trim();
      current.type = guessType(current.typeRaw + " " + current.name);
      continue;
    }

    // ── Payment status (missed / late) — not "Status updated" ───────────────
    // "Open/Never late." is good standing; only flag actually derogatory statuses.
    if (/^Status(?!\s*updated)/i.test(line)) {
      current.missed = /past\s*due|charged?.?off|collection|delinquent|\bpayment(s)?\s*(past|late)\b/i.test(line);
      continue;
    }
  }

  saveCurrent();
  return accounts;
}

// ── Route ────────────────────────────────────────────────────────────────────

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const notOwner = await refuseNonOwner(user);
  if (notOwner) return notOwner;

  let buffer: Buffer;
  try {
    const form = await req.formData();
    const file = form.get("pdf") as File | null;
    if (!file) throw new Error("No PDF in request");
    buffer = Buffer.from(await file.arrayBuffer());
  } catch (err) {
    return NextResponse.json({ error: `Could not read upload: ${err instanceof Error ? err.message : String(err)}` }, { status: 400 });
  }

  let text: string;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require("pdf-parse") as (buf: Buffer) => Promise<{ text: string }>;
    const result = await pdfParse(buffer);
    text = result.text ?? "";
    if (text.trim().length < 50) {
      return NextResponse.json(
        { error: "This PDF looks like a scanned image — it has no selectable text. Download a digital copy from your bureau's website and try again." },
        { status: 422 }
      );
    }
  } catch (err) {
    return NextResponse.json({ error: `Could not parse PDF: ${err instanceof Error ? err.message : String(err)}` }, { status: 422 });
  }

  // Experian's browser-print PDF uses a scrambled font — nothing can be extracted.
  // The user needs to download the PDF directly from the Experian site instead.
  if (isBrowserPrintPdf(text)) {
    return NextResponse.json(
      {
        error:
          "This looks like a browser-printed Experian PDF, which uses a font that can't be read. " +
          "Please download the PDF directly from Experian instead: log in → Credit Report → Download PDF (not Print). " +
          "The downloaded file is usually around 1–2 MB.",
      },
      { status: 422 }
    );
  }

  const report: ParsedCreditReport = {
    ficoScore: extractFico(text),
    reportDate: extractReportDate(text),
    accounts: extractAccounts(text),
    reasons: extractScoreReasons(text),
    negatives: extractNegativeItems(text),
    summary: extractCreditSummary(text),
    inquiries: extractInquiries(text),
    reportAccounts: extractReportAccounts(text),
  };

  return NextResponse.json(report);
}
