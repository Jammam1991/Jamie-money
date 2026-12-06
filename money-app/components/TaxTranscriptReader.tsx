"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";

const STORAGE_KEY = "moneyapp.tax-transcripts.v1";

// ── Types ─────────────────────────────────────────────────────────────────────

export type W2Entry = {
  employer: string;
  ein: string | null;
  wages: number | null;
  federalWithheld: number | null;
  stateWithheld: number | null;
  socialSecurityWages: number | null;
  medicareWages: number | null;
  socialSecurityTax: number | null;
  medicareTax: number | null;
  retirementPlan: boolean;
};

export type Form1099Entry = {
  payer: string;
  type: string;
  amount: number | null;
  federalWithheld: number | null;
};

export type IrsTransaction = {
  code: string;
  explanation: string;
  date: string | null;
  amount: number | null;
  isCredit: boolean;
};

export type TaxTranscript = {
  id: string;
  fileName: string;
  taxYear: number | null;
  transcriptType: string;
  parsedAt: string;
  // Identity
  filingStatus: string | null;
  exemptions: number | null;
  // Income
  wages: number | null;
  totalIncome: number | null;
  adjustments: number | null;
  agi: number | null;
  // Deductions
  deductions: number | null;
  qualifiedBusinessDeduction: number | null;
  taxableIncome: number | null;
  // Tax
  incomeTax: number | null;
  alternativeMinimumTax: number | null;
  selfEmploymentTax: number | null;
  additionalTax: number | null;
  credits: number | null;
  totalTax: number | null;
  // Payments
  federalWithheld: number | null;
  estimatedTaxPayments: number | null;
  earnedIncomeCredit: number | null;
  additionalChildTaxCredit: number | null;
  totalPayments: number | null;
  // Result
  refundAmount: number | null;
  amountOwed: number | null;
  // Penalties / interest
  penalties: number | null;
  interest: number | null;
  // IRS transaction history
  transactions: IrsTransaction[];
  // Forms
  w2s: W2Entry[];
  form1099s: Form1099Entry[];
  rawLines: string[];
  // Additional income (Tax Return Transcript)
  interestIncome: number | null;
  dividendIncome: number | null;
  qualifiedDividends: number | null;
  capitalGains: number | null;
  businessIncome: number | null;       // Schedule C net profit/loss
  rentalRoyaltyIncome: number | null;  // Schedule E
  socialSecurityIncome: number | null;
  iraDistributions: number | null;
  pensionIncome: number | null;
  otherIncome: number | null;
  // Adjustments above the line
  studentLoanInterest: number | null;
  iraDeduction: number | null;
  selfEmployedHealthInsurance: number | null;
  // Deduction detail
  deductionType: "Standard" | "Itemized" | null;
  saltDeduction: number | null;
  mortgageInterest: number | null;
  charitableContributions: number | null;
  // Credits detail
  childTaxCredit: number | null;
  childDependentCareCredit: number | null;
  educationCredit: number | null;
  retirementSavingsCredit: number | null;
  foreignTaxCredit: number | null;
  // Other taxes
  netInvestmentIncomeTax: number | null;
  additionalMedicareTax: number | null;
};

// ── IRS filing status code map ─────────────────────────────────────────────────

const FILING_STATUS_MAP: Record<string, string> = {
  "1": "Single", "01": "Single",
  "2": "Married Filing Jointly", "02": "Married Filing Jointly",
  "3": "Married Filing Separately", "03": "Married Filing Separately",
  "4": "Head of Household", "04": "Head of Household",
  "5": "Qualifying Surviving Spouse", "05": "Qualifying Surviving Spouse",
  "6": "Married Filing Jointly", "06": "Married Filing Jointly",
};

// ── Standard deductions by year and filing status ─────────────────────────────

const STANDARD_DEDUCTIONS: Record<number, Record<string, number>> = {
  2025: { "Single": 15000, "Married Filing Jointly": 30000, "Head of Household": 22500, "Married Filing Separately": 15000, "Qualifying Surviving Spouse": 30000 },
  2024: { "Single": 14600, "Married Filing Jointly": 29200, "Head of Household": 21900, "Married Filing Separately": 14600, "Qualifying Surviving Spouse": 29200 },
  2023: { "Single": 13850, "Married Filing Jointly": 27700, "Head of Household": 20800, "Married Filing Separately": 13850, "Qualifying Surviving Spouse": 27700 },
  2022: { "Single": 12950, "Married Filing Jointly": 25900, "Head of Household": 19400, "Married Filing Separately": 12950, "Qualifying Surviving Spouse": 25900 },
  2021: { "Single": 12550, "Married Filing Jointly": 25100, "Head of Household": 18800, "Married Filing Separately": 12550, "Qualifying Surviving Spouse": 25100 },
  2020: { "Single": 12400, "Married Filing Jointly": 24800, "Head of Household": 18650, "Married Filing Separately": 12400, "Qualifying Surviving Spouse": 24800 },
  2019: { "Single": 12200, "Married Filing Jointly": 24400, "Head of Household": 18350, "Married Filing Separately": 12200, "Qualifying Surviving Spouse": 24400 },
};

// Tax brackets: [min income, rate%] pairs, sorted ascending by min income
type Bracket = [number, number];
const TAX_BRACKETS: Record<number, Record<string, Bracket[]>> = {
  2025: {
    "Single":                    [[0,10],[11925,12],[48475,22],[103350,24],[197300,32],[250525,35],[626350,37]],
    "Married Filing Jointly":    [[0,10],[23850,12],[96950,22],[206700,24],[394600,32],[501050,35],[751600,37]],
    "Married Filing Separately": [[0,10],[11925,12],[48475,22],[103350,24],[197300,32],[250525,35],[375800,37]],
    "Head of Household":         [[0,10],[17000,12],[64850,22],[103350,24],[197300,32],[250500,35],[626350,37]],
  },
  2024: {
    "Single":                    [[0,10],[11600,12],[47150,22],[100525,24],[191950,32],[243725,35],[609350,37]],
    "Married Filing Jointly":    [[0,10],[23200,12],[94300,22],[201050,24],[383900,32],[487450,35],[731200,37]],
    "Married Filing Separately": [[0,10],[11600,12],[47150,22],[100525,24],[191950,32],[243725,35],[365600,37]],
    "Head of Household":         [[0,10],[16550,12],[63100,22],[100500,24],[191950,32],[243700,35],[609350,37]],
  },
  2023: {
    "Single":                    [[0,10],[11000,12],[44725,22],[95375,24],[182050,32],[231250,35],[578125,37]],
    "Married Filing Jointly":    [[0,10],[22000,12],[89450,22],[190750,24],[364200,32],[462500,35],[693750,37]],
    "Married Filing Separately": [[0,10],[11000,12],[44725,22],[95375,24],[182050,32],[231250,35],[346875,37]],
    "Head of Household":         [[0,10],[15700,12],[59850,22],[95350,24],[182050,32],[231250,35],[578100,37]],
  },
  2022: {
    "Single":                    [[0,10],[10275,12],[41775,22],[89075,24],[170050,32],[215950,35],[539900,37]],
    "Married Filing Jointly":    [[0,10],[20550,12],[83550,22],[178150,24],[340100,32],[431900,35],[647850,37]],
    "Married Filing Separately": [[0,10],[10275,12],[41775,22],[89075,24],[170050,32],[215950,35],[323925,37]],
    "Head of Household":         [[0,10],[14650,12],[55900,22],[89050,24],[170050,32],[215950,35],[539900,37]],
  },
  2021: {
    "Single":                    [[0,10],[9950,12],[40525,22],[86375,24],[164925,32],[209425,35],[523600,37]],
    "Married Filing Jointly":    [[0,10],[19900,12],[81050,22],[172750,24],[329850,32],[418850,35],[628300,37]],
    "Married Filing Separately": [[0,10],[9950,12],[40525,22],[86375,24],[164925,32],[209425,35],[314150,37]],
    "Head of Household":         [[0,10],[14200,12],[54200,22],[86350,24],[164900,32],[209400,35],[523600,37]],
  },
  2020: {
    "Single":                    [[0,10],[9875,12],[40125,22],[85525,24],[163300,32],[207350,35],[518400,37]],
    "Married Filing Jointly":    [[0,10],[19750,12],[80250,22],[171050,24],[326600,32],[414700,35],[622050,37]],
    "Married Filing Separately": [[0,10],[9875,12],[40125,22],[85525,24],[163300,32],[207350,35],[311025,37]],
    "Head of Household":         [[0,10],[14100,12],[53700,22],[85500,24],[163300,32],[207350,35],[518400,37]],
  },
  2019: {
    "Single":                    [[0,10],[9700,12],[39475,22],[84200,24],[160725,32],[204100,35],[510300,37]],
    "Married Filing Jointly":    [[0,10],[19400,12],[78950,22],[168400,24],[321450,32],[408200,35],[612350,37]],
    "Married Filing Separately": [[0,10],[9700,12],[39475,22],[84200,24],[160725,32],[204100,35],[306175,37]],
    "Head of Household":         [[0,10],[13850,12],[52850,22],[84200,24],[160700,32],[204100,35],[510300,37]],
  },
};

