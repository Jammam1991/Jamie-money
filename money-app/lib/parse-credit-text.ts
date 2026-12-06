// Client-side parser for Experian web copy-paste text.
// Runs entirely in the browser — the raw text never leaves the device.
//
// Experian's copy output mixes two layouts, so account fields are read through
// the shared block reader in lib/credit-score-factors.ts, which handles both:
//
//   label + value on one line        label on its own line
//   ─────────────────────────        ─────────────────────
//   Account nameAMEX                 Account name
//   Balance$3,800                    AMEX
//                                    Balance
//                                    $3,800

import type { ParsedCreditReport, ParsedAccount } from "@/app/api/parse-credit-report/route";
import {
  cleanLines,
  extractCreditSummary,
  extractInquiries,
  extractNegativeItems,
  extractReportAccounts,
  extractScoreReasons,
  extractSummaryAccounts,
  findAccountBlocks,
  parseAuthorizedUser,
  parseMoneyLoose,
  parseReportDate,
} from "@/lib/credit-score-factors";

function guessType(text: string): ParsedAccount["type"] {
  const t = text.toLowerCase();
  if (/visa|mastercard|amex|american express|discover|revolving|credit card|charge card/.test(t)) return "credit_card";
  if (/auto|car |vehicle|motor |truck|ford motor|gm financial|toyota|honda|hyundai|bmw|mercedes|subaru|nissan|chrysler|carmax/.test(t)) return "auto_loan";
  if (/heloc|home equity line/.test(t)) return "line_of_credit";
  if (/mortgage|home loan|real estate|rocket mortgage|quicken|mr\. cooper|nationstar|pennymac|flagstar/.test(t)) return "mortgage";
  if (/student|education|sallie mae|navient|nelnet|great lakes|fedloan|mohela/.test(t)) return "student_loan";
  if (/personal loan|consumer loan|sofi|lending club|prosper|marcus/.test(t)) return "personal_loan";
  if (/line of credit|\bloc\b/.test(t)) return "line_of_credit";
  if (/installment/.test(t)) return "personal_loan";
  return "other";
}

// Section headings on the report-summary layout name the kind of debt more
// reliably than the lender name does ("DMI/BERKSHIRE BANK" is a mortgage).
const SECTION_TYPE: Array<[RegExp, ParsedAccount["type"]]> = [
  [/credit cards|credit lines/i, "credit_card"],
  [/auto/i, "auto_loan"],
  [/real estate/i, "mortgage"],
  [/student/i, "student_loan"],
  [/personal|installment/i, "personal_loan"],
];

const DEROGATORY_STATUS = /past\s*due|charged?.?off|collection|delinquent/i;

export function parseCreditText(text: string): ParsedCreditReport {
  const lines = cleanLines(text);

  // ── FICO score ─────────────────────────────────────────────────────────────
  // Handles "FICO® Score 8", "FICO Score", "FICO Score 8: 702", or the score on
  // the following line. The report-summary layout labels it with the logo's
  // alt text instead: "Fico Logo" ⏎ "As of today" ⏎ "692".
  let ficoScore: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (!/FICO.{0,15}Score|^FICO Logo$/i.test(lines[i])) continue;
    const sameLine = lines[i].match(/\b([3-8]\d{2})\b/);
    if (sameLine) {
      ficoScore = parseInt(sameLine[1], 10);
      break;
    }
    for (const offset of [1, 2, 3]) {
      const nearby = lines[i + offset];
      if (!nearby) continue;
      const n = parseInt(nearby.trim(), 10);
      if (!isNaN(n) && n >= 300 && n <= 850) {
        ficoScore = n;
        break;
      }
    }
    if (ficoScore !== null) break;
  }

  // ── Report date ────────────────────────────────────────────────────────────
  // Read from the raw text: "Date generated:" lives on the page header, which
  // cleanLines strips. "As of" must be anchored — an unanchored match hits
  // "Recent Payment$280 as of Jun 30, 2026" and dates the report wrongly.
  const rawLines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let reportDate: string | null = null;
  for (const line of rawLines) {
    const m =
      line.match(/Date generated[:\s]+(.+)$/i) ??
      line.match(/^Report\s+date[:\s]+(.+)$/i) ??
      line.match(/^As of[:\s]+(.+)$/i);
    if (m) {
      reportDate = parseReportDate(m[1].trim());
      if (reportDate) break;
    }
  }

  // ── Accounts to match against debt_accounts ────────────────────────────────
  // Only open accounts — closed ones carry no live balance to sync. Derogatory
  // closed items still surface separately through `negatives`.
  const accounts: ParsedAccount[] = [];
  for (const block of findAccountBlocks(lines)) {
    const name = block.name;
    if (!name || name.length < 2) continue;

    const openClosed = block.field("Open/closed");
    if (openClosed && !/^open/i.test(openClosed)) continue;

    const status = block.field("Status", /^updated/i);
    const accountType = block.field("Account type");

    // Balance sits inside "Account info" in both layouts; the standalone
    // "$3,800" above the block is the fallback for older printable exports.
    let balance = parseMoneyLoose(block.field("Balance", /^updated/i));
    if (balance === null) {
      for (let j = block.header.length - 1; j >= 0; j--) {
        if (/^\$[\d,]+(?:\.\d{2})?$/.test(block.header[j])) {
          balance = parseMoneyLoose(block.header[j]);
          break;
        }
      }
    }

    accounts.push({
      name,
      balance: balance ?? 0,
      apr: null,
      minPayment: parseMoneyLoose(block.field("Monthly payment")),
      missed: status ? DEROGATORY_STATUS.test(status) : false,
      type: guessType(`${accountType ?? ""} ${name}`),
      authorizedUser: parseAuthorizedUser(block.field("Responsibility")),
    });
  }

  // Report-summary layout: no "Account name" blocks, just name + balance.
  // An account Experian shows as "Balance -" has nothing to sync, so skip it
  // rather than zero out a real debt.
  if (accounts.length === 0) {
    for (const a of extractSummaryAccounts(lines)) {
      if (a.balance === null) continue;
      const fromSection = SECTION_TYPE.find(([re]) => a.section && re.test(a.section))?.[1];
      accounts.push({
        name: a.name,
        balance: a.balance,
        apr: null,
        minPayment: null,
        missed: false,
        type: fromSection ?? guessType(a.name),
        authorizedUser: false,
      });
    }
  }

  return {
    ficoScore,
    reportDate,
    accounts,
    reasons: extractScoreReasons(text),
    negatives: extractNegativeItems(text),
    summary: extractCreditSummary(text),
    inquiries: extractInquiries(text),
    reportAccounts: extractReportAccounts(text),
  };
}
