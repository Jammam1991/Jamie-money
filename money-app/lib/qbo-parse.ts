import crypto from "crypto";
import * as XLSX from "xlsx";
import JSZip from "jszip";

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────
export type Classification =
  | "asset"
  | "liability"
  | "equity"
  | "income"
  | "cogs"
  | "expense"
  | "other_expense"
  | "other";

export type ParsedAccount = {
  path: string;            // "Sales:M Sales"
  name: string;            // "M Sales"
  classification: Classification;
  type: string | null;     // optional finer category
};

export type ParsedTxLine = {
  account_path: string;
  classification: Classification;
  memo: string | null;
  debit: number;
  credit: number;
  line_order: number;
};

export type ParsedTransaction = {
  date: string;            // YYYY-MM-DD
  type: string;
  num: string | null;
  name: string | null;
  memo: string | null;
  amount: number;          // sum of debits (== sum of credits)
  source_hash: string;
  lines: ParsedTxLine[];
};

export type ParsedContact = {
  name: string;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  billing_address?: string | null;
  shipping_address?: string | null;
  account_number?: string | null;
};

export type ParsedQboBundle = {
  accounts: ParsedAccount[];
  transactions: ParsedTransaction[];
  customers: ParsedContact[];
  vendors: ParsedContact[];
  employees: ParsedContact[];
  warnings: string[];
};

// ────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────
function parseDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  // QBO dates are usually MM/DD/YYYY strings.
  const s = String(raw);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) {
    const [, mm, dd, yyyy] = m;
    return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
  }
  // Excel serial number → ISO
  const n = Number(s);
  if (!isNaN(n) && n > 25569) {
    const ms = (n - 25569) * 86400 * 1000;
    const d = new Date(ms);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  // Fallback: Date constructor
  const d = new Date(s);
  if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

function num(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") return 0;
  const n = Number(String(raw).replace(/[$,]/g, "").replace(/\s/g, ""));
  return isNaN(n) ? 0 : n;
}

function s(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const v = String(raw).trim();
  return v === "" ? null : v;
}

// ────────────────────────────────────────────────────────────────────
// Sheet → 2D rows
// ────────────────────────────────────────────────────────────────────
function sheetToRows(buffer: ArrayBuffer | Uint8Array, sheetName?: string): unknown[][] {
  const wb = XLSX.read(buffer, { type: "array", cellDates: false });
  const sn = sheetName && wb.Sheets[sheetName] ? sheetName : wb.SheetNames[0];
  const ws = wb.Sheets[sn];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: null,
    raw: true,
    blankrows: true,
  });
}

// ────────────────────────────────────────────────────────────────────
// Parse Profit_and_loss.xlsx and Balance_sheet.xlsx → classification map
// QBO uses indentation in the first non-empty cell to imply hierarchy.
// We track which top-level section we're under: Income / Expenses /
// Cost of Goods Sold / Other Income / Other Expense / ASSETS /
// LIABILITIES / EQUITY, and tag every leaf account accordingly.
// ────────────────────────────────────────────────────────────────────
type ClassMap = Map<string, Classification>;

const SECTION_HEADERS: Record<string, Classification> = {
  income: "income",
  "total income": "income",
  "cost of goods sold": "cogs",
  "total cost of goods sold": "cogs",
  expenses: "expense",
  "total expenses": "expense",
  "other income": "income",
  "other expense": "other_expense",
  "other expenses": "other_expense",
  assets: "asset",
  "current assets": "asset",
  "bank accounts": "asset",
  "other current assets": "asset",
  "fixed assets": "asset",
  "other assets": "asset",
  liabilities: "liability",
  "current liabilities": "liability",
  "credit cards": "liability",
  "other current liabilities": "liability",
  "long-term liabilities": "liability",
  equity: "equity",
};