function getMarginalBracket(taxableIncome: number, filingStatus: string, year: number): number | null {
  const normalizedStatus = filingStatus.includes("Jointly") ? "Married Filing Jointly"
    : filingStatus.includes("Separately") ? "Married Filing Separately"
    : filingStatus.includes("Household") ? "Head of Household"
    : filingStatus.includes("Single") ? "Single"
    : filingStatus.includes("Widow") || filingStatus.includes("Surviving") ? "Married Filing Jointly"
    : null;

  const yearBrackets = TAX_BRACKETS[year] ?? TAX_BRACKETS[2024];
  const brackets = yearBrackets[normalizedStatus ?? "Single"];
  if (!brackets) return null;

  let marginal = brackets[0][1];
  for (const [threshold, rate] of brackets) {
    if (taxableIncome >= threshold) marginal = rate;
    else break;
  }
  return marginal;
}

// ── Parsing helpers ────────────────────────────────────────────────────────────

// Dollar amounts in IRS transcripts always have .xx decimals; requiring them prevents
// false matches on dates (12-15-2025), codes (806), and bare integers (1099).
const MONEY_RX = /[-]?\$?([\d,]+\.\d{2})/;

function extractDecimalMoney(s: string): number | null {
  const m = s.match(MONEY_RX);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ""));
  return isNaN(n) ? null : n;
}

function extractMoney(text: string, patterns: RegExp[]): number | null {
  for (const p of patterns) {
    const m = text.match(p);
    if (m) {
      // Only accept captures that contain a decimal point
      const raw = m[1].replace(/[$,\s]/g, "");
      if (!raw.includes(".")) continue;
      const n = parseFloat(raw);
      if (!isNaN(n)) return n;
    }
  }
  return null;
}

function parseMoney(s: string): number | null {
  const raw = s.replace(/[$,\s]/g, "");
  const n = parseFloat(raw);
  return isNaN(n) ? null : n;
}

// Finds a label in a sliding window of 1–3 lines, then looks for a decimal dollar
// amount AFTER the window ends (so the label's own lines can't be the value).
function findLineValue(lines: string[], searchTerms: RegExp[]): number | null {
  for (let i = 0; i < lines.length; i++) {
    for (const term of searchTerms) {
      for (let winSize = 1; winSize <= 3; winSize++) {
        const winEnd = Math.min(i + winSize, lines.length);
        const win = lines.slice(i, winEnd).join(" ");
        if (term.test(win)) {
          // Look from the last line of the window outward (allows inline value on same line
          // for winSize=1, but skips prefix lines for larger windows)
          for (let j = winEnd - 1; j <= Math.min(winEnd + 3, lines.length - 1); j++) {
            const n = extractDecimalMoney(lines[j]);
            if (n !== null) return n;
          }
          break; // don't try larger windows for this term
        }
      }
    }
  }
  return null;
}

// For small integers (exemptions, etc.) — not dollar amounts
function findLineInteger(lines: string[], searchTerms: RegExp[]): number | null {
  for (let i = 0; i < lines.length; i++) {
    for (const term of searchTerms) {
      for (let winSize = 1; winSize <= 3; winSize++) {
        const winEnd = Math.min(i + winSize, lines.length);
        const win = lines.slice(i, winEnd).join(" ");
        if (term.test(win)) {
          for (let j = winEnd - 1; j <= Math.min(winEnd + 2, lines.length - 1); j++) {
            const m = lines[j].match(/\b(\d{1,2})\b/);
            if (m) return parseInt(m[1]);
          }
          break;
        }
      }
    }
  }
  return null;
}

function findLineText(lines: string[], searchTerms: RegExp[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    const windows = [
      lines[i],
      lines.slice(i, Math.min(i + 2, lines.length)).join(" "),
    ];
    for (const term of searchTerms) {
      for (const w of windows) {
        const m = w.match(term);
        if (m) return m[1]?.trim() ?? w.trim();
      }
    }
  }
  return null;
}

// IRS uses "Married Filing Joint" (not "Jointly"), "Married Filing Separate" (not "Separately")
const FILING_STATUS_TEXT_RX =
  /\b(single|married\s+filing\s+joint(?:ly)?|married\s+filing\s+separat(?:ely|e)|head\s+of\s+household|qualifying\s+(?:surviving\s+spouse|widow(?:er)?))/i;

function findFilingStatus(lines: string[]): string | null {
  for (let i = 0; i < lines.length; i++) {
    for (let winSize = 1; winSize <= 2; winSize++) {
      const win = lines.slice(i, Math.min(i + winSize, lines.length)).join(" ");
      if (/filing\s+status/i.test(win)) {
        // Look at next few lines for code or text
        for (let j = i; j <= Math.min(i + 4, lines.length - 1); j++) {
          const codeMatch = lines[j].match(/\b(0?[1-6])\b/);
          if (codeMatch && FILING_STATUS_MAP[codeMatch[1]]) {
            return FILING_STATUS_MAP[codeMatch[1]];
          }
          const textMatch = lines[j].match(FILING_STATUS_TEXT_RX);
          if (textMatch) {
            return textMatch[0]
              .replace(/\bjoint\b/i, "Jointly")
              .replace(/\bseparat(?:e)\b/i, "Separately")
              .replace(/\b\w/g, (c) => c.toUpperCase());
          }
        }
        break;
      }
    }
  }
  // Fallback: anywhere in the document
  const full = lines.join(" ");
  const textMatch = full.match(FILING_STATUS_TEXT_RX);
  if (textMatch) {
    return textMatch[0]
      .replace(/\bjoint\b/i, "Jointly")
      .replace(/\bseparat(?:e)\b/i, "Separately")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return null;
}

function detectTaxYear(lines: string[]): number | null {
  const full = lines.join(" ");
  // IRS format: "Tax Period Ending: 12-31-2024" (MM-DD-YYYY)
  const irsDateMatch = full.match(
    /tax\s+period[^:]*:\s*\d{1,2}-\d{1,2}-(\d{4})/i
  );
  if (irsDateMatch) return parseInt(irsDateMatch[1]);
  // "Tax Period: Dec. 31, 2023" or "Tax Year Ending: December 31, 2023"
  const periodMatch = full.match(
    /(?:tax\s+(?:period|year)[^:]*:|for\s+(?:the\s+)?(?:tax\s+)?year)\s*(?:[A-Za-z]+\.?\s+\d{1,2},?\s*)?(\d{4})/i
  );
  if (periodMatch) return parseInt(periodMatch[1]);
  // Wage & income: "Form W-2 for calendar year 2022"
  const yearMatch = full.match(/(?:calendar\s+year|tax\s+year)\s+(\d{4})/i);
  if (yearMatch) return parseInt(yearMatch[1]);
  // Last resort: most-frequent 4-digit year — but exclude request/response/processing dates
  // by stripping those lines first
  const stripped = lines
    .filter((l) => !/(?:request|response|processing|received|as of)\s+date/i.test(l))
    .join(" ");
  const yearRange = stripped.match(/\b(20\d{2})\b/g);
  if (yearRange && yearRange.length > 0) {
    const counts: Record<string, number> = {};
    for (const y of yearRange) { counts[y] = (counts[y] ?? 0) + 1; }
    return parseInt(Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]);
  }
  return null;
}

