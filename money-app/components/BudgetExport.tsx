"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// Export controls for the P&L (Budget) screen.
//
// Everything exported is the screen as it currently stands — the month, the
// Posted/Projected/Planned view, and the Actual/No-Mistakes + Full/Slim lenses.
// Change a filter, export again, get a different file. The lens is stamped into
// both the filename and a header block inside the file, so a CSV sitting in
// Downloads still says which cut of the books it is.

export type ExportTx = {
  date: string;
  payee: string | null;
  category: string;
  group: string;
  amount: number;
  mistakeFull?: boolean;
  mistakeAmount?: number;
  pnlHidden?: boolean;
};

export type ExportRow = {
  group: string;
  category: string;
  budgeted: number;
  actual: number;
  projected: number;
};

export type ExportTotal = {
  label: string;
  budgeted: number;
  actual: number;
  projected: number;
  // Milestone lines (Gross Profit, Net Profit…) print bold in the PDF.
  milestone?: boolean;
};

export type ExportLens = {
  monthLabel: string;
  monthKey: string;
  viewMode: string;
  basis: string;
  mistakes: "actual" | "none";
  trim: "full" | "slim";
};

const money = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
  }).format(n);

// RFC-4180-ish: quote every field, double up embedded quotes. Leading =,+,-,@
// get a leading apostrophe so a payee like "-Acme" isn't run as a formula.
function csvCell(v: string | number): string {
  const s = String(v ?? "");
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toCsv(rows: Array<Array<string | number>>): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

function download(name: string, body: string, mime: string) {
  const blob = new Blob([body], { type: `${mime};charset=utf-8;` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function lensLabel(lens: ExportLens): string {
  return [
    lens.mistakes === "none" ? "No Mistakes" : "Actual",
    lens.trim === "slim" ? "Seller" : "Full",
    lens.basis === "earned" ? "Earned basis" : "Posted basis",
    lens.viewMode.charAt(0).toUpperCase() + lens.viewMode.slice(1),
  ].join(" · ");
}

function fileSlug(lens: ExportLens, kind: string): string {
  const marks = [
    lens.mistakes === "none" ? "no-mistakes" : "actual",
    lens.trim === "slim" ? "slim" : "full",
  ].join("-");
  return `pnl-${kind}-${lens.monthKey}-${marks}`;
}

// The header every export carries, so a file on its own still says what cut of
// the books it is.
function headerRows(lens: ExportLens): Array<Array<string | number>> {
  return [
    ["BoxingRX — P&L (Budget)"],
    ["Period", lens.monthLabel],
    ["View", lens.viewMode],
    ["Lens", lensLabel(lens)],
    [],
  ];
}

export function BudgetExport({
  lens,
  rows,
  totals,
  txs,
}: {
  lens: ExportLens;
  rows: ExportRow[];
  totals: ExportTotal[];
  txs: ExportTx[];
}) {
  const [open, setOpen] = useState(false);
  const [printing, setPrinting] = useState(false);

  const exportTotalsCsv = () => {
    const body: Array<Array<string | number>> = [
      ...headerRows(lens),
      ["Group", "Category", "Budgeted", "Actual", "Projected"],
      ...rows.map((r) => [
        r.group,
        r.category,
        r.budgeted.toFixed(2),
        r.actual.toFixed(2),
        r.projected.toFixed(2),
      ]),
      [],
      ["Totals", "", "Budgeted", "Actual", "Projected"],
      ...totals.map((t) => [
        t.label,
        "",
        t.budgeted.toFixed(2),
        t.actual.toFixed(2),
        t.projected.toFixed(2),
      ]),
    ];
    download(`${fileSlug(lens, "totals")}.csv`, toCsv(body), "text/csv");
    setOpen(false);
  };

  const exportTxCsv = () => {
    const marked = (t: ExportTx) =>
      t.mistakeFull
        ? "Whole mistake"
        : t.mistakeAmount && t.mistakeAmount > 0
          ? `Partial mistake (${t.mistakeAmount.toFixed(2)})`
          : "";
    const body: Array<Array<string | number>> = [
      ...headerRows(lens),
      [
        "Date",
        "Payee",
        "Category",
        "Group",
        "Amount",
        "Mistake mark",
        "Removed from P&L",
      ],
      ...[...txs]
        .sort((a, b) => a.date.localeCompare(b.date) || a.category.localeCompare(b.category))
        .map((t) => [
          t.date,
          t.payee ?? "",
          t.category,
          t.group,
          t.amount.toFixed(2),
          marked(t),
          t.pnlHidden ? "yes" : "",
        ]),
      [],
      ["Transactions", txs.length],
      [
        "Total",
        txs.reduce((s, t) => s + t.amount, 0).toFixed(2),
      ],
    ];
    download(`${fileSlug(lens, "transactions")}.csv`, toCsv(body), "text/csv");
    setOpen(false);
  };

  // PDF via the browser's own print-to-PDF: renders a clean totals sheet,
  // prints it, then unmounts. No PDF library, and it takes the print dialog's
  // paper size / margins instead of guessing them.
  //
  // Teardown waits for `afterprint` rather than for print() to return: print()
  // only blocks in some browsers, and unmounting the sheet while the dialog is
  // still open would print a blank page.
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    // Two frames so the portalled sheet is painted before the dialog opens.
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => window.print()),
    );
    return () => {
      window.removeEventListener("afterprint", done);
      cancelAnimationFrame(frame);
    };
  }, [printing]);

  const exportPdf = () => {
    setOpen(false);
    setPrinting(true);
  };

  return (
    <>
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card text-xs font-medium text-foreground hover:bg-surface transition-colors shadow-sm"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
            />
          </svg>
          Export
        </button>
        {open && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setOpen(false)}
              aria-hidden
            />
            <div className="absolute right-0 z-50 mt-1 w-64 rounded-xl border border-border bg-card p-1 shadow-lg">
              <p className="px-3 py-2 text-[11px] leading-snug text-muted">
                Exports this screen as it stands — {lensLabel(lens)}.
              </p>
              <button
                type="button"
                onClick={exportTotalsCsv}
                className="w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-surface"
              >
                Totals — CSV
                <span className="block text-[11px] font-normal text-muted">
                  Every category + the profit lines
                </span>
              </button>
              <button
                type="button"
                onClick={exportPdf}
                className="w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-surface"
              >
                Totals — PDF
                <span className="block text-[11px] font-normal text-muted">
                  Print sheet, save as PDF
                </span>
              </button>
              <button
                type="button"
                onClick={exportTxCsv}
                className="w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-surface"
              >
                Transactions — CSV
                <span className="block text-[11px] font-normal text-muted">
                  {txs.length.toLocaleString()} rows behind these numbers
                </span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Print sheet. Portalled to <body> on purpose: printing hides every
          other top-level node, and a nested sheet would be hidden along with
          its ancestors. Hidden on screen; when printing it's the only thing on
          the page — the live P&L table is far too wide and interactive to
          print usefully. */}
      {printing &&
        typeof document !== "undefined" &&
        createPortal(
        <div className="budget-print-sheet">
          <style>{`
            @media print {
              body > *:not(.budget-print-sheet) { display: none !important; }
              .budget-print-sheet {
                display: block !important;
                position: absolute; inset: 0; z-index: 9999;
                background: #fff; color: #000; padding: 24px;
                font-family: ui-sans-serif, system-ui, sans-serif;
              }
              .budget-print-sheet table { width: 100%; border-collapse: collapse; }
              .budget-print-sheet th, .budget-print-sheet td {
                padding: 4px 6px; font-size: 11px; text-align: right;
                border-bottom: 1px solid #e5e5e5;
              }
              .budget-print-sheet th:first-child,
              .budget-print-sheet td:first-child { text-align: left; }
              .budget-print-sheet tr.milestone td {
                font-weight: 700; border-top: 1px solid #000;
              }
              .budget-print-sheet tr.group-head td {
                font-weight: 700; background: #f4f4f5;
              }
            }
            .budget-print-sheet { display: none; }
          `}</style>
          <h1 style={{ fontSize: 18, fontWeight: 700, marginBottom: 2 }}>
            BoxingRX — P&amp;L (Budget)
          </h1>
          <p style={{ fontSize: 11, marginBottom: 12 }}>
            {lens.monthLabel} · {lensLabel(lens)}
          </p>
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Budgeted</th>
                <th>Actual</th>
                <th>Projected</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const newGroup = i === 0 || rows[i - 1].group !== r.group;
                return (
                  <tr key={`${r.group}-${r.category}`}>
                    <td>
                      {newGroup && (
                        <span style={{ fontWeight: 700 }}>{r.group} — </span>
                      )}
                      {r.category}
                    </td>
                    <td>{money(r.budgeted)}</td>
                    <td>{money(r.actual)}</td>
                    <td>{money(r.projected)}</td>
                  </tr>
                );
              })}
              {totals.map((t) => (
                <tr key={t.label} className={t.milestone ? "milestone" : undefined}>
                  <td>{t.label}</td>
                  <td>{money(t.budgeted)}</td>
                  <td>{money(t.actual)}</td>
                  <td>{money(t.projected)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
        document.body,
      )}
    </>
  );
}
