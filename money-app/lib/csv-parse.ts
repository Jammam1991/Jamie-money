import crypto from "crypto";

export type ParsedRow = {
  date: string;
  account: string;
  check_number: string | null;
  flag: string | null;
  payee: string;
  statement_name: string | null;
  usage: string;
  category: string;
  is_split: boolean;
  tags_csv: string | null;
  notes: string | null;
  exclusion: boolean;
  client_project: string | null;
  is_recurring: boolean;
  unpaid_amount: number | null;
  invoice: boolean;
  amount: number;
  status: string | null;
  reviewed: boolean | null;
  source_hash: string;
};

export type ParseResult = {
  rows: ParsedRow[];
  errors: { line: number; message: string; raw: string }[];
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
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += c;
      }
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ",") {
        row.push(cur);
        cur = "";
      } else if (c === "\n" || c === "\r") {
        if (cur !== "" || row.length > 0) {
          row.push(cur);
          out.push(row);
          row = [];
          cur = "";
        }
        if (c === "\r" && text[i + 1] === "\n") i++;
      } else {
        cur += c;
      }
    }
  }
  if (cur !== "" || row.length > 0) {
    row.push(cur);
    out.push(row);
  }
  return out;
}

function parseDate(raw: string): string | null {
  // ISO dates pass through untouched — new Date("2026-05-09") parses as UTC
  // midnight, so the local getters below would shift it back a day in any
  // negative-offset timezone.
  const iso = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  // "May 9, 2026" → "2026-05-09"
  const d = new Date(raw);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function yesNo(val: string): boolean {
  return val.trim().toLowerCase() === "yes";
}

export function parseSimplifiCsv(text: string): ParseResult {
  const rows = parseCsv(text);
  const errors: ParseResult["errors"] = [];
  const out: ParsedRow[] = [];
  if (rows.length === 0) return { rows: out, errors };
  const header = rows[0].map((h) => h.trim());
  const idx = (name: string) => header.findIndex((h) => h.toLowerCase() === name.toLowerCase());

  // Required columns
  const iDate     = idx("Date");
  const iAccount  = idx("Account");
  const iPayee    = idx("Payee");
  const iAmount   = idx("Amount");

  // Optional columns — all present in standard Simplifi export
  const iCheckNum      = idx("Check #");
  const iFlag          = idx("Flag");
  const iReviewed      = idx("Reviewed");
  const iStatus        = idx("Status");
  const iStmtName      = idx("Statement name");
  const iUsage         = idx("Usage");
  const iCategory      = idx("Category");
  const iSplit         = idx("Split");
  const iTags          = idx("Tags");
  const iNotes         = idx("Notes");
  const iExclusion     = idx("Exclusion");
  const iClientProject = idx("Client/Project");
  const iRecurring     = idx("Recurring");
  const iUnpaid        = idx("Unpaid");
  const iInvoice       = idx("Invoice");

  if ([iDate, iAccount, iPayee, iAmount].some((i) => i < 0)) {
    return {
      rows: out,
      errors: [
        {
          line: 1,
          message: "Missing required columns (Date, Account, Payee, Amount).",
          raw: header.join(","),
        },
      ],
    };
  }

  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    if (cols.length === 1 && cols[0].trim() === "") continue;
    try {
      const dateStr = parseDate((cols[iDate] || "").trim());
      const account = (cols[iAccount] || "").trim();
      const payee   = (cols[iPayee] || "").trim();
      const amountStr = (cols[iAmount] || "").trim().replace(/[$,]/g, "").replace(/\s/g, "");
      const amount = Number(amountStr);

      if (!dateStr || !account || isNaN(amount)) {
        errors.push({ line: r + 1, message: "Invalid date/account/amount.", raw: cols.join(",") });
        continue;
      }

      if (/opening bal(ance)?|beginning bal(ance)?/i.test(payee)) continue;

      const get = (i: number) => (i >= 0 ? (cols[i] || "").trim() : "");

      const check_number   = get(iCheckNum)      || null;
      const flag           = get(iFlag)          || null;
      const statement_name = get(iStmtName)      || null;
      const usage          = get(iUsage);
      const category       = get(iCategory);
      const is_split       = iSplit >= 0 ? yesNo(get(iSplit)) : false;
      const tags_csv       = get(iTags)          || null;
      const notes          = get(iNotes)         || null;
      const exclusion      = iExclusion >= 0 ? yesNo(get(iExclusion)) : false;
      const client_project = get(iClientProject) || null;
      const is_recurring   = iRecurring >= 0 ? yesNo(get(iRecurring)) : false;
      const invoice        = iInvoice >= 0 ? yesNo(get(iInvoice)) : false;

      const unpaidStr = get(iUnpaid).replace(/[$,\s]/g, "");
      const unpaid_amount = unpaidStr && !isNaN(Number(unpaidStr)) && Number(unpaidStr) !== 0
        ? Number(unpaidStr)
        : null;

      const status =
        iStatus >= 0 ? get(iStatus) || null : null;
      const reviewed =
        iReviewed >= 0
          ? get(iReviewed).toLowerCase() === "yes"
            ? true
            : get(iReviewed).toLowerCase() === "no"
              ? false
              : null
          : null;

      const hashSrc = `${dateStr}|${account}|${payee}|${amount.toFixed(2)}|${category}`;
      const source_hash = crypto.createHash("sha1").update(hashSrc).digest("hex");

      out.push({
        date: dateStr,
        account,
        check_number,
        flag,
        payee,
        statement_name,
        usage,
        category,
        is_split,
        tags_csv,
        notes,
        exclusion,
        client_project,
        is_recurring,
        unpaid_amount,
        invoice,
        amount,
        status,
        reviewed,
        source_hash,
      });
    } catch (e) {
      errors.push({
        line: r + 1,
        message: e instanceof Error ? e.message : "Unknown error",
        raw: cols.join(","),
      });
    }
  }
  return { rows: out, errors };
}