function detectTranscriptType(lines: string[]): string {
  const full = lines.slice(0, 10).join(" ").toLowerCase();
  if (/wage\s+and\s+income/i.test(full)) return "Wage & Income Transcript";
  if (/tax\s+account/i.test(full)) return "Tax Account Transcript";
  if (/record\s+of\s+account/i.test(full)) return "Record of Account Transcript";
  if (/tax\s+return/i.test(full)) return "Tax Return Transcript";
  return "IRS Tax Transcript";
}

function parseW2s(lines: string[]): W2Entry[] {
  const results: W2Entry[] = [];
  for (let i = 0; i < lines.length; i++) {
    const isW2Header =
      /\bW-?2\b/i.test(lines[i]) &&
      (/employer|wages|ein|wage\s+and\s+tax/i.test(lines[i]) ||
        (i + 1 < lines.length && /employer|wages|ein/i.test(lines[i + 1])));

    if (isW2Header) {
      const block = lines.slice(i, Math.min(i + 25, lines.length)).join("\n");

      const einMatch = block.match(/(?:EIN|employer\s+id)[:\s#]*(\d{2}-\d{7})/i);
      const employerMatch = block.match(/employer[^:]*:\s*([^\n]+)/i) ??
        block.match(/(?:payer|company)[^:]*:\s*([^\n]+)/i);
      const wagesMatch = block.match(
        /(?:wages[,\s]+tips[^:]*|box\s*1)[:\s]*\$?([\d,]+(?:\.\d{2})?)/i
      ) ?? block.match(/wages[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i);
      const fedMatch = block.match(
        /federal\s+income\s+tax\s+withheld[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      ) ?? block.match(/(?:federal\s+)?withholding[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i);
      const stateMatch = block.match(
        /state\s+income\s+tax[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      );
      const ssWagesMatch = block.match(
        /(?:social\s+security\s+wages|ss\s+wages|box\s*3)[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      );
      const medWagesMatch = block.match(
        /(?:medicare\s+wages|box\s*5)[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      );
      const ssTaxMatch = block.match(
        /(?:social\s+security\s+tax\s+withheld|ss\s+tax|box\s*4)[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      );
      const medTaxMatch = block.match(
        /(?:medicare\s+tax\s+withheld|box\s*6)[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      );
      const retirementMatch = /retirement\s+plan|box\s*13/i.test(block);

      if (einMatch || employerMatch || wagesMatch) {
        results.push({
          employer: employerMatch?.[1]?.trim() ?? "Unknown Employer",
          ein: einMatch?.[1] ?? null,
          wages: wagesMatch ? parseMoney(wagesMatch[1]) : null,
          federalWithheld: fedMatch ? parseMoney(fedMatch[1]) : null,
          stateWithheld: stateMatch ? parseMoney(stateMatch[1]) : null,
          socialSecurityWages: ssWagesMatch ? parseMoney(ssWagesMatch[1]) : null,
          medicareWages: medWagesMatch ? parseMoney(medWagesMatch[1]) : null,
          socialSecurityTax: ssTaxMatch ? parseMoney(ssTaxMatch[1]) : null,
          medicareTax: medTaxMatch ? parseMoney(medTaxMatch[1]) : null,
          retirementPlan: retirementMatch,
        });
      }
    }
  }
  return results;
}

function parse1099s(lines: string[]): Form1099Entry[] {
  const results: Form1099Entry[] = [];
  const form1099Rx = /\b1099-?(NEC|MISC|DIV|INT|G|R|SSA|B|K|S|C|A|LS|LTC|OID|PATR|Q|SA)\b/gi;
  for (let i = 0; i < lines.length; i++) {
    const typeMatch = lines[i].match(form1099Rx);
    if (typeMatch) {
      const block = lines.slice(i, Math.min(i + 15, lines.length)).join("\n");
      const payerMatch = block.match(/payer[^:]*:\s*([^\n]+)/i) ??
        block.match(/(?:company|from)[^:]*:\s*([^\n]+)/i);
      const amountMatch = block.match(
        /(?:nonemployee\s+comp|amount|income|distribution|dividends|interest|proceeds|rents?|royalt)[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      );
      const fedMatch = block.match(
        /federal\s+(?:income\s+)?tax\s+withheld[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i
      ) ?? block.match(/withholding[^:]*:\s*\$?([\d,]+(?:\.\d{2})?)/i);
      results.push({
        type: typeMatch[0].toUpperCase().replace("1099", "1099-").replace("1099--", "1099-"),
        payer: payerMatch?.[1]?.trim() ?? "Unknown Payer",
        amount: amountMatch ? parseMoney(amountMatch[1]) : null,
        federalWithheld: fedMatch ? parseMoney(fedMatch[1]) : null,
      });
    }
  }
  return results;
}

// IRS transaction code descriptions (most common)
const IRS_CODES: Record<string, string> = {
  "150": "Tax return filed", "610": "Deposit", "800": "Refund reversed",
  "806": "W-2 / 1099 withholding", "810": "Refund freeze",
  "811": "Refund freeze released", "846": "Refund issued",
  "290": "Additional tax assessed", "291": "Tax abated",
  "300": "Additional tax assessed (exam)", "301": "Tax abated (exam)",
  "420": "Examination indicator", "421": "Examination closed",
  "460": "Extension of time to file", "470": "Claim pending",
  "480": "Offer in compromise pending", "494": "OIC accepted",
  "500": "Installment agreement", "520": "Litigation pending",
  "530": "Uncollectible status", "540": "Currently not collectible",
  "570": "Additional liability pending", "571": "Liability resolved",
  "582": "Federal tax lien filed", "583": "Lien released",
  "601": "Innocent spouse claim filed", "602": "Innocent spouse relief granted",
  "620": "Designated payment", "640": "Tax assessed",
  "670": "Payment applied", "680": "Penalty waived",
  "690": "Penalty abated", "700": "Failure-to-file penalty",
  "710": "Failure-to-pay penalty", "720": "Interest charged",
  "730": "Interest abated", "740": "Duplicate return",
  "766": "Credit to account", "768": "Earned income credit",
  "820": "Credit transferred",
  "830": "Overpayment transferred", "840": "Manual refund",
  "898": "Refund applied to debt", "971": "Notice issued",
  "972": "Notice withdrawn", "976": "Duplicate return filed",
};

function parseIrsTransactions(lines: string[]): IrsTransaction[] {
  const results: IrsTransaction[] = [];
  let inTransactions = false;

  for (let i = 0; i < lines.length; i++) {
    const joined2 = lines.slice(i, Math.min(i + 2, lines.length)).join(" ");
    if (/\bTRANSACTIONS?\b/i.test(joined2) && /CODE|EXPLANATION|CYCLE|DATE/i.test(joined2)) {
      inTransactions = true;
      continue;
    }
    if (!inTransactions) continue;

    // A transaction starts with a 3-digit IRS code
    const codeLine = lines[i].match(/^\s*(\d{3})\s*$/);
    if (!codeLine) continue;

    const code = codeLine[1];
    // Collect the next ~8 lines as the explanation block
    const block = lines.slice(i + 1, Math.min(i + 9, lines.length));
    const blockText = block.join(" ");

    // Find date (MM-DD-YYYY)
    const dateMatch = blockText.match(/\b(\d{2}-\d{2}-\d{4})\b/);
    const date = dateMatch ? dateMatch[1] : null;

    // Find dollar amount (must have decimal)
    let amount: number | null = null;
    let isCredit = false;
    for (const l of block) {
      const m = l.match(/(-?)\$?([\d,]+\.\d{2})\s*$/);
      if (m) {
        const sign = m[1] === "-" || l.trim().startsWith("-") ? -1 : 1;
        amount = parseFloat(m[2].replace(/,/g, "")) * sign;
        isCredit = sign < 0;
        break;
      }
    }

    // Build explanation from block lines before the date/amount
    const blockDesc = block
      .filter((l) => !/\d{2}-\d{2}-\d{4}/.test(l) && !/^\s*-?\$?[\d,]+\.\d{2}\s*$/.test(l))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    const explanation = IRS_CODES[code] ?? (blockDesc || `Transaction ${code}`);

    results.push({ code, explanation, date, amount, isCredit });
  }

  return results;
}

async function extractPdfText(file: File): Promise<string[]> {
  const buf = await file.arrayBuffer();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfjsLib: any = await import("pdfjs-dist");
  // Always set the worker URL — the conditional guard used here previously could
  // silently skip it when the bundled module shape differs from TS types.
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
  const lines: string[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    // Use streamTextContent + getReader() instead of getTextContent() to avoid
    // pdfjs-dist v5's internal `for await...of ReadableStream` which fails in
    // some bundled environments where ReadableStream isn't async-iterable.
    const stream: ReadableStream<{ items?: unknown[] }> = page.streamTextContent();
    const reader = stream.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const item of (value?.items ?? [])) {
          const obj = item as { str?: unknown };
          const text = typeof obj.str === "string" ? obj.str.trim() : "";
          if (text) lines.push(text);
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
  return lines;
}

function parseTranscript(lines: string[], fileName: string): TaxTranscript {
  const full = lines.join(" ");
  const taxYear = detectTaxYear(lines);
  const transcriptType = detectTranscriptType(lines);

  const filingStatus = findFilingStatus(lines);

  const exemptions = findLineInteger(lines, [/exemptions?/i]);

  // Income section
  const wages = findLineValue(lines, [
    /wages[,\s]+salaries[,\s]+tips/i,
    /wages?\s+and\s+salaries/i,
    /total\s+wages/i,
  ]) ?? extractMoney(full, [
    /wages[,\s]+salaries[,\s]+tips[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const totalIncome = findLineValue(lines, [
    /total\s+income/i,
    /gross\s+income/i,
  ]) ?? extractMoney(full, [
    /total\s+income[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
    /gross\s+income[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const adjustments = findLineValue(lines, [
    /stat(?:utory)?\s+adjust/i,
    /adjustments\s+to\s+income/i,
    /above.?the.?line/i,
  ]) ?? extractMoney(full, [
    /stat(?:utory)?\s+adjust[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const agi = findLineValue(lines, [
    /adjusted\s+gross\s+income/i,
    /\bA\.?G\.?I\.?\b/,
  ]) ?? extractMoney(full, [
    /adjusted\s+gross\s+income[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  // Deductions
  const deductions = findLineValue(lines, [
    /(?:standard|itemized)\s+deduction/i,
    /deductions\s+per\s+return/i,
    /total\s+deductions/i,
  ]) ?? extractMoney(full, [
    /(?:standard|itemized)\s+deduction[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const qualifiedBusinessDeduction = findLineValue(lines, [
    /qualified\s+business\s+(?:income\s+)?deduction/i,
    /\bQBI\b/,
    /section\s+199A/i,
  ]) ?? extractMoney(full, [
    /qualified\s+business[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  // Negative lookahead avoids matching "SE taxable income taxpayer/spouse"
  const taxableIncome = findLineValue(lines, [
    /\btaxable\s+income(?!\s+(?:taxpayer|spouse))/i,
  ]) ?? extractMoney(full, [
    /\btaxable\s+income(?!\s+(?:taxpayer|spouse))[^$\d]*\$([\d,]+\.\d{2})/i,
  ]);

  // Tax computation — "tax per return" is the IRS Account Transcript label
  const incomeTax = findLineValue(lines, [
    /tax\s+per\s+return/i,
    /income\s+tax\s+after\s+credits/i,
    /income\s+tax(?!\s+(?:withheld|credit|payments|taxpayer|spouse))/i,
    /regular\s+tax/i,
  ]) ?? extractMoney(full, [
    /tax\s+per\s+return[^$\d]*\$([\d,]+\.\d{2})/i,
    /income\s+tax\s+after\s+credits[^$\d]*\$([\d,]+\.\d{2})/i,
  ]);

  const alternativeMinimumTax = findLineValue(lines, [
    /alternative\s+minimum\s+tax/i,
    /\bAMT\b/,
  ]) ?? extractMoney(full, [
    /alternative\s+minimum\s+tax[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const selfEmploymentTax = findLineValue(lines, [
    /self.?employment\s+tax/i,
    /\bSE\s+tax\b/i,
  ]) ?? extractMoney(full, [
    /self.?employment\s+tax[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const additionalTax = findLineValue(lines, [
    /additional\s+tax(?:es)?/i,
    /other\s+taxes/i,
    /net\s+investment\s+income\s+tax/i,
  ]) ?? extractMoney(full, [
    /additional\s+taxes?[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const credits = findLineValue(lines, [
    /(?:total\s+)?(?:tax\s+)?credits/i,
    /credits\s+(?:per|from)\s+return/i,
  ]) ?? extractMoney(full, [
    /total\s+credits[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const totalTax = findLineValue(lines, [
    /total\s+tax\b/i,
    /total\s+tax\s+liability/i,
    /\btax\s+liability\b/i,
  ]) ?? extractMoney(full, [
    /total\s+tax[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  // Payments — IRS transcripts use "WITHHOLDING" not "federal income tax withheld"
  const federalWithheld = findLineValue(lines, [
    /\bwithholding\b/i,
    /federal\s+(?:income\s+)?tax\s+withheld/i,
    /total\s+withholding/i,
    /income\s+tax\s+withheld/i,
  ]) ?? extractMoney(full, [
    /withholding[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
    /federal[^$\d]+withheld[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const estimatedTaxPayments = findLineValue(lines, [
    /estimated\s+tax\s+payments/i,
    /estimated\s+payments/i,
    /\bestimated\b.*\bpayments?\b/i,
  ]) ?? extractMoney(full, [
    /estimated[^$\d]+payments?[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const earnedIncomeCredit = findLineValue(lines, [
    /earned\s+income\s+credit/i,
    /\bEIC\b/,
    /\bEITC\b/,
  ]) ?? extractMoney(full, [
    /earned\s+income\s+credit[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const additionalChildTaxCredit = findLineValue(lines, [
    /additional\s+child\s+tax\s+credit/i,
    /\bACTC\b/,
  ]) ?? extractMoney(full, [
    /additional\s+child\s+tax\s+credit[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]);

  const totalPayments = findLineValue(lines, [
    /total\s+payments/i,
    /total\s+credits\s+and\s+payments/i,
  ]) ?? extractMoney(full, [
    /total\s+payments[^$\d]*\$?([\d,]+(?:\.\d{2})?)/i,
  ]) ?? (
    (federalWithheld ?? 0) + (estimatedTaxPayments ?? 0) > 0
      ? (federalWithheld ?? 0) + (estimatedTaxPayments ?? 0)
      : null
  );

  const refundAmount = findLineValue(lines, [
    /refund\s+issued/i,            // IRS Account Transcript: "Refund issued"
    /overpayment(?:\s+refunded)?/i,
    /(?:amount\s+)?refunded/i,
    /refund\s+amount/i,
    /amount\s+to\s+be\s+refunded/i,
  ]) ?? extractMoney(full, [
    /refund\s+issued[^$\d]*\$([\d,]+\.\d{2})/i,
    /overpayment[^$\d]*\$([\d,]+\.\d{2})/i,
  ]);

  const amountOwed = findLineValue(lines, [
    /balance\s+due/i,
    /amount\s+(?:you\s+)?owe[sd]?/i,
    /tax\s+due/i,
    /account\s+balance\b/i,      // IRS Account Transcript shows outstanding balance
  ]) ?? extractMoney(full, [
    /balance\s+due[^$\d]*\$([\d,]+\.\d{2})/i,
    /account\s+balance:[^$\d]*\$([\d,]+\.\d{2})/i,
  ]);

  // "Accrued penalty" in Account Transcript = outstanding penalty, not return penalty
  const penalties = findLineValue(lines, [
    /accrued\s+penalty/i,
    /penalt(?:y|ies)/i,
    /failure\s+to\s+(?:file|pay)/i,
  ]) ?? extractMoney(full, [
    /accrued\s+penalty[^$\d]*\$([\d,]+\.\d{2})/i,
  ]);

  const interest = findLineValue(lines, [
    /accrued\s+interest/i,
    /\binterest\s+(?:assessed|charged|due)\b/i,
    /interest\s+on\s+(?:underpayment|balance)/i,
  ]) ?? extractMoney(full, [
    /accrued\s+interest[^$\d]*\$([\d,]+\.\d{2})/i,
    /interest\s+(?:assessed|charged)[^$\d]*\$([\d,]+\.\d{2})/i,
  ]);

  // Additional income (Tax Return / Wage & Income Transcripts)
  const interestIncome = findLineValue(lines, [/\btaxable\s+interest/i, /interest\s+income/i]) ??
    extractMoney(full, [/taxable\s+interest[^$\d]*\$([\d,]+\.\d{2})/i]);

  const dividendIncome = findLineValue(lines, [/ordinary\s+dividends/i, /total\s+dividends/i]) ??
    extractMoney(full, [/ordinary\s+dividends[^$\d]*\$([\d,]+\.\d{2})/i]);

  const qualifiedDividends = findLineValue(lines, [/qualified\s+dividends/i]) ??
    extractMoney(full, [/qualified\s+dividends[^$\d]*\$([\d,]+\.\d{2})/i]);

  const capitalGains = findLineValue(lines, [/(?:net\s+)?(?:long.term\s+)?capital\s+gain(?!\s+distribut)/i, /schedule\s+d/i]) ??
    extractMoney(full, [/capital\s+gain[^$\d]*\$([\d,]+\.\d{2})/i]);

  const businessIncome = findLineValue(lines, [/schedule\s+c\s+(?:net\s+)?(?:profit|loss)/i, /business\s+(?:income|profit|loss)/i, /self.?employment\s+(?:income|net)/i]) ??
    extractMoney(full, [/schedule\s+c[^$\d]*\$([\d,]+\.\d{2})/i]);

  const rentalRoyaltyIncome = findLineValue(lines, [/schedule\s+e/i, /rental\s+(?:income|real\s+estate)/i, /royalt/i]) ??
    extractMoney(full, [/rental[^$\d]*\$([\d,]+\.\d{2})/i]);

  const socialSecurityIncome = findLineValue(lines, [/(?:taxable\s+)?social\s+security\s+benefits/i, /ssa\s+benefits/i]) ??
    extractMoney(full, [/social\s+security\s+benefits[^$\d]*\$([\d,]+\.\d{2})/i]);

  const iraDistributions = findLineValue(lines, [/ira\s+distributions/i, /ira\s+taxable\s+amount/i]) ??
    extractMoney(full, [/ira\s+distributions[^$\d]*\$([\d,]+\.\d{2})/i]);

  const pensionIncome = findLineValue(lines, [/pensions?\s+(?:and\s+)?annuit/i, /pension\s+taxable/i]) ??
    extractMoney(full, [/pension[^$\d]*\$([\d,]+\.\d{2})/i]);

  const otherIncome = findLineValue(lines, [/other\s+income/i, /additional\s+income/i]) ??
    extractMoney(full, [/other\s+income[^$\d]*\$([\d,]+\.\d{2})/i]);

  // Adjustments (above-the-line deductions)
  const studentLoanInterest = findLineValue(lines, [/student\s+loan\s+interest/i]) ??
    extractMoney(full, [/student\s+loan\s+interest[^$\d]*\$([\d,]+\.\d{2})/i]);

  const iraDeduction = findLineValue(lines, [/ira\s+deduction/i]) ??
    extractMoney(full, [/ira\s+deduction[^$\d]*\$([\d,]+\.\d{2})/i]);

  const selfEmployedHealthInsurance = findLineValue(lines, [/self.?employed\s+health\s+insurance/i]) ??
    extractMoney(full, [/self.?employed\s+health[^$\d]*\$([\d,]+\.\d{2})/i]);

  // Deduction type — Tax Return Transcripts label this explicitly
  const stdDeductionLine = findLineValue(lines, [/\bstandard\s+deduction\b/i]) ??
    extractMoney(full, [/\bstandard\s+deduction[^$\d]*\$([\d,]+\.\d{2})/i]);
  const itemizedDeductionLine = findLineValue(lines, [/itemized\s+deductions/i]) ??
    extractMoney(full, [/itemized\s+deductions[^$\d]*\$([\d,]+\.\d{2})/i]);
  const deductionType: "Standard" | "Itemized" | null =
    stdDeductionLine != null ? "Standard" : itemizedDeductionLine != null ? "Itemized" : null;

  const saltDeduction = findLineValue(lines, [/state\s+(?:and\s+)?local\s+taxes/i, /\bSALT\b/]) ??
    extractMoney(full, [/state\s+(?:and\s+)?local\s+taxes[^$\d]*\$([\d,]+\.\d{2})/i]);

  const mortgageInterest = findLineValue(lines, [/(?:home\s+)?mortgage\s+interest/i]) ??
    extractMoney(full, [/mortgage\s+interest[^$\d]*\$([\d,]+\.\d{2})/i]);

  const charitableContributions = findLineValue(lines, [/(?:gifts\s+to\s+)?charit/i, /charitable\s+contributions/i]) ??
    extractMoney(full, [/charit[^$\d]*\$([\d,]+\.\d{2})/i]);

  // Credits detail
  const childTaxCredit = findLineValue(lines, [/child\s+tax\s+credit(?!\s+and\s+dependent)/i, /\bCTC\b/]) ??
    extractMoney(full, [/child\s+tax\s+credit[^$\d]*\$([\d,]+\.\d{2})/i]);

  const childDependentCareCredit = findLineValue(lines, [/child\s+and\s+dependent\s+care/i, /dependent\s+care\s+credit/i]) ??
    extractMoney(full, [/child\s+and\s+dependent\s+care[^$\d]*\$([\d,]+\.\d{2})/i]);

  const educationCredit = findLineValue(lines, [/(?:american\s+opportunity|lifetime\s+learning)\s+credit/i, /education\s+credit/i]) ??
    extractMoney(full, [/education\s+credit[^$\d]*\$([\d,]+\.\d{2})/i]);

  const retirementSavingsCredit = findLineValue(lines, [/retirement\s+savings\s+contributions?\s+credit/i, /saver.?s\s+credit/i]) ??
    extractMoney(full, [/retirement\s+savings[^$\d]*\$([\d,]+\.\d{2})/i]);

  const foreignTaxCredit = findLineValue(lines, [/foreign\s+tax\s+credit/i]) ??
    extractMoney(full, [/foreign\s+tax\s+credit[^$\d]*\$([\d,]+\.\d{2})/i]);

  // Other taxes
  const netInvestmentIncomeTax = findLineValue(lines, [/net\s+investment\s+income\s+tax/i, /\bNIIT\b/]) ??
    extractMoney(full, [/net\s+investment\s+income\s+tax[^$\d]*\$([\d,]+\.\d{2})/i]);

  const additionalMedicareTax = findLineValue(lines, [/additional\s+medicare\s+tax/i]) ??
    extractMoney(full, [/additional\s+medicare\s+tax[^$\d]*\$([\d,]+\.\d{2})/i]);

  const w2s = parseW2s(lines);
  const form1099s = parse1099s(lines);
  const transactions = parseIrsTransactions(lines);

  return {
    id: crypto.randomUUID(),
    fileName,
    taxYear,
    transcriptType,
    parsedAt: new Date().toISOString(),
    filingStatus,
    exemptions,
    wages,
    totalIncome,
    adjustments,
    agi,
    deductions,
    qualifiedBusinessDeduction,
    taxableIncome,
    incomeTax,
    alternativeMinimumTax,
    selfEmploymentTax,
    additionalTax,
    credits,
    totalTax,
    federalWithheld,
    estimatedTaxPayments,
    earnedIncomeCredit,
    additionalChildTaxCredit,
    totalPayments,
    refundAmount,
    amountOwed,
    penalties,
    interest,
    transactions,
    w2s,
    form1099s,
    rawLines: lines,
    interestIncome,
    dividendIncome,
    qualifiedDividends,
    capitalGains,
    businessIncome,
    rentalRoyaltyIncome,
    socialSecurityIncome,
    iraDistributions,
    pensionIncome,
    otherIncome,
    studentLoanInterest,
    iraDeduction,
    selfEmployedHealthInsurance,
    deductionType,
    saltDeduction,
    mortgageInterest,
    charitableContributions,
    childTaxCredit,
    childDependentCareCredit,
    educationCredit,
    retirementSavingsCredit,
    foreignTaxCredit,
    netInvestmentIncomeTax,
    additionalMedicareTax,
  };
}

// ── Storage ────────────────────────────────────────────────────────────────────

function loadLocalTranscripts(): TaxTranscript[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

function toDbRow(t: TaxTranscript, userId: string) {
  return {
    id: t.id,
    user_id: userId,
    tax_year: t.taxYear ?? null,
    transcript_type: t.transcriptType ?? null,
    file_name: t.fileName ?? null,
    parsed_at: t.parsedAt ?? null,
    // The PDF's full text (names, addresses, ID digits) stays in this browser
    // tab only. What reaches the database is the parsed numbers, nothing else.
    data: { ...t, rawLines: [] } as unknown as Record<string, unknown>,
  };
}

// ── Formatting ─────────────────────────────────────────────────────────────────

function money(n: number | null | undefined): string {
  if (n == null) return "—";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

type FieldDef = {
  label: string;
  value: string | null | undefined;
  green?: boolean;
  red?: boolean;
  indent?: boolean;
};

function Field({ label, value, green, red, indent }: FieldDef) {
  if (value == null || value === "—") return null;
  return (
    <div className={`bg-surface rounded-lg p-2.5 ${indent ? "border-l-2 border-border" : ""}`}>
      <p className="text-[10px] font-medium text-faint uppercase tracking-wide">{label}</p>
      <p className={`text-sm font-semibold mt-0.5 ${green ? "text-pos" : red ? "text-neg" : "text-foreground"}`}>
        {value}
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h4 className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">{title}</h4>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{children}</div>
    </div>
  );
}

function SectionSep() {
  return <div className="col-span-2 sm:col-span-3 border-t border-border my-1" />;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function TaxTranscriptReader() {
  const [transcripts, setTranscripts] = useState<TaxTranscript[]>([]);
  const [selected, setSelected] = useState<TaxTranscript | null>(null);
  const [parsing, setParsing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const sbRef = useRef(createClient());
  const userIdRef = useRef<string | null>(null);

  const handleFiles = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setParsing(true);
    setError(null);
    const added: TaxTranscript[] = [];
    for (const file of Array.from(files)) {
      try {
        const lines = await extractPdfText(file);
        if (lines.length === 0) throw new Error("No text found — the PDF may be scanned/image-based.");
        const transcript = parseTranscript(lines, file.name);
        added.push(transcript);
      } catch (e) {
        setError((e instanceof Error ? e.message : String(e)));
      }
    }
    if (added.length > 0) {
      // Sign-in may not have finished loading yet; ask for it now rather than
      // show the transcript and quietly never store it.
      const uid = userIdRef.current ?? (await sbRef.current.auth.getUser()).data.user?.id ?? null;
      if (uid) {
        userIdRef.current = uid;
        const { error: saveErr } = await sbRef.current
          .from("tax_transcripts")
          .upsert(added.map((t) => toDbRow(t, uid)), { onConflict: "id" });
        if (saveErr) setError(`Couldn't save to your account (${saveErr.message}). It shows now but will be gone after a reload.`);
      } else {
        setError("You're not signed in, so this transcript shows now but isn't saved.");
      }
      setTranscripts((prev) => {
        const merged = [...added, ...prev].sort((a, b) => (b.taxYear ?? 0) - (a.taxYear ?? 0));
        return merged;
      });
      setSelected(added[0]);
    }
    setParsing(false);
  }, []);

  async function deleteTranscript(id: string) {
    const updated = transcripts.filter((t) => t.id !== id);
    if (userIdRef.current) {
      await sbRef.current.from("tax_transcripts").delete().eq("id", id).eq("user_id", userIdRef.current);
    }
    setTranscripts(updated);
    if (selected?.id === id) setSelected(updated[0] ?? null);
  }

  // Re-parse all saved transcripts to pick up new fields
  function migrateTranscript(t: TaxTranscript): TaxTranscript {
    return {
      ...t,
      wages: t.wages ?? null,
      adjustments: t.adjustments ?? null,
      deductions: t.deductions ?? null,
      qualifiedBusinessDeduction: t.qualifiedBusinessDeduction ?? null,
      incomeTax: t.incomeTax ?? null,
      alternativeMinimumTax: t.alternativeMinimumTax ?? null,
      additionalTax: t.additionalTax ?? null,
      credits: t.credits ?? null,
      earnedIncomeCredit: t.earnedIncomeCredit ?? null,
      additionalChildTaxCredit: t.additionalChildTaxCredit ?? null,
      penalties: t.penalties ?? null,
      interest: t.interest ?? null,
      exemptions: t.exemptions ?? null,
      transactions: (t as TaxTranscript & { transactions?: IrsTransaction[] }).transactions ?? [],
      w2s: (t.w2s ?? []).map((w) => ({
        ...w,
        socialSecurityWages: w.socialSecurityWages ?? null,
        medicareWages: w.medicareWages ?? null,
        socialSecurityTax: w.socialSecurityTax ?? null,
        medicareTax: w.medicareTax ?? null,
        retirementPlan: w.retirementPlan ?? false,
      })),
      form1099s: (t.form1099s ?? []).map((f) => ({
        ...f,
        federalWithheld: (f as Form1099Entry & { federalWithheld?: number | null }).federalWithheld ?? null,
      })),
      interestIncome: t.interestIncome ?? null,
      dividendIncome: t.dividendIncome ?? null,
      qualifiedDividends: t.qualifiedDividends ?? null,
      capitalGains: t.capitalGains ?? null,
      businessIncome: t.businessIncome ?? null,
      rentalRoyaltyIncome: t.rentalRoyaltyIncome ?? null,
      socialSecurityIncome: t.socialSecurityIncome ?? null,
      iraDistributions: t.iraDistributions ?? null,
      pensionIncome: t.pensionIncome ?? null,
      otherIncome: t.otherIncome ?? null,
      studentLoanInterest: t.studentLoanInterest ?? null,
      iraDeduction: t.iraDeduction ?? null,
      selfEmployedHealthInsurance: t.selfEmployedHealthInsurance ?? null,
      deductionType: t.deductionType ?? null,
      saltDeduction: t.saltDeduction ?? null,
      mortgageInterest: t.mortgageInterest ?? null,
      charitableContributions: t.charitableContributions ?? null,
      childTaxCredit: t.childTaxCredit ?? null,
      childDependentCareCredit: t.childDependentCareCredit ?? null,
      educationCredit: t.educationCredit ?? null,
      retirementSavingsCredit: t.retirementSavingsCredit ?? null,
      foreignTaxCredit: t.foreignTaxCredit ?? null,
      netInvestmentIncomeTax: t.netInvestmentIncomeTax ?? null,
      additionalMedicareTax: t.additionalMedicareTax ?? null,
    };
  }

  // Load from Supabase on mount; migrate any localStorage leftovers
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const sb = sbRef.current;
      const { data: { user } } = await sb.auth.getUser();
      if (cancelled) return;
      const uid = user?.id ?? null;
      userIdRef.current = uid;

      // Migrate localStorage → Supabase (one-time)
      if (uid) {
        const local = loadLocalTranscripts();
        if (local.length > 0) {
          const { error: migErr } = await sb.from("tax_transcripts").upsert(
            local.map((t) => toDbRow(migrateTranscript(t), uid)),
            { onConflict: "id" }
          );
          // Keep the device copy until the account copy is saved.
          if (!migErr) localStorage.removeItem(STORAGE_KEY);
        }
      }

      // Load all from DB
      if (uid) {
        const { data, error: dbErr } = await sb
          .from("tax_transcripts")
          .select("data")
          .eq("user_id", uid)
          .order("tax_year", { ascending: false });
        if (cancelled) return;
        if (!dbErr && data) {
          const rows = data.map((r) => migrateTranscript(r.data as TaxTranscript));
          // Re-upsert any rows that changed shape during migration
          const changed = rows.filter((r, i) => JSON.stringify(r) !== JSON.stringify(data[i].data));
          if (changed.length > 0) {
            await sb.from("tax_transcripts").upsert(
              changed.map((t) => toDbRow(t, uid)),
              { onConflict: "id" }
            );
          }
          setTranscripts(rows);
          setSelected((s) => s ?? rows[0] ?? null);
        }
      }

      setLoading(false);
    }
    load();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-4">
      {/* Upload zone */}
      <div
        className="border-2 border-dashed border-border rounded-xl p-6 text-center cursor-pointer hover:border-emerald-400 hover:bg-pos/10 transition-colors"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf"
          multiple
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <div className="flex flex-col items-center gap-2">
          <svg className="w-8 h-8 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          {parsing ? (
            <p className="text-sm text-pos font-medium">Parsing transcript…</p>
          ) : (
            <>
              <p className="text-sm font-medium text-muted">Drop IRS tax transcript PDF here</p>
              <p className="text-xs text-faint">Parsed entirely in your browser — never uploaded</p>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="text-sm text-neg bg-neg/10 border border-neg/30 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {loading && (
        <p className="text-sm text-faint text-center py-4">Loading transcripts…</p>
      )}

      {!loading && transcripts.length === 0 && !parsing && (
        <p className="text-sm text-faint text-center py-4">
          No transcripts yet. Upload a PDF from the IRS portal above.
        </p>
      )}

      {transcripts.length > 0 && (
        <div className="flex gap-4">
          {/* Year list */}
          <div className="w-44 shrink-0 space-y-1">
            {transcripts.map((t) => (
              <button
                key={t.id}
                onClick={() => setSelected(t)}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors ${
                  selected?.id === t.id
                    ? "bg-pos/10 text-pos font-semibold"
                    : "text-muted hover:bg-surface"
                }`}
              >
                <div className="font-medium">{t.taxYear ?? "Unknown Year"}</div>
                <div className="text-xs text-faint truncate">{t.transcriptType.replace("Transcript", "").trim()}</div>
              </button>
            ))}
          </div>

          {/* Detail panel */}
          {selected && (() => {
            const effectiveRate = (selected.incomeTax != null && selected.agi != null && selected.agi > 0)
              ? ((selected.incomeTax / selected.agi) * 100).toFixed(1) + "%"
              : null;
            const marginalBracket = (selected.taxableIncome != null && selected.filingStatus && selected.taxYear)
              ? getMarginalBracket(selected.taxableIncome, selected.filingStatus, selected.taxYear)
              : null;
            const withholdingDiff = (selected.federalWithheld != null && selected.incomeTax != null)
              ? selected.federalWithheld - selected.incomeTax
              : null;

            // Deduction label + implied deduction logic
            const impliedDeduction = (selected.agi != null && selected.taxableIncome != null)
              ? selected.agi - selected.taxableIncome
              : null;
            const stdDedAmt = (selected.filingStatus && selected.taxYear)
              ? (STANDARD_DEDUCTIONS[selected.taxYear] ?? STANDARD_DEDUCTIONS[2024])?.[selected.filingStatus] ?? null
              : null;
            const impliedDeductionType = (impliedDeduction != null && stdDedAmt != null)
              ? (Math.abs(impliedDeduction - stdDedAmt) < 100 ? "Standard" : impliedDeduction > stdDedAmt ? "Itemized" : "Standard")
              : null;

            return (
              <div className="flex-1 min-w-0 space-y-5">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-foreground">
                      {selected.taxYear ? `Tax Year ${selected.taxYear}` : "Unknown Year"}
                    </h3>
                    <p className="text-xs text-faint">{selected.transcriptType} · {selected.fileName}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => deleteTranscript(selected.id)}
                      className="text-xs text-faint hover:text-neg transition-colors"
                    >
                      Remove
                    </button>
                  </div>
                </div>

                {/* Summary Banner */}
                <div className="bg-inverted rounded-xl p-4 text-white">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <p className="text-[10px] text-faint uppercase tracking-wide">Filing Status</p>
                      <p className="text-sm font-semibold mt-0.5">{selected.filingStatus ?? "—"}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-faint uppercase tracking-wide">Effective Rate (on AGI)</p>
                      <p className="text-sm font-semibold mt-0.5">{effectiveRate ?? "—"}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-faint uppercase tracking-wide">Marginal Bracket</p>
                      <p className="text-sm font-semibold mt-0.5">{marginalBracket != null ? `${marginalBracket}%` : "—"}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-faint uppercase tracking-wide">Withholding Status</p>
                      {withholdingDiff != null ? (
                        withholdingDiff >= 0
                          ? <p className="text-sm font-semibold mt-0.5 text-pos">Over-withheld by {money(withholdingDiff)}</p>
                          : <p className="text-sm font-semibold mt-0.5 text-neg">Under-withheld by {money(Math.abs(withholdingDiff))}</p>
                      ) : (
                        <p className="text-sm font-semibold mt-0.5">—</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Transcript type callout */}
                <div className="bg-accent/10 border border-accent/30 rounded-lg px-3 py-2 text-xs text-accent">
                  This is a Tax Account Transcript — it shows summary figures only. For itemized deductions, each credit, and schedule breakdowns, download a Tax Return Transcript from IRS.gov and upload it above.
                </div>

                {/* Income Breakdown */}
                <Section title="Income Breakdown">
                  <Field label="Wages & Salaries" value={money(selected.wages)} />
                  <Field label="Business Income (Sch C)" value={money(selected.businessIncome)} />
                  <Field label="Capital Gains" value={money(selected.capitalGains)} />
                  <Field label="Rental / Royalty Income (Sch E)" value={money(selected.rentalRoyaltyIncome)} />
                  <Field label="Interest Income" value={money(selected.interestIncome)} />
                  <Field label="Dividend Income (Ordinary)" value={money(selected.dividendIncome)} />
                  <Field label="Qualified Dividends" value={money(selected.qualifiedDividends)} indent />
                  <Field label="IRA Distributions" value={money(selected.iraDistributions)} />
                  <Field label="Pension / Annuity" value={money(selected.pensionIncome)} />
                  <Field label="Social Security" value={money(selected.socialSecurityIncome)} />
                  <Field label="Other Income" value={money(selected.otherIncome)} />
                  <Field label="Total Income" value={money(selected.totalIncome)} />
                  <SectionSep />
                  <Field label="Student Loan Interest Deduction" value={money(selected.studentLoanInterest)} indent />
                  <Field label="IRA Deduction" value={money(selected.iraDeduction)} indent />
                  <Field label="SE Health Insurance Deduction" value={money(selected.selfEmployedHealthInsurance)} indent />
                  <Field label="All Adjustments to Income" value={money(selected.adjustments)} indent />
                  <div className="col-span-2 sm:col-span-3 bg-pos/10 border border-pos/30 rounded-lg p-2.5">
                    <p className="text-[10px] font-medium text-pos uppercase tracking-wide">Adjusted Gross Income (AGI)</p>
                    <p className="text-sm font-bold text-pos mt-0.5">{money(selected.agi)}</p>
                  </div>
                </Section>

                {/* Deductions */}
                <Section title="Deductions">
                  {selected.deductionType === "Standard" || (!selected.deductionType && impliedDeductionType === "Standard") ? (
                    <Field
                      label="Standard Deduction"
                      value={money(selected.deductions ?? stdDedAmt)}
                    />
                  ) : selected.deductionType === "Itemized" ? (
                    <Field label="Itemized Deductions" value={money(selected.deductions)} />
                  ) : impliedDeduction != null ? (
                    <div className="col-span-2 sm:col-span-3 bg-surface rounded-lg p-2.5 text-xs text-muted">
                      <span className="font-medium">Implied Deduction</span> = AGI − Taxable Income = <strong>{money(impliedDeduction)}</strong>
                      {stdDedAmt != null && (
                        <span className="ml-1 text-faint">
                          (Standard deduction for {selected.filingStatus} {selected.taxYear} was {money(stdDedAmt)} — this appears to be {impliedDeductionType ?? "unknown"})
                        </span>
                      )}
                    </div>
                  ) : null}
                  <Field label="SALT Deduction" value={money(selected.saltDeduction)} indent />
                  <Field label="Mortgage Interest" value={money(selected.mortgageInterest)} indent />
                  <Field label="Charitable Contributions" value={money(selected.charitableContributions)} indent />
                  <Field label="QBI Deduction (Sec 199A)" value={money(selected.qualifiedBusinessDeduction)} indent />
                  <div className="col-span-2 sm:col-span-3 bg-pos/10 border border-pos/30 rounded-lg p-2.5">
                    <p className="text-[10px] font-medium text-pos uppercase tracking-wide">Taxable Income</p>
                    <p className="text-sm font-bold text-pos mt-0.5">{money(selected.taxableIncome)}</p>
                  </div>
                </Section>

                {/* Tax Computation */}
                <Section title="Tax Computation">
                  <Field label="Income Tax (before credits)" value={money(selected.incomeTax)} />
                  <Field label="Alternative Minimum Tax" value={money(selected.alternativeMinimumTax)} indent />
                  <Field label="SE Tax" value={money(selected.selfEmploymentTax)} indent />
                  <Field label="Net Investment Income Tax" value={money(selected.netInvestmentIncomeTax)} indent />
                  <Field label="Additional Medicare Tax" value={money(selected.additionalMedicareTax)} indent />
                  <Field label="Additional Taxes" value={money(selected.additionalTax)} indent />
                  <SectionSep />
                  <Field label="Child Tax Credit" value={money(selected.childTaxCredit)} indent />
                  <Field label="Child & Dependent Care Credit" value={money(selected.childDependentCareCredit)} indent />
                  <Field label="Education Credit" value={money(selected.educationCredit)} indent />
                  <Field label="Earned Income Credit (EIC)" value={money(selected.earnedIncomeCredit)} indent />
                  <Field label="Retirement Savings Credit" value={money(selected.retirementSavingsCredit)} indent />
                  <Field label="Foreign Tax Credit" value={money(selected.foreignTaxCredit)} indent />
                  <Field label="Additional Child Tax Credit" value={money(selected.additionalChildTaxCredit)} indent />
                  <Field label="Total Credits" value={money(selected.credits)} indent />
                  <div className="col-span-2 sm:col-span-3 bg-neg/10 border border-neg/30 rounded-lg p-2.5">
                    <p className="text-[10px] font-medium text-neg uppercase tracking-wide">Total Tax / Tax Per Return</p>
                    <p className="text-sm font-bold text-neg mt-0.5">{money(selected.totalTax)}</p>
                  </div>
                </Section>

                {/* Payments */}
                <Section title="Payments">
                  <Field label="Federal Withheld" value={money(selected.federalWithheld)} />
                  <Field label="Estimated Tax Payments" value={money(selected.estimatedTaxPayments)} />
                  <div className="col-span-2 sm:col-span-3 bg-surface border border-border rounded-lg p-2.5">
                    <p className="text-[10px] font-medium text-muted uppercase tracking-wide">Total Payments</p>
                    <p className="text-sm font-bold text-foreground mt-0.5">{money(selected.totalPayments)}</p>
                  </div>
                </Section>

                {/* Result */}
                <Section title="Result">
                  {selected.refundAmount != null && (
                    <div className="col-span-2 sm:col-span-3 bg-pos/10 border border-pos/30 rounded-lg p-2.5">
                      <p className="text-[10px] font-medium text-pos uppercase tracking-wide">Refund</p>
                      <p className="text-sm font-bold text-pos mt-0.5">{money(selected.refundAmount)}</p>
                    </div>
                  )}
                  {selected.amountOwed != null && (
                    <div className="col-span-2 sm:col-span-3 bg-neg/10 border border-neg/30 rounded-lg p-2.5">
                      <p className="text-[10px] font-medium text-neg uppercase tracking-wide">Amount Owed</p>
                      <p className="text-sm font-bold text-neg mt-0.5">{money(selected.amountOwed)}</p>
                    </div>
                  )}
                  {selected.penalties != null && selected.penalties > 0 && (
                    <Field label="Penalties" value={money(selected.penalties)} red />
                  )}
                  {selected.interest != null && selected.interest > 0 && (
                    <Field label="Interest" value={money(selected.interest)} red />
                  )}
                </Section>

                {/* IRS Transactions */}
                {(selected.transactions?.length ?? 0) > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">IRS Transaction History</h4>
                    <div className="border border-border rounded-lg overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-surface">
                          <tr>
                            <th className="text-left px-2 py-1.5 text-faint font-medium">Code</th>
                            <th className="text-left px-2 py-1.5 text-faint font-medium">Description</th>
                            <th className="text-left px-2 py-1.5 text-faint font-medium">Date</th>
                            <th className="text-right px-2 py-1.5 text-faint font-medium">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {selected.transactions.map((tx, i) => (
                            <tr key={i} className="hover:bg-surface/50">
                              <td className="px-2 py-1.5 font-mono text-muted">{tx.code}</td>
                              <td className="px-2 py-1.5 text-foreground">{tx.explanation}</td>
                              <td className="px-2 py-1.5 text-faint">{tx.date ?? "—"}</td>
                              <td className={`px-2 py-1.5 text-right font-medium tabular-nums ${
                                tx.isCredit ? "text-pos" : tx.amount && tx.amount > 0 ? "text-foreground" : "text-faint"
                              }`}>
                                {tx.amount != null ? money(tx.amount) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* W-2s */}
                {(selected.w2s?.length ?? 0) > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">W-2 Wages</h4>
                    <div className="space-y-2">
                      {selected.w2s.map((w, i) => (
                        <div key={i} className="bg-card border border-border rounded-lg px-3 py-3 text-sm">
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <div>
                              <span className="font-medium text-foreground">{w.employer}</span>
                              {w.ein && <span className="ml-2 text-xs text-faint">EIN {w.ein}</span>}
                              {w.retirementPlan && (
                                <span className="ml-2 text-xs bg-accent/10 text-accent px-1.5 py-0.5 rounded">Retirement Plan</span>
                              )}
                            </div>
                            {w.wages != null && (
                              <span className="font-semibold text-foreground shrink-0">{money(w.wages)}</span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-xs text-muted">
                            {w.federalWithheld != null && <span>Fed withheld: {money(w.federalWithheld)}</span>}
                            {w.stateWithheld != null && <span>State withheld: {money(w.stateWithheld)}</span>}
                            {w.socialSecurityWages != null && <span>SS wages: {money(w.socialSecurityWages)}</span>}
                            {w.socialSecurityTax != null && <span>SS tax: {money(w.socialSecurityTax)}</span>}
                            {w.medicareWages != null && <span>Medicare wages: {money(w.medicareWages)}</span>}
                            {w.medicareTax != null && <span>Medicare tax: {money(w.medicareTax)}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 1099s */}
                {(selected.form1099s?.length ?? 0) > 0 && (
                  <div>
                    <h4 className="text-xs font-semibold text-muted uppercase tracking-wide mb-2">1099 Income</h4>
                    <div className="space-y-1">
                      {selected.form1099s.map((f, i) => (
                        <div key={i} className="bg-card border border-border rounded-lg px-3 py-2 text-sm flex items-center justify-between gap-2">
                          <div>
                            <span className="font-medium text-foreground">{f.payer}</span>
                            <span className="ml-2 text-xs bg-surface text-muted px-1.5 py-0.5 rounded">{f.type}</span>
                            {f.federalWithheld != null && (
                              <span className="ml-2 text-xs text-faint">Withheld {money(f.federalWithheld)}</span>
                            )}
                          </div>
                          {f.amount != null && (
                            <span className="font-semibold text-foreground shrink-0">{money(f.amount)}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Raw text toggle — only for a transcript read this visit; the saved copy never keeps the text */}
                {(selected.rawLines ?? []).length > 0 && (
                <div>
                  <button
                    onClick={() => setShowRaw((r) => !r)}
                    className="text-xs text-faint hover:text-muted underline transition-colors"
                  >
                    {showRaw ? "Hide" : "Show"} raw extracted text
                  </button>
                  {showRaw && (
                    <pre className="mt-2 p-3 bg-surface border border-border rounded-lg text-[10px] text-muted whitespace-pre-wrap max-h-96 overflow-y-auto">
                      {selected.rawLines.join("\n")}
                    </pre>
                  )}
                </div>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}