// Shared credit-report extractors used by BOTH import paths:
//   • the client-side paste parser (lib/parse-credit-text.ts)
//   • the server-side PDF parser (app/api/parse-credit-report/route.ts)
//
// Experian emits two different line layouts depending on where the text came
// from. Copying the web report concatenates a label with its value on one line
// ("Account nameVERIZON WIRELESS"); the printable/older layout puts the value
// on the next line ("Account name" ⏎ "VERIZON WIRELESS"). Everything here
// handles both so one paste doesn't silently yield nothing.

export type ScoreFactor = {
  title: string;
  bullets: string[];
};

export type ScoreReasons = {
  helping: ScoreFactor[];
  hurting: ScoreFactor[];
};

export type NegativeKind =
  | "collection"
  | "charge_off"
  | "past_due"
  | "late_payment"
  | "potentially_negative";

export type NegativeItem = {
  name: string;
  kind: NegativeKind;
  status: string | null;
  balance: number | null;
  pastDue: number | null;
  accountType: string | null;
  opened: string | null;
  responsibility: string | null;
  closed: boolean;
};

const BULLET_PREFIX = /^[•\-–—*·▪●○]\s*/;

// Page furniture Experian repeats on every page of the report.
const PAGE_FURNITURE = [
  /^Prepared For\b.*Date generated:/i,
  /^Prepared For$/i,
  /^Date generated:/i,
  /^Personal & confidential$/i,
  /^\d+\/\d+\/\d+,/,
  /^https?:\/\//i,
];

export function isPageFurniture(line: string): boolean {
  return PAGE_FURNITURE.some((re) => re.test(line));
}

export function cleanLines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/ /g, " ").trim())
    .filter((l) => l.length > 0 && !isPageFurniture(l));
}

