import crypto from "crypto";

export type BankParsedRow = {
  date: string;
  account: string;
  payee: string;
  usage: string;
  category: string;
  exclusion: boolean;
  amount: number;
  status: string | null;
  reviewed: boolean | null;
  source_hash: string;
  plaid_account_id: string;
};

export type BankParseResult = {
  rows: BankParsedRow[];
  errors: { line: number; message: string; raw: string }[];
  detectedFormat: string;
};

function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else { cur += c; }
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (cur !== "" || row.length > 0) { row.push(cur); out.push(row); row = []; cur = ""; }
        if (c === "\r" && text[i + 1] === "\n") i++;
      } else { cur += c; }
    }
  }
  if (cur !== "" || row.length > 0) { row.push(cur); out.push(row); }
  return out;
}

function parseDate(raw: string): string | null {
  const s = raw.trim();
  // MM/DD/YYYY or M/D/YYYY
  const slash = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const [, m, d, y] = slash;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // MM/DD/YY
  const slash2 = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})$/);
  if (slash2) {
    const [, m, d, y] = slash2;
    const year = parseInt(y) >= 50 ? `19${y}` : `20${y}`;
    return `${year}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  // Fallback: native Date (handles "May 9, 2026" etc.)
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return null;
}

function parseAmount(raw: string): number | null {
  // Handle parentheses for negatives: (5.75) → -5.75
  const s = raw.trim().replace(/[$,\s]/g, "").replace(/^\((.+)\)$/, "-$1");
  const n = Number(s);
  return isNaN(n) || s === "" ? null : n;
}

type ColMap = {
  dateCol: number;
  payeeCol: number;
  amountCol: number | null;
  debitCol: number | null;
  creditCol: number | null;
  // Optional Simplifi metadata columns
  categoryCol: number | null;
  usageCol: number | null;
  exclusionCol: number | null;
  statusCol: number | null;
  reviewedCol: number | null;
  format: string;
};

function detectColumns(headers: string[]): ColMap | null {
  const h = headers.map((s) => s.trim().toLowerCase());

  const dateCol = h.findIndex((x) =>
    ["transaction date", "date", "posted date", "posting date", "trans. date", "trans date"].includes(x)
  );
  if (dateCol < 0) return null;

  const payeeCol = h.findIndex((x) =>
    ["description", "payee", "merchant", "name", "memo", "original description", "transaction description"].includes(x)
  );
  if (payeeCol < 0) return null;

  const amountCol = h.findIndex((x) => ["amount", "transaction amount"].includes(x));
  const debitCol = h.findIndex((x) => ["debit", "withdrawals", "withdrawal", "charges"].includes(x));
  const creditCol = h.findIndex((x) => ["credit", "deposits", "deposit", "payments"].includes(x));

  if (amountCol < 0 && debitCol < 0 && creditCol < 0) return null;

  // Optional Simplifi/enriched metadata
  const categoryCol = h.findIndex((x) => x === "category");
  const usageCol = h.findIndex((x) => x === "usage");
  const exclusionCol = h.findIndex((x) => x === "exclusion");
  const statusCol = h.findIndex((x) => x === "status");
  const reviewedCol = h.findIndex((x) => x === "reviewed");

  let format = "generic";
  if (categoryCol >= 0 && reviewedCol >= 0) {
    format = "simplifi-account";
  } else if (h.includes("transaction date") && h.includes("post date") && h.includes("type")) {
    format = "chase";
  } else if (h.includes("reference number")) {
    format = "bofa";
  } else if (h.includes("card no.") || h.includes("card no")) {
    format = "capital-one";
  } else if (debitCol >= 0 && creditCol >= 0) {
    format = "debit-credit-split";
  }

  return {
    dateCol,
    payeeCol,
    amountCol: amountCol >= 0 ? amountCol : null,
    debitCol: debitCol >= 0 ? debitCol : null,
    creditCol: creditCol >= 0 ? creditCol : null,
    categoryCol: categoryCol >= 0 ? categoryCol : null,
    usageCol: usageCol >= 0 ? usageCol : null,
    exclusionCol: exclusionCol >= 0 ? exclusionCol : null,
    statusCol: statusCol >= 0 ? statusCol : null,
    reviewedCol: reviewedCol >= 0 ? reviewedCol : null,
    format,
  };
}

// Find the first line that looks like a CSV header row (has "date" and "amount"/"description"/"payee")
function findHeaderLine(lines: string[]): number {
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const l = lines[i].toLowerCase();
    if (l.includes("date") && (l.includes("amount") || l.includes("debit") || l.includes("description") || l.includes("payee"))) {
      return i;
    }
  }
  return 0;
}

export function parseBankCsv(
  text: string,
  accountName: string,
  accountId: string
): BankParseResult {
  const lines = text.split(/\r?\n/);
  const startLine = findHeaderLine(lines);
  const trimmedText = lines.slice(startLine).join("\n");
  const rawRows = parseCsv(trimmedText);

  const errors: BankParseResult["errors"] = [];
  const out: BankParsedRow[] = [];
  const hashSeen = new Map<string, number>();

  if (rawRows.length === 0) {
    return { rows: out, errors: [{ line: 1, message: "Empty file.", raw: "" }], detectedFormat: "unknown" };
  }

  const header = rawRows[0].map((h) => h.trim());
  const cols = detectColumns(header);

  if (!cols) {
    return {
      rows: out,
      errors: [{
        line: 1,
        message: `Could not detect bank format. Columns found: ${header.join(", ")}. Expected columns like "Date", "Description", "Amount" (or "Debit"/"Credit").`,
        raw: header.join(","),
      }],
      detectedFormat: "unknown",
    };
  }

  for (let r = 1; r < rawRows.length; r++) {
    const rowArr = rawRows[r];
    if (rowArr.length === 1 && rowArr[0].trim() === "") continue;

    try {
      const rawDate = (rowArr[cols.dateCol] ?? "").trim();
      const rawPayee = (rowArr[cols.payeeCol] ?? "").trim();

      const dateStr = parseDate(rawDate);
      if (!dateStr) {
        errors.push({ line: startLine + r + 1, message: `Invalid date: "${rawDate}"`, raw: rowArr.join(",") });
        continue;
      }

      if (!rawPayee) {
        errors.push({ line: startLine + r + 1, message: "Missing description/payee.", raw: rowArr.join(",") });
        continue;
      }

      if (/opening bal(ance)?|beginning bal(ance)?/i.test(rawPayee)) continue;

      let amount: number;
      if (cols.amountCol !== null) {
        const parsed = parseAmount(rowArr[cols.amountCol] ?? "");
        if (parsed === null) {
          errors.push({ line: startLine + r + 1, message: `Invalid amount: "${rowArr[cols.amountCol]}"`, raw: rowArr.join(",") });
          continue;
        }
        amount = parsed;
      } else {
        // Debit/Credit split: debit = money out (negative), credit = money in (positive)
        const debit = cols.debitCol !== null ? (parseAmount(rowArr[cols.debitCol] ?? "") ?? 0) : 0;
        const credit = cols.creditCol !== null ? (parseAmount(rowArr[cols.creditCol] ?? "") ?? 0) : 0;
        amount = credit - debit;
      }

      // Capture optional Simplifi metadata if present
      const category = cols.categoryCol !== null ? (rowArr[cols.categoryCol] ?? "").trim() : "";
      const usage = cols.usageCol !== null ? (rowArr[cols.usageCol] ?? "").trim() : "";
      const exclusion =
        cols.exclusionCol !== null &&
        (rowArr[cols.exclusionCol] ?? "").trim().toLowerCase() === "yes";
      const status = cols.statusCol !== null ? (rowArr[cols.statusCol] ?? "").trim() || null : null;
      const reviewed =
        cols.reviewedCol !== null
          ? (rowArr[cols.reviewedCol] ?? "").trim().toLowerCase() === "yes"
            ? true
            : (rowArr[cols.reviewedCol] ?? "").trim().toLowerCase() === "no"
              ? false
              : null
          : null;

      // Hash matches the global Simplifi upload format so cross-upload dedup works correctly
      // A second identical line in the same file (two $13.00 coffees on one
      // day) gets "|2", "|3"… added before hashing, so ON CONFLICT doesn't
      // drop a real charge. The first copy keeps the old hash, so files
      // uploaded before this change still match.
      const hashSrc = `${dateStr}|${accountName}|${rawPayee}|${amount.toFixed(2)}|${category}`;
      const occ = (hashSeen.get(hashSrc) ?? 0) + 1;
      hashSeen.set(hashSrc, occ);
      const source_hash = crypto
        .createHash("sha1")
        .update(occ === 1 ? hashSrc : `${hashSrc}|${occ}`)
        .digest("hex");

      out.push({
        date: dateStr,
        account: accountName,
        payee: rawPayee,
        usage,
        category,
        exclusion,
        amount,
        status,
        reviewed,
        source_hash,
        plaid_account_id: accountId,
      });
    } catch (e) {
      errors.push({
        line: startLine + r + 1,
        message: e instanceof Error ? e.message : "Unknown error",
        raw: rowArr.join(","),
      });
    }
  }

  return { rows: out, errors, detectedFormat: cols.format };
}