function classifyFromReport(rows: unknown[][], cls: Classification | null = null): ClassMap {
  const out: ClassMap = new Map();
  let currentSection: Classification | null = cls;

  for (const r of rows) {
    if (!r || r.length === 0) continue;
    const first = r.find((c) => c !== null && c !== undefined && String(c).trim() !== "");
    if (first === undefined) continue;
    const label = String(first).trim();
    const lower = label.toLowerCase();

    // Skip report headers
    if (
      lower === "total" ||
      lower === "boxing rx" ||
      lower === "profit and loss" ||
      lower === "balance sheet" ||
      lower === "all dates"
    )
      continue;

    // Section header detection
    const sectionMatch = SECTION_HEADERS[lower];
    if (sectionMatch) {
      currentSection = sectionMatch;
      continue;
    }

    // Skip "Total <X>" rollup rows
    if (lower.startsWith("total ")) continue;
    if (lower.startsWith("gross profit") || lower.startsWith("net ")) continue;

    if (currentSection) {
      // Build hierarchical path from leading spaces (every 3 spaces ~= 1 level)
      // We just record the leaf name; hierarchy is rebuilt from the journal.
      const cleanName = label.replace(/^\s+/, "").trim();
      if (cleanName && !out.has(cleanName)) out.set(cleanName, currentSection);
    }
  }
  return out;
}

// ────────────────────────────────────────────────────────────────────
// Parse Journal.xlsx → transactions + lines + accounts encountered
// ────────────────────────────────────────────────────────────────────
type JournalParse = {
  transactions: ParsedTransaction[];
  accountsSeen: Set<string>;
  warnings: string[];
};

function parseJournal(rows: unknown[][], classMap: ClassMap): JournalParse {
  const out: JournalParse = { transactions: [], accountsSeen: new Set(), warnings: [] };

  // Find header row — looks for "Date" in column B
  let headerIdx = -1;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const r = rows[i] || [];
    if (r[1] && String(r[1]).trim() === "Date") {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0) {
    out.warnings.push("Journal: header row not found");
    return out;
  }

  // Column indexes (B..I after the empty col A):
  // 1=Date, 2=Type, 3=Num, 4=Name, 5=Memo, 6=Account, 7=Debit, 8=Credit
  let cur: ParsedTransaction | null = null;
  let lineOrder = 0;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const date = r[1];
    const type = r[2];
    const account = r[6];
    const debit = r[7];
    const credit = r[8];

    // Detect new transaction: Date populated AND Type populated
    if (date && type) {
      // Push previous tx if any
      if (cur && cur.lines.length > 0) {
        finalizeTransaction(cur);
        out.transactions.push(cur);
      }
      const dateStr = parseDate(date);
      if (!dateStr) continue;
      cur = {
        date: dateStr,
        type: String(type).trim(),
        num: s(r[3]),
        name: s(r[4]),
        memo: s(r[5]),
        amount: 0,
        source_hash: "",
        lines: [],
      };
      lineOrder = 0;
    }

    // Line row: account is populated
    if (account && cur) {
      const path = String(account).trim();
      if (!path) continue;

      // Skip the totals row (no account)
      const debitVal = num(debit);
      const creditVal = num(credit);
      if (debitVal === 0 && creditVal === 0) continue;

      const leafName = path.split(":").pop()!.trim();
      const classification = classMap.get(leafName) ?? classMap.get(path) ?? "other";
      out.accountsSeen.add(path);

      cur.lines.push({
        account_path: path,
        classification,
        memo: s(r[5]),
        debit: debitVal,
        credit: creditVal,
        line_order: lineOrder++,
      });
    }
  }

  if (cur && cur.lines.length > 0) {
    finalizeTransaction(cur);
    out.transactions.push(cur);
  }
  return out;
}

function finalizeTransaction(tx: ParsedTransaction) {
  // amount = sum of debits (which equals sum of credits)
  tx.amount = Number(tx.lines.reduce((s, l) => s + l.debit, 0).toFixed(2));
  // source_hash: stable across re-imports
  const parts = [
    tx.date,
    tx.type,
    tx.num ?? "",
    tx.name ?? "",
    tx.memo ?? "",
    ...tx.lines.map((l) => `${l.account_path}|${l.debit.toFixed(2)}|${l.credit.toFixed(2)}`),
  ];
  tx.source_hash = crypto.createHash("sha1").update(parts.join("\n")).digest("hex");
}