export function parseMoneyLoose(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = s.match(/-?\$?\s*([\d,]+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const v = parseFloat(m[1].replace(/,/g, ""));
  return isNaN(v) ? null : v;
}

// ── Score factors ("What's helping" / "What's hurting") ──────────────────────

const HELPING_RE = /^What[’'`]?s helping\b(.*)$/i;
const HURTING_RE = /^What[’'`]?s hurting\b(.*)$/i;
const FACTORS_END_RE =
  /^(Disclaimer|About your FICO|Credit scores|Inquiries|Public records?|Collection accounts|Open accounts|Closed accounts)\b/i;

// Inside a factor section a line is either the factor's short title or one of
// its explanation bullets. Titles are short label-ish phrases ("High credit
// usage"); bullets are sentences, data lines with a colon, or marked with a
// bullet glyph.
function looksLikeFactorTitle(raw: string): boolean {
  if (BULLET_PREFIX.test(raw)) return false;
  const t = raw.trim();
  if (t.length === 0 || t.length > 45) return false;
  if (t.includes(":")) return false;
  if (/[.!?]$/.test(t)) return false;
  return true;
}

function collectFactors(lines: string[], from: number, stopAt: number): ScoreFactor[] {
  const factors: ScoreFactor[] = [];
  for (let i = from; i < stopAt; i++) {
    const raw = lines[i];
    const text = raw.replace(BULLET_PREFIX, "").trim();
    if (!text) continue;
    if (looksLikeFactorTitle(raw)) {
      factors.push({ title: text, bullets: [] });
    } else if (factors.length > 0) {
      factors[factors.length - 1].bullets.push(text);
    }
  }
  return factors.filter((f) => f.title.length > 1);
}

export function extractScoreReasons(text: string): ScoreReasons | null {
  const lines = cleanLines(text);

  let helpingAt = -1;
  let hurtingAt = -1;
  let helpingInline = "";
  let hurtingInline = "";

  for (let i = 0; i < lines.length; i++) {
    if (helpingAt < 0) {
      const m = lines[i].match(HELPING_RE);
      if (m) {
        helpingAt = i;
        helpingInline = (m[1] ?? "").trim();
        continue;
      }
    }
    if (hurtingAt < 0) {
      const m = lines[i].match(HURTING_RE);
      if (m) {
        hurtingAt = i;
        hurtingInline = (m[1] ?? "").trim();
      }
    }
  }

  if (helpingAt < 0 && hurtingAt < 0) return null;

  function endOfSection(start: number, hardStop: number): number {
    for (let i = start + 1; i < hardStop; i++) {
      if (FACTORS_END_RE.test(lines[i])) return i;
    }
    return hardStop;
  }

  const helping: ScoreFactor[] = [];
  const hurting: ScoreFactor[] = [];

  if (helpingAt >= 0) {
    const hardStop = hurtingAt > helpingAt ? hurtingAt : lines.length;
    if (helpingInline) helping.push({ title: helpingInline, bullets: [] });
    helping.push(...collectFactors(lines, helpingAt + 1, endOfSection(helpingAt, hardStop)));
  }
  if (hurtingAt >= 0) {
    if (hurtingInline) hurting.push({ title: hurtingInline, bullets: [] });
    hurting.push(...collectFactors(lines, hurtingAt + 1, endOfSection(hurtingAt, lines.length)));
  }

  if (helping.length === 0 && hurting.length === 0) return null;
  return { helping, hurting };
}

// ── Account blocks ───────────────────────────────────────────────────────────

const ACCOUNT_ANCHOR = /^Account name\s*(.*)$/i;
const BLOCK_END_RE =
  /^(Collection accounts|Public records?|Inquiries|Credit scores|Disclaimer|Account summary|Personal information)\b/i;

export type AccountBlock = {
  name: string;
  /** Lines between the previous block and this one's "Account name" anchor. */
  header: string[];
  /** Lines from the anchor up to the next account / end of the accounts area. */
  body: string[];
  /** Reads a labelled field in either layout, e.g. field("Past due amount"). */
  field: (label: string, notFollowedBy?: RegExp) => string | null;
};

function makeField(body: string[]) {
  return (label: string, notFollowedBy?: RegExp): string | null => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`^${escaped}\\s*(.*)$`, "i");
    for (let i = 0; i < body.length; i++) {
      const m = body[i].match(re);
      if (!m) continue;
      const rest = (m[1] ?? "").trim();
      // Guard against prefix collisions ("Status" vs "Status updated").
      if (notFollowedBy && notFollowedBy.test(rest)) continue;
      if (rest) return rest;
      // Bare label: the value sits on the next line in the printable layout.
      return body[i + 1]?.trim() || null;
    }
    return null;
  };
}

export function findAccountBlocks(lines: string[]): AccountBlock[] {
  const anchors: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (ACCOUNT_ANCHOR.test(lines[i])) anchors.push(i);
  }

  return anchors.map((start, idx) => {
    const nextAnchor = anchors[idx + 1] ?? lines.length;
    let end = nextAnchor;
    for (let i = start + 1; i < nextAnchor; i++) {
      if (BLOCK_END_RE.test(lines[i])) {
        end = i;
        break;
      }
    }

    const inline = (lines[start].match(ACCOUNT_ANCHOR)?.[1] ?? "").trim();
    const name = inline || (lines[start + 1]?.trim() ?? "");

    const prevEnd = idx === 0 ? 0 : (anchors[idx - 1] ?? 0);
    const header = lines.slice(Math.max(prevEnd, start - 14), start);

    const body = lines.slice(start, end);
    return { name, header, body, field: makeField(body) };
  });
}

// ── Report-summary layout (Experian web, Sep 2026) ───────────────────────────
//
// Experian's newer "Your credit reports" page lists open accounts only, grouped
// under section headings, with no "Account name" label at all:
//
//   Credit cards or credit lines
//   BARCLAYS BANK DELAWARE
//   Link card name          ← card-linking prompt, credit cards only
//   Balance
//   $9,733                  ← "-" when Experian has no balance on file
//   Balance updated
//   Sep 06, 2026
//
// It carries no limits, payments, open dates or payment history, so it only
// feeds balance updates — never the per-account report snapshot.

export type SummaryAccount = {
  name: string;
  /** The section heading the account sits under, e.g. "Auto loans or leases". */
  section: string | null;
  balance: number | null;
  updated: string | null;
};

const SUMMARY_SECTION_RE =
  /^(Credit cards or credit lines|Auto loans or leases|Real estate loans|Personal loans|Student loans|Installment loans|Other accounts|Self-reported accounts)$/i;
const SUMMARY_SKIP_RE = /^(Link card name|\||What[’'`]?s this\?)$/i;

export function extractSummaryAccounts(lines: string[]): SummaryAccount[] {
  const out: SummaryAccount[] = [];
  let section: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    if (SUMMARY_SECTION_RE.test(lines[i])) {
      section = lines[i];
      continue;
    }
    if (!/^Balance$/i.test(lines[i]) || !/^Balance updated$/i.test(lines[i + 2] ?? "")) continue;

    let j = i - 1;
    while (j >= 0 && SUMMARY_SKIP_RE.test(lines[j])) j--;
    const name = lines[j]?.trim();
    if (!name || name.length < 2) continue;

    out.push({
      name,
      section,
      balance: parseMoneyLoose(lines[i + 1]),
      updated: parseReportDate(lines[i + 3] ?? ""),
    });
  }
  return out;
}

// ── Negative / derogatory items ──────────────────────────────────────────────

const COLLECTION_RE = /collection/i;
const CHARGE_OFF_RE = /charge[d]?[\s-]?off/i;
const DEROG_STATUS_RE =
  /collection|charge[d]?[\s-]?off|past\s*due|delinquen|repossess|foreclos|derogatory|settled for less|bankrupt/i;
const LATE_MARK_RE = /^(30|60|90|120|150|180)$/;

export function extractNegativeItems(text: string): NegativeItem[] {
  const lines = cleanLines(text);
  const blocks = findAccountBlocks(lines);
  const out: NegativeItem[] = [];
  const seen = new Set<string>();

  for (const b of blocks) {
    if (!b.name || b.name.length < 2) continue;

    const flaggedInHeader = b.header.some((l) => /potentially negative/i.test(l));
    const status = b.field("Status", /^updated/i);
    const pastDue = parseMoneyLoose(b.field("Past due amount"));
    const balance = parseMoneyLoose(b.field("Balance", /^updated/i));

    // Late marks only count inside the payment-history grid — a bare "30"
    // elsewhere in the block would be a term length, not a delinquency.
    const histAt = b.body.findIndex((l) => /^Payment history/i.test(l));
    const hasLateMark =
      histAt >= 0 && b.body.slice(histAt).some((l) => LATE_MARK_RE.test(l));

    const derogStatus = status ? DEROG_STATUS_RE.test(status) : false;
    if (!flaggedInHeader && !derogStatus && !hasLateMark && !(pastDue && pastDue > 0)) {
      continue;
    }

    const kind: NegativeKind =
      status && COLLECTION_RE.test(status)
        ? "collection"
        : status && CHARGE_OFF_RE.test(status)
          ? "charge_off"
          : pastDue && pastDue > 0
            ? "past_due"
            : hasLateMark
              ? "late_payment"
              : "potentially_negative";

    const openClosed = b.field("Open/closed");
    const key = `${b.name.toLowerCase()}|${kind}|${balance ?? ""}|${status ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      name: b.name,
      kind,
      status,
      balance,
      pastDue,
      accountType: b.field("Account type"),
      opened: b.field("Date opened"),
      responsibility: b.field("Responsibility"),
      closed: openClosed ? /^closed/i.test(openClosed) : false,
    });
  }

  // Worst first so the alert leads with the most damaging item.
  const severity: Record<NegativeKind, number> = {
    collection: 0,
    charge_off: 1,
    past_due: 2,
    late_payment: 3,
    potentially_negative: 4,
  };
  return out.sort((a, b) => severity[a.kind] - severity[b.kind]);
}

export const NEGATIVE_KIND_LABEL: Record<NegativeKind, string> = {
  collection: "Collection",
  charge_off: "Charged off",
  past_due: "Past due",
  late_payment: "Late payment",
  potentially_negative: "Potentially negative",
};

// ── Account summary ("At a glance") ──────────────────────────────────────────

export type CreditSummary = {
  openAccounts: number | null;
  closedAccounts: number | null;
  accountsEverLate: number | null;
  collections: number | null;
  averageAccountAge: string | null;
  oldestAccount: string | null;
  creditUsed: number | null;
  creditLimit: number | null;
  usagePct: number | null;
  revolvingDebt: number | null;
  loanDebt: number | null;
  collectionsDebt: number | null;
  totalDebt: number | null;
};

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

function monthIndex(word: string): number {
  const w = word.toLowerCase();
  const exact = MONTH_NAMES.indexOf(w);
  if (exact >= 0) return exact;
  return MONTH_NAMES.findIndex((m) => m.startsWith(w.slice(0, 3)));
}

/** "Dec 10, 2025" → "2025-12-10"; "Jan 2028" → "2028-01-01". */
export function parseReportDate(s: string): string | null {
  const full = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/);
  if (full) {
    const mi = monthIndex(full[1]);
    if (mi >= 0) return `${full[3]}-${String(mi + 1).padStart(2, "0")}-${full[2].padStart(2, "0")}`;
  }
  const monthOnly = s.match(/([A-Za-z]{3,9})\.?\s+(\d{4})/);
  if (monthOnly) {
    const mi = monthIndex(monthOnly[1]);
    if (mi >= 0) return `${monthOnly[2]}-${String(mi + 1).padStart(2, "0")}-01`;
  }
  const numeric = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (numeric) return `${numeric[3]}-${numeric[1].padStart(2, "0")}-${numeric[2].padStart(2, "0")}`;
  return null;
}

export function extractCreditSummary(text: string): CreditSummary | null {
  const lines = cleanLines(text);
  const field = makeField(lines);

  const num = (label: string, notFollowedBy?: RegExp): number | null => {
    const raw = field(label, notFollowedBy);
    if (!raw) return null;
    const m = raw.match(/-?[\d,]+(?:\.\d+)?/);
    if (!m) return null;
    const v = parseFloat(m[0].replace(/,/g, ""));
    return isNaN(v) ? null : v;
  };

  // "Overall credit usage" is followed by chart cruft, then a "75 %" line.
  let usagePct: number | null = null;
  const usageAt = lines.findIndex((l) => /^Overall credit usage$/i.test(l));
  if (usageAt >= 0) {
    for (let i = usageAt + 1; i < Math.min(lines.length, usageAt + 10); i++) {
      const m = lines[i].match(/^(\d{1,3})\s*%$/);
      if (m) {
        usagePct = parseInt(m[1], 10);
        break;
      }
    }
  }

  const creditUsed = parseMoneyLoose(field("Credit used:"));
  const creditLimit = parseMoneyLoose(field("Credit limit:"));
  if (usagePct == null && creditUsed != null && creditLimit && creditLimit > 0) {
    usagePct = Math.round((creditUsed / creditLimit) * 100);
  }

  const summary: CreditSummary = {
    openAccounts: num("Open accounts"),
    closedAccounts: num("Closed accounts"),
    accountsEverLate: num("Accounts ever late"),
    collections: num("Collections", /debt/i),
    averageAccountAge: field("Average account age"),
    oldestAccount: field("Oldest account"),
    creditUsed,
    creditLimit,
    usagePct,
    revolvingDebt: parseMoneyLoose(field("Credit card and credit line debt")),
    loanDebt: parseMoneyLoose(field("Loan debt")),
    collectionsDebt: parseMoneyLoose(field("Collections debt")),
    totalDebt: parseMoneyLoose(field("Total debt")),
  };

  const hasAny = Object.values(summary).some((v) => v !== null);
  return hasAny ? summary : null;
}

// ── Inquiries ────────────────────────────────────────────────────────────────

export type CreditInquiry = {
  name: string;
  date: string | null;
  expires: string | null;
  businessType: string | null;
};

const INQUIRED_RE = /^Inquired on\s+(.+)$/i;
const EXPIRES_RE = /continue on record until\s+([A-Za-z]{3,9}\.?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4})/i;
const BUSINESS_TYPE_RE = /^Business Type:\s*(.+)$/i;

export function extractInquiries(text: string): CreditInquiry[] {
  const lines = cleanLines(text);
  const start = lines.findIndex((l) => /^Inquiries$/i.test(l));

  // No "Inquiries" heading → the classic loop reads nothing and only the
  // report-summary fallback below can match.
  let end = start;
  if (start >= 0) {
    end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      if (/^(Credit scores|Disclaimer|Public records?|Account summary|Open accounts|Closed accounts)\b/i.test(lines[i])) {
        end = i;
        break;
      }
    }
  }

  const out: CreditInquiry[] = [];
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(INQUIRED_RE);
    if (!m) continue;
    const name = lines[i - 1]?.trim();
    if (!name || INQUIRED_RE.test(name)) continue;

    let expires: string | null = null;
    let businessType: string | null = null;
    for (let j = i + 1; j < Math.min(end, i + 10); j++) {
      if (INQUIRED_RE.test(lines[j])) break;
      const e = lines[j].match(EXPIRES_RE);
      if (e) expires = parseReportDate(e[1]);
      const b = lines[j].match(BUSINESS_TYPE_RE);
      if (b) businessType = b[1].trim();
    }

    out.push({ name, date: parseReportDate(m[1]), expires, businessType });
  }

  // Report-summary layout: "CUDL/TECHNOLOGY CU" ⏎ "Inquiry date" ⏎ "May 20, 2026"
  // ⏎ "Removal date" ⏎ "Jun 2028", under a "2inquiries" heading.
  if (out.length === 0) {
    for (let i = 1; i < lines.length; i++) {
      if (!/^Inquiry date$/i.test(lines[i])) continue;
      const name = lines[i - 1]?.trim();
      if (!name) continue;
      const removal = /^Removal date$/i.test(lines[i + 2] ?? "") ? lines[i + 3] : null;
      out.push({
        name,
        date: parseReportDate(lines[i + 1] ?? ""),
        expires: removal ? parseReportDate(removal) : null,
        businessType: null,
      });
    }
  }

  // Newest first.
  return out.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

// ── Per-account snapshot straight off the report ─────────────────────────────
//
// This is what the bureau says, kept separate from debt_accounts (which the app
// keeps live via Plaid). The summary tiles read this so "Total credit cards"
// matches the report the user is looking at.

export type ReportAccountGroup = "credit_card" | "loan" | "business" | "other";

export type ReportAccount = {
  name: string;
  accountType: string | null;
  group: ReportAccountGroup;
  open: boolean;
  balance: number | null;
  creditLimit: number | null;
  monthlyPayment: number | null;
  responsibility: string | null;
  opened: string | null;
  neverLate: boolean;
  /** Bureau said "Responsibility: Authorized user" — someone else's account. */
  authorizedUser: boolean;
  /**
   * Hand-set on the Credit Report page. Wins over what the bureau said, and is
   * carried onto the next import so a correction sticks. `null`/absent = trust
   * the report.
   */
  authorizedUserOverride?: boolean | null;
};

// Experian says "Authorized user"; TransUnion says "Authorized account".
export const AUTHORIZED_USER_RE = /authoriz(?:ed)?\s*(?:user|account)/i;

export function parseAuthorizedUser(responsibility: string | null | undefined): boolean {
  return responsibility ? AUTHORIZED_USER_RE.test(responsibility) : false;
}

/**
 * What the app should treat the account as. The hand-set mark wins; otherwise
 * the report decides. Snapshots saved before this flag existed have no
 * `authorizedUser` on them, so their stored Responsibility line is read
 * directly — no re-import needed to pick those up.
 */
export function isAuthorizedUser(a: {
  authorizedUser?: boolean;
  authorizedUserOverride?: boolean | null;
  responsibility?: string | null;
}): boolean {
  if (a.authorizedUserOverride != null) return a.authorizedUserOverride;
  if (a.authorizedUser != null) return a.authorizedUser;
  return parseAuthorizedUser(a.responsibility);
}

/**
 * Stable identity for one reported account across report dates. Name alone
 * collides (two "CAPITAL ONE" cards); the open date separates them and never
 * changes, unlike the balance or limit.
 */
export function reportAccountKey(a: { name: string; opened?: string | null }): string {
  return `${a.name.trim().toLowerCase().replace(/\s+/g, " ")}|${a.opened ?? ""}`;
}

export const REPORT_GROUP_LABEL: Record<ReportAccountGroup, string> = {
  credit_card: "Credit cards",
  loan: "Loans",
  business: "Business loans",
  other: "Other",
};

function groupFor(accountType: string | null, name: string): ReportAccountGroup {
  const t = `${accountType ?? ""} ${name}`.toLowerCase();
  if (/business/.test(t)) return "business";
  if (/credit card|charge card|revolving|line of credit/.test(t)) return "credit_card";
  if (/auto|mortgage|student|installment|unsecured|\bloan\b/.test(t)) return "loan";
  return "other";
}

export function extractReportAccounts(text: string): ReportAccount[] {
  const lines = cleanLines(text);
  return findAccountBlocks(lines)
    .filter((b) => b.name && b.name.length > 1)
    .map((b) => {
      const accountType = b.field("Account type");
      const openClosed = b.field("Open/closed");
      const status = b.field("Status", /^updated/i);
      const responsibility = b.field("Responsibility");
      return {
        name: b.name,
        accountType,
        group: groupFor(accountType, b.name),
        open: openClosed ? /^open/i.test(openClosed) : true,
        balance: parseMoneyLoose(b.field("Balance", /^updated/i)),
        creditLimit: parseMoneyLoose(b.field("Credit limit")),
        monthlyPayment: parseMoneyLoose(b.field("Monthly payment")),
        responsibility,
        opened: b.field("Date opened"),
        neverLate: status ? /never late/i.test(status) : false,
        authorizedUser: parseAuthorizedUser(responsibility),
      };
    });
}

// ── FICO scoring weights (fixed, published by FICO) ──────────────────────────

export const FICO_WEIGHTS = [
  { key: "payment_history", label: "Payment history", weight: 35 },
  { key: "amounts_owed", label: "Amounts owed", weight: 30 },
  { key: "length_of_history", label: "Length of credit history", weight: 15 },
  { key: "new_credit", label: "New credit", weight: 10 },
  { key: "credit_mix", label: "Credit mix", weight: 10 },
] as const;

export type FicoWeightKey = (typeof FICO_WEIGHTS)[number]["key"];
