"use client";

import { useEffect, useRef, useState } from "react";

// One export control for every accounting report (P&L, Balance Sheet, Trial
// Balance, Journal, Schedule C, By Tag, 1099, General Ledger).
//
// It reads the report straight off the rendered page instead of taking the
// numbers as props. That's deliberate: each report builds its figures a
// different way, and a second copy of that math living in an export path is
// exactly how a CSV starts disagreeing with the screen it came from. Scraping
// the table means the file can only ever say what the report says.
//
// The page marks its report region with `data-report-export`; anything that
// shouldn't travel (nav, period pills, the button itself) is marked
// `data-export-ignore` / `report-no-print`.

type Props = {
  /** Report name, e.g. "Balance Sheet". Heads the file and the print sheet. */
  title: string;
  /** Period / basis line, e.g. "As of December 31, 2025 · Accrual Basis". */
  subtitle?: string;
  /** Filename stem, e.g. "balance-sheet". */
  slug: string;
  /** Date stamp for the filename, ISO. Defaults to today. */
  stamp?: string;
  /** Whose books these are. Heads the file; also its filename prefix. */
  entity?: string;
};

const PRINT_SHEET_CLASS = "report-print-sheet";

/* ── cell parsing ─────────────────────────────────────────────────── */

// A cell showing only a dash is the report's "nothing here" — it should land in
// the spreadsheet as an empty cell, not the literal character.
const DASH_ONLY = /^[—–-]$/;
const MONEYISH = /^\(?\s*-?\s*\$?\s*([\d,]+(?:\.\d{1,2})?)\s*\)?$/;
// Sortable column headings carry their sort arrow in the text.
const SORT_GLYPH = /[\u2191\u2193\u2195\u25b2\u25bc\u21c5]+$/;

