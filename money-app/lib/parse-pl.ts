import * as XLSX from "xlsx";

export type PlRow = {
  label: string;
  amount: number | null;
  depth: number;
  isTotal: boolean;
  isSummary: boolean;
};

export type ParsedPl = {
  periodLabel: string;
  rows: PlRow[];
};

const SUMMARY_LABELS = new Set([
  "gross profit",
  "net operating income",
  "net other income",
  "net income",
]);

const SKIP_LABELS = new Set([
  "boxing rx",
  "profit and loss",
  "profit & loss",
  "total",
]);

export function parsePlXlsx(buf: ArrayBuffer): ParsedPl {
  const wb = XLSX.read(new Uint8Array(buf), { type: "array" });
  const wsName = wb.SheetNames[0];
  if (!wsName) throw new Error("No sheet found in P&L file");
  const ws = wb.Sheets[wsName];
  if (!ws) throw new Error("Sheet not readable");

  const rawRows = XLSX.utils.sheet_to_json<(string | number | null)[]>(ws, {
    header: 1,
    defval: null,
  });

  let periodLabel = "Uploaded P&L";
  const plRows: PlRow[] = [];
  let dataStarted = false;

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i] as (string | number | null)[];
    if (!row || row.length === 0) continue;

    const rawA = row[0];
    const rawB = row[1];

    // Column A must exist for meaningful rows
    if (rawA === null || rawA === undefined) continue;
    const labelStr = String(rawA);
    const trimmed = labelStr.trim();
    const lower = trimmed.toLowerCase();

    if (!trimmed) continue;

    // Skip the report header block
    if (SKIP_LABELS.has(lower)) continue;

    // Skip the column header row ("Total" in column B, nothing in A)
    if (lower === "" && rawB !== null && String(rawB).trim().toLowerCase() === "total") continue;

    // Period label: the first non-skipped non-empty row before data
    if (!dataStarted) {
      // Detect the period label row (before Income/Expenses start)
      if (
        lower === "income" ||
        lower === "expenses" ||
        lower === "other income" ||
        lower === "other expenses"
      ) {
        dataStarted = true;
        // fall through to process this row
      } else {
        // Skip timestamp rows
        if (lower.includes("accrual basis") || lower.includes("cash basis")) continue;
        periodLabel = trimmed;
        continue;
      }
    }

    // Skip trailing timestamp
    if (lower.includes("accrual basis") || lower.includes("cash basis")) continue;

    const leadingSpaces = labelStr.match(/^(\s*)/)?.[1]?.length ?? 0;
    const depth = Math.round(leadingSpaces / 3);
    const amount =
      rawB !== null && rawB !== undefined && rawB !== ""
        ? Number(rawB)
        : null;
    const isTotal = lower.startsWith("total ");
    const isSummary = SUMMARY_LABELS.has(lower);

    plRows.push({ label: trimmed, amount, depth, isTotal, isSummary });
  }

  return { periodLabel, rows: plRows };
}