// ────────────────────────────────────────────────────────────────────
// Parse Customers / Vendors / Employees contact sheets
// ────────────────────────────────────────────────────────────────────
function parseCustomers(rows: unknown[][]): ParsedContact[] {
  const out: ParsedContact[] = [];
  const headerIdx = findHeader(rows, "Customer");
  if (headerIdx < 0) return out;
  // Header: ['', 'Customer', 'Phone Numbers', 'Email', 'Full Name', 'Billing Address', 'Shipping Address']
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = s(r[1]);
    if (!name) continue;
    if (name.toLowerCase().startsWith("saturday") || name.includes("GMT")) break;
    out.push({
      name,
      phone: s(r[2]),
      email: s(r[3]),
      full_name: s(r[4]),
      billing_address: s(r[5]),
      shipping_address: s(r[6]),
    });
  }
  return out;
}

function parseVendors(rows: unknown[][]): ParsedContact[] {
  const out: ParsedContact[] = [];
  const headerIdx = findHeader(rows, "Vendor");
  if (headerIdx < 0) return out;
  // Header: ['', 'Vendor', 'Phone Numbers', 'Email', 'Full Name', 'Address', 'Account #']
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = s(r[1]);
    if (!name) continue;
    if (name.toLowerCase().startsWith("saturday") || name.includes("GMT")) break;
    out.push({
      name,
      phone: s(r[2]),
      email: s(r[3]),
      full_name: s(r[4]),
      address: s(r[5]),
      account_number: s(r[6]),
    });
  }
  return out;
}

function parseEmployees(rows: unknown[][]): ParsedContact[] {
  const out: ParsedContact[] = [];
  const headerIdx = findHeader(rows, "Employee");
  if (headerIdx < 0) return out;
  // Header: ['', 'Employee', 'Phone Numbers', 'Email', 'Address']
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = s(r[1]);
    if (!name) continue;
    if (name.toLowerCase().startsWith("saturday") || name.includes("GMT")) break;
    out.push({
      name,
      phone: s(r[2]),
      email: s(r[3]),
      address: s(r[4]),
    });
  }
  return out;
}

function findHeader(rows: unknown[][], firstColLabel: string): number {
  for (let i = 0; i < Math.min(15, rows.length); i++) {
    const r = rows[i] || [];
    if (r[1] && String(r[1]).trim() === firstColLabel) return i;
  }
  return -1;
}

// ────────────────────────────────────────────────────────────────────
// Top-level: parse a QBO zip OR map of XLSX files into a unified bundle
// ────────────────────────────────────────────────────────────────────
export async function parseQboZip(buf: ArrayBuffer): Promise<ParsedQboBundle> {
  const zip = await JSZip.loadAsync(buf);
  const files: Record<string, ArrayBuffer> = {};
  await Promise.all(
    Object.keys(zip.files).map(async (n) => {
      if (zip.files[n].dir) return;
      const ab = await zip.files[n].async("arraybuffer");
      files[n] = ab;
    }),
  );
  return parseQboFiles(files);
}