function text(el: Element): string {
  if (!el.querySelector("[data-export-ignore]")) {
    const s = (el as HTMLElement).innerText ?? el.textContent ?? "";
    return s.replace(/\s+/g, " ").trim();
  }
  // innerText needs layout, which a detached clone doesn't have — so only the
  // cells that actually carry chrome pay the textContent fallback.
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[data-export-ignore]").forEach((n) => n.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

// "(5,005.00)" → "-5005.00", "$8,425.86" → "8425.86", "—" → "".
// Anything that isn't plainly a number is left alone — a date, an account name
// and a memo all have to survive untouched.
function asNumber(raw: string): string {
  if (!raw || DASH_ONLY.test(raw)) return "";
  const m = raw.match(MONEYISH);
  if (!m) return raw;
  const negative = raw.startsWith("(") || raw.replace(/[$\s]/g, "").startsWith("-");
  return `${negative ? "-" : ""}${m[1].replace(/,/g, "")}`;
}

// Account trees are drawn with left padding, so depth is measurable even though
// the markup is flat. Read it from the computed style (works for both the inline
// paddingLeft the Balance Sheet uses and Tailwind's pl-* classes) and re-express
// it as leading spaces, so the CSV keeps the shape of the report.
function indentOf(cell: Element, base: number): number {
  const pl = parseFloat(getComputedStyle(cell as HTMLElement).paddingLeft || "0") || 0;
  return Math.max(0, Math.round((pl - base) / 20));
}

function rowsOf(table: HTMLTableElement): string[][] {
  const bodyCells = Array.from(table.querySelectorAll<HTMLElement>("tbody tr > *:first-child"));
  const base = bodyCells.length
    ? Math.min(...bodyCells.map((c) => parseFloat(getComputedStyle(c).paddingLeft || "0") || 0))
    : 0;

  const out: string[][] = [];
  for (const tr of Array.from(table.rows)) {
    if (tr.closest("[data-export-ignore]")) continue;
    const cells = Array.from(tr.cells);
    if (cells.length === 0) continue;

    // A full-width row is a section banner ("ASSETS") — keep it as a lone label
    // rather than padding it out with empty columns.
    const banner = cells.length === 1 && cells[0].colSpan > 1;
    const isHead = tr.parentElement?.tagName === "THEAD";

    const values: string[] = [];
    for (const [i, c] of cells.entries()) {
      const t = c.hasAttribute("data-export-ignore") ? "" : text(c);
      if (isHead) values.push(t.replace(SORT_GLYPH, "").trim());
      else if (i === 0) values.push(" ".repeat(indentOf(c, base) * 2) + t);
      else values.push(asNumber(t));
      // A cell spanning several columns has to be padded out to its full width.
      // Left alone, everything after it slides left — the General Ledger's
      // opening balance landed under "Num" instead of "Balance".
      if (!banner) for (let k = 1; k < c.colSpan; k++) values.push("");
    }

    if (values.every((v) => v.trim() === "")) continue;
    out.push(banner ? [values[0]] : values);
  }
  return out;
}

// Reports like By Tag stack two tables; label each with the heading above it so
// the sections don't run together in one undifferentiated file.
function titleOf(table: HTMLTableElement): string {
  const explicit = table.closest<HTMLElement>("[data-report-table]");
  if (explicit) return explicit.dataset.reportTable ?? "";
  let node: HTMLElement | null = table.parentElement;
  for (let i = 0; node && i < 4; i++, node = node.parentElement) {
    const h = node.querySelector("h2, h3");
    if (h && h.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING) {
      return text(h);
    }
  }
  return "";
}

/* ── csv ──────────────────────────────────────────────────────────── */

// RFC-4180-ish. A leading =,+,-,@ gets an apostrophe so a payee like "-Acme"
// isn't run as a formula when the file is opened.
function csvCell(v: string): string {
  const s = String(v ?? "");
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

function download(name: string, body: string) {
  // BOM so Excel opens the file as UTF-8 and doesn't mangle the — and · marks.
  const blob = new Blob(["﻿" + body], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function region(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-report-export]");
}

/* ── component ────────────────────────────────────────────────────── */

export function ReportExport({ title, subtitle, slug, stamp, entity = "Boxing RX" }: Props) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);

  const prefix = entity.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const filename = `${prefix}-${slug}-${stamp ?? new Date().toISOString().slice(0, 10)}`;

  // The print sheet is a clone parked directly on <body>, not the live report.
  // Two reasons: the app shell scrolls inside nested overflow containers, so
  // printing in place clips everything below the fold; and a clone can be
  // stripped and recoloured for paper without touching what's on screen.
  useEffect(() => {
    const cleanup = () => {
      sheetRef.current?.remove();
      sheetRef.current = null;
    };
    window.addEventListener("afterprint", cleanup);
    return () => {
      window.removeEventListener("afterprint", cleanup);
      cleanup();
    };
  }, []);

  const exportCsv = () => {
    setOpen(false);
    const root = region();
    const tables = root ? Array.from(root.querySelectorAll("table")) : [];
    if (tables.length === 0) {
      setNote("Nothing to export on this view yet.");
      return;
    }

    const rows: string[][] = [
      [`${entity} — ${title}`],
      ...(subtitle ? [[subtitle]] : []),
      ["Exported", new Date().toLocaleString("en-US")],
      [],
    ];
    tables.forEach((t, i) => {
      const label = titleOf(t);
      if (i > 0) rows.push([]);
      if (label) rows.push([label], []);
      rows.push(...rowsOf(t));
    });

    download(`${filename}.csv`, toCsv(rows));
  };

  const exportPdf = () => {
    setOpen(false);
    const root = region();
    if (!root) {
      setNote("Nothing to export on this view yet.");
      return;
    }

    sheetRef.current?.remove();

    const sheet = document.createElement("div");
    sheet.className = PRINT_SHEET_CLASS;

    const head = document.createElement("div");
    head.className = "report-print-head";
    const h1 = document.createElement("h1");
    h1.textContent = `${entity} — ${title}`;
    head.appendChild(h1);
    if (subtitle) {
      const p = document.createElement("p");
      p.textContent = subtitle;
      head.appendChild(p);
    }
    sheet.appendChild(head);

    const body = root.cloneNode(true) as HTMLElement;
    body.removeAttribute("data-report-export");
    body
      .querySelectorAll("[data-export-ignore], .report-no-print")
      .forEach((n) => n.remove());
    sheet.appendChild(body);

    document.body.appendChild(sheet);
    sheetRef.current = sheet;

    // The browser names the PDF after the document title, so borrow it for the
    // dialog and hand it back once the sheet is gone.
    const prevTitle = document.title;
    const restore = () => {
      document.title = prevTitle;
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    document.title = filename;

    // Two frames so the clone is laid out before the dialog freezes the page.
    requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
  };

  return (
    <div className="relative report-no-print" data-export-ignore>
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
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          <div className="absolute right-0 z-50 mt-1 w-60 rounded-xl border border-border bg-card p-1 shadow-lg">
            <p className="px-3 py-2 text-[11px] leading-snug text-muted">
              Exports this report exactly as it stands — same period and filters.
            </p>
            <button
              type="button"
              onClick={exportCsv}
              className="w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-surface"
            >
              CSV
              <span className="block text-[11px] font-normal text-muted">
                Opens in Excel or Sheets
              </span>
            </button>
            <button
              type="button"
              onClick={exportPdf}
              className="w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-foreground hover:bg-surface"
            >
              PDF
              <span className="block text-[11px] font-normal text-muted">
                Print sheet — save as PDF
              </span>
            </button>
          </div>
        </>
      )}

      {note && (
        <p className="absolute right-0 mt-1 w-56 rounded-lg border border-border bg-card p-2 text-[11px] text-muted shadow-lg">
          {note}{" "}
          <button className="underline" onClick={() => setNote(null)}>
            dismiss
          </button>
        </p>
      )}
    </div>
  );
}