export async function parseQboFiles(
  files: Record<string, ArrayBuffer | Uint8Array>,
): Promise<ParsedQboBundle> {
  const warnings: string[] = [];
  const findFile = (needle: string): ArrayBuffer | Uint8Array | null => {
    const key = Object.keys(files).find((k) =>
      k.toLowerCase().includes(needle.toLowerCase()),
    );
    return key ? files[key] : null;
  };

  // 1. Build classification map from P&L + Balance Sheet
  const classMap: ClassMap = new Map();
  const pl = findFile("profit_and_loss") || findFile("profit and loss");
  if (pl) {
    for (const [k, v] of classifyFromReport(sheetToRows(pl))) classMap.set(k, v);
  } else warnings.push("Profit_and_loss.xlsx not found — classification will be best-effort");

  const bs = findFile("balance_sheet") || findFile("balance sheet");
  if (bs) {
    for (const [k, v] of classifyFromReport(sheetToRows(bs))) classMap.set(k, v);
  } else warnings.push("Balance_sheet.xlsx not found — classification will be best-effort");

  // 2. Journal → transactions
  const journal = findFile("journal");
  if (!journal) {
    return {
      accounts: [],
      transactions: [],
      customers: [],
      vendors: [],
      employees: [],
      warnings: [...warnings, "Journal.xlsx not found — no transactions imported"],
    };
  }
  const journalRows = sheetToRows(journal);
  const { transactions, accountsSeen, warnings: jw } = parseJournal(journalRows, classMap);
  warnings.push(...jw);

  // 3. Build chart of accounts from accounts seen + classMap
  const accountPaths = new Set<string>();
  for (const p of accountsSeen) accountPaths.add(p);
  // Also include parents implicitly: "A:B:C" → "A", "A:B", "A:B:C"
  const expanded = new Set<string>();
  for (const path of accountPaths) {
    const parts = path.split(":");
    for (let i = 1; i <= parts.length; i++) {
      expanded.add(parts.slice(0, i).join(":"));
    }
  }
  const accounts: ParsedAccount[] = [];
  for (const path of expanded) {
    const leaf = path.split(":").pop()!.trim();
    const classification =
      classMap.get(leaf) ?? classMap.get(path) ?? guessClassification(path);
    accounts.push({
      path,
      name: leaf,
      classification,
      type: guessType(path, classification),
    });
  }

  // 4. Customers / Vendors / Employees
  const customers = (() => {
    const f = findFile("customer");
    return f ? parseCustomers(sheetToRows(f)) : [];
  })();
  const vendors = (() => {
    const f = findFile("vendor");
    return f ? parseVendors(sheetToRows(f)) : [];
  })();
  const employees = (() => {
    const f = findFile("employee");
    return f ? parseEmployees(sheetToRows(f)) : [];
  })();

  return { accounts, transactions, customers, vendors, employees, warnings };
}

function guessClassification(path: string): Classification {
  const lower = path.toLowerCase();
  if (/(checking|savings|cash|paypal|venmo|bank|stripe)/.test(lower) && !lower.includes("fee"))
    return "asset";
  if (/(credit card|amex|visa|mastercard)/.test(lower)) return "liability";
  if (/(accounts? payable|a\/p|loan|note payable|payable)/.test(lower)) return "liability";
  if (/(equity|distribution|opening balance|retained earnings|owner)/.test(lower))
    return "equity";
  if (/(sale|revenue|income)/.test(lower)) return "income";
  if (/(cost of|cogs)/.test(lower)) return "cogs";
  if (/(asset|inventory|goodwill|deposit|renovation|equipment|furniture|leasehold)/.test(lower))
    return "asset";
  return "expense";
}

function guessType(path: string, cls: Classification): string | null {
  const lower = path.toLowerCase();
  if (cls === "asset") {
    if (/(checking|savings|paypal|venmo|stripe|cash)/.test(lower)) return "bank";
    if (/(inventory)/.test(lower)) return "inventory";
    if (/(renovation|leasehold|equipment|furniture|fixed)/.test(lower)) return "fixed_asset";
    return "asset";
  }
  if (cls === "liability") {
    if (/(credit card|amex|visa|mastercard)/.test(lower)) return "credit_card";
    if (/(loan|note payable|long.term)/.test(lower)) return "long_term_liability";
    return "liability";
  }
  if (cls === "income") return "revenue";
  if (cls === "cogs") return "cogs";
  if (cls === "expense" || cls === "other_expense") return "expense";
  if (cls === "equity") return "equity";
  return null;
}
