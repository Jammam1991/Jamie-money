"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { RateTierBreakdown, type RateTier } from "@/components/RateTierBreakdown";

type ScannedMeta = {
  apr: number | null;
  balance: number | null;
  minPayment: number | null;
  payInFullAmount: number | null;
  interestCharged: number | null;
  interestYtd: number | null;
  dueDate: string | null;
  statementDate: string | null;
  overLimit: boolean | null;
  termMonths: number | null;
  openedDate: string | null;
  rateTiers: RateTier[];
  notes: string[];
};

// ── Batch types ────────────────────────────────────────────────────────────────

type BatchItemPhase = "queued" | "reading" | "analyzing" | "applying" | "done" | "error";

type BatchItem = {
  file: File;
  phase: BatchItemPhase;
  error?: string;
  meta?: ScannedMeta;
};

// ── State machine ─────────────────────────────────────────────────────────────

type ScanState =
  | { status: "idle" }
  | { status: "reading" }
  | { status: "ocr"; progress: number }
  | { status: "analyzing" }
  | { status: "scanned"; meta: ScannedMeta; fileName: string }
  | { status: "applying" }
  | { status: "applied"; rateTiers: RateTier[] }
  | { status: "batch_ready"; files: File[] }
  | { status: "batch_processing"; items: BatchItem[] }
  | { status: "batch_complete"; applied: number; skipped: number; rateTiers: RateTier[] }
  | { status: "error"; message: string };

// ── Helpers ───────────────────────────────────────────────────────────────────

function redact(text: string): string {
  return text
    .replace(/\b\d{9,}\b/g, "[ACCT]")
    .replace(/[X*x•]{3,}\d{3,}/g, "[ACCT]")
    .replace(/\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g, "[SSN]")
    .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g, "[PHONE]")
    .replace(/\b\d{8}\b/g, "[ACCT]");
}

async function readPdfLocally(file: File, onOcr: (pct: number) => void): Promise<string> {
  const pdfjsLib = await import("pdfjs-dist");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (pdfjsLib as any).GlobalWorkerOptions.workerSrc =
    `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;

  let text = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    text += content.items.map((i: any) => ("str" in i ? (i.str ?? "") : "")).join(" ") + "\n";
  }

  if (text.trim().length < 100) {
    onOcr(0);
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker("eng");
    let ocrText = "";
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const vp = page.getViewport({ scale: 3 });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width;
      canvas.height = vp.height;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
      const { data: { text: t } } = await worker.recognize(canvas);
      ocrText += t + "\n";
      onOcr(Math.round((p / pdf.numPages) * 100));
    }
    await worker.terminate();
    if (ocrText.trim().length > text.trim().length) text = ocrText;
  }

  return text;
}

async function analyzeStatement(text: string): Promise<ScannedMeta> {
  const res = await fetch("/api/debt/analyze-statement", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: redact(text) }),
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error ?? "Analysis failed");
  return {
    apr: json.apr ?? null,
    balance: json.balance ?? null,
    minPayment: json.minPayment ?? null,
    payInFullAmount: json.payInFullAmount ?? null,
    interestCharged: json.interestCharged ?? null,
    interestYtd: json.interestYtd ?? null,
    dueDate: json.dueDate ?? null,
    statementDate: typeof json.statementDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(json.statementDate) ? json.statementDate : null,
    overLimit: json.overLimit ?? null,
    termMonths: typeof json.termMonths === "number" ? json.termMonths : null,
    openedDate: json.openedDate ?? null,
    rateTiers: Array.isArray(json.rateTiers)
      ? json.rateTiers.filter((t: RateTier) => t.balance > 0)
      : [],
    notes: Array.isArray(json.notes) ? json.notes : [],
  };
}

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string) {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// ── Component ─────────────────────────────────────────────────────────────────

export function LocalStatementScanner({
  debtId,
  debtName,
  currentApr,
  currentBalance,
  currentMinPayment,
}: {
  debtId: string;
  debtName: string;
  currentApr: number;
  currentBalance: number;
  currentMinPayment: number;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [state, setState] = useState<ScanState>({ status: "idle" });
  const [showBreakdown, setShowBreakdown] = useState(false);

  // ── Single scan ──────────────────────────────────────────────────────────────

  const scan = useCallback(async (file: File) => {
    if (!file.name.toLowerCase().endsWith(".pdf")) return;
    setShowBreakdown(false);
    setState({ status: "reading" });
    let text = "";
    try {
      text = await readPdfLocally(file, (pct) => setState({ status: "ocr", progress: pct }));
    } catch (e) {
      setState({ status: "error", message: e instanceof Error ? e.message : "Failed to read PDF" });
      return;
    }
    if (text.trim().length < 20) {
      setState({ status: "error", message: "Couldn't read this PDF. Try re-downloading it from your lender." });
      return;
    }
    setState({ status: "analyzing" });
    try {
      const meta = await analyzeStatement(text);
      setState({ status: "scanned", meta, fileName: file.name });
    } catch (e) {
      setState({ status: "error", message: e instanceof Error ? e.message : "Analysis failed" });
    }
  }, []);

  const apply = useCallback(async (meta: ScannedMeta) => {
    setState({ status: "applying" });
    const patch: Record<string, unknown> = {};
    if (meta.apr !== null) patch.interest_rate = meta.apr;
    if (meta.balance !== null) patch.balance = meta.balance;
    if (meta.minPayment !== null) patch.min_monthly_payment = meta.minPayment;
    if (meta.termMonths !== null) patch.term_months = meta.termMonths;
    if (meta.openedDate !== null) patch.opened_date = meta.openedDate;
    if (Object.keys(patch).length === 0) {
      setState({ status: "error", message: "No data found to apply." });
      return;
    }
    try {
      const res = await fetch(`/api/debt/${debtId}/apply-statement`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...patch,
          log_history: meta.balance !== null,
          ...(meta.statementDate && { statement_date: meta.statementDate }),
          ...(meta.rateTiers.length > 0 && { rate_tiers: meta.rateTiers }),
          interest_ytd: meta.interestYtd ?? undefined,
        }),
      });
      if (!res.ok) {
        const json = await res.json();
        throw new Error(json.error ?? "Update failed");
      }
      setState({ status: "applied", rateTiers: meta.rateTiers });
      router.refresh();
    } catch (e) {
      setState({ status: "error", message: e instanceof Error ? e.message : "Update failed" });
    }
  }, [debtId, router]);

  // ── Batch processing ─────────────────────────────────────────────────────────

  const startBatch = useCallback(async (files: File[]) => {
    setShowBreakdown(false);
    const initial: BatchItem[] = files.map((file) => ({ file, phase: "queued" as BatchItemPhase }));
    setState({ status: "batch_processing", items: [...initial] });

    function patchItem(idx: number, update: Partial<BatchItem>) {
      setState((prev) => {
        if (prev.status !== "batch_processing") return prev;
        const next = [...prev.items];
        next[idx] = { ...next[idx], ...update };
        return { status: "batch_processing", items: next };
      });
    }

    // Phase 1: Read all PDFs locally in parallel (fast — all local)
    const texts: (string | null)[] = await Promise.all(
      files.map(async (file, i) => {
        patchItem(i, { phase: "reading" });
        try {
          const t = await readPdfLocally(file, () => {});
          return t.trim().length >= 20 ? t : null;
        } catch {
          patchItem(i, { phase: "error", error: "Failed to read PDF" });
          return null;
        }
      }),
    );

    // Phase 2: Analyze with Claude, 3 concurrent to stay within rate limits
    const metas: (ScannedMeta | null)[] = new Array(files.length).fill(null);
    const CONCURRENCY = 3;
    for (let i = 0; i < files.length; i += CONCURRENCY) {
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, files.length - i) }, async (_, j) => {
          const idx = i + j;
          if (!texts[idx]) return;
          patchItem(idx, { phase: "analyzing" });
          try {
            const meta = await analyzeStatement(texts[idx]!);
            metas[idx] = meta;
            patchItem(idx, { meta });
          } catch (e) {
            patchItem(idx, {
              phase: "error",
              error: e instanceof Error ? e.message : "Analysis failed",
            });
          }
        }),
      );
    }

    // Phase 3: Sort valid results oldest-first by dueDate
    type Indexed = { idx: number; meta: ScannedMeta };
    const valid: Indexed[] = metas
      .map((meta, idx) => (meta ? { idx, meta } : null))
      .filter((x): x is Indexed => x !== null)
      .sort((a, b) => {
        const da = a.meta.dueDate ?? "0000-00-00";
        const db = b.meta.dueDate ?? "0000-00-00";
        return da < db ? -1 : da > db ? 1 : 0;
      });

    // Phase 4: Apply each statement — only newest updates live account fields
    let prevBalance: number | null = null;
    let appliedCount = 0;
    let lastRateTiers: RateTier[] = [];

    for (let vi = 0; vi < valid.length; vi++) {
      const { idx, meta } = valid[vi];
      const isNewest = vi === valid.length - 1;
      patchItem(idx, { phase: "applying" });

      // Use the statement's close date; otherwise shift the due date back
      // ~25 days to approximate it.
      const statementDate = meta.statementDate ?? (meta.dueDate
        ? (() => {
            const d = new Date(meta.dueDate + "T12:00:00");
            d.setDate(d.getDate() - 25);
            return d.toISOString().slice(0, 10);
          })()
        : new Date().toISOString().slice(0, 10));

      // payment = prev_balance + interest - current_balance (accounting equation)
      let paymentMadeOverride: number | undefined;
      if (prevBalance !== null && meta.balance !== null) {
        paymentMadeOverride = Math.max(0, prevBalance - meta.balance + (meta.interestCharged ?? 0));
      }
      prevBalance = meta.balance;

      try {
        const body: Record<string, unknown> = {
          log_history: meta.balance !== null,
          statement_date: statementDate,
          skip_account_update: !isNewest,
          ...(meta.balance !== null && { balance: meta.balance }),
          ...(isNewest && meta.apr !== null && { interest_rate: meta.apr }),
          ...(isNewest && meta.minPayment !== null && { min_monthly_payment: meta.minPayment }),
          ...(isNewest && meta.termMonths !== null && { term_months: meta.termMonths }),
          ...(isNewest && meta.openedDate !== null && { opened_date: meta.openedDate }),
          ...(isNewest && meta.rateTiers.length > 0 && { rate_tiers: meta.rateTiers }),
          ...(isNewest && meta.interestYtd != null && { interest_ytd: meta.interestYtd }),
          ...(paymentMadeOverride !== undefined && { payment_made_override: paymentMadeOverride }),
          ...(meta.interestCharged != null && { interest_charged: meta.interestCharged }),
        };
        const res = await fetch(`/api/debt/${debtId}/apply-statement`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const json = await res.json();
          throw new Error(json.error ?? "Apply failed");
        }
        patchItem(idx, { phase: "done" });
        appliedCount++;
        if (isNewest && meta.rateTiers.length > 0) lastRateTiers = meta.rateTiers;
      } catch (e) {
        patchItem(idx, { phase: "error", error: e instanceof Error ? e.message : "Apply failed" });
      }
    }

    setState({
      status: "batch_complete",
      applied: appliedCount,
      skipped: files.length - appliedCount,
      rateTiers: lastRateTiers,
    });
    router.refresh();
  }, [debtId, router]);

  // ── File handler (single or multi) ──────────────────────────────────────────

  const handleFiles = useCallback(
    (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const pdfs = Array.from(fileList).filter((f) => f.name.toLowerCase().endsWith(".pdf"));
      if (pdfs.length === 0) return;
      if (pdfs.length === 1) {
        scan(pdfs[0]);
      } else {
        setShowBreakdown(false);
        setState({ status: "batch_ready", files: pdfs });
      }
    },
    [scan],
  );

  const isIdle = state.status === "idle" || state.status === "error";
  const hasApplyData =
    state.status === "scanned" &&
    (state.meta.apr !== null || state.meta.balance !== null || state.meta.minPayment !== null ||
     state.meta.termMonths !== null || state.meta.openedDate !== null);

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="space-y-3">
      {/* Privacy notice */}
      <div className="flex items-center gap-1.5 text-[11px] text-faint">
        <svg className="w-3 h-3 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
        PDFs are read in your browser — only redacted text is sent for AI analysis
      </div>

      {/* Drop zone */}
      {isIdle && (
        <>
          <div
            onDrop={e => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
            onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onClick={() => inputRef.current?.click()}
            className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
              dragging ? "border-green-400 bg-pos/10" : "border-border hover:border-ring hover:bg-surface"
            }`}
          >
            <div className="w-9 h-9 mx-auto rounded-xl bg-surface flex items-center justify-center mb-2">
              <svg className="w-4 h-4 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
              </svg>
            </div>
            <p className="text-sm font-medium text-foreground">Drop statement PDFs here</p>
            <p className="text-xs text-faint mt-0.5">One or many — drag multiple files to batch import history</p>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".pdf"
            multiple
            className="hidden"
            onChange={e => { handleFiles(e.target.files); e.target.value = ""; }}
          />
        </>
      )}

      {/* Reading */}
      {state.status === "reading" && (
        <div className="flex items-center gap-3 rounded-xl bg-surface border border-border px-4 py-3">
          <Spinner />
          <p className="text-sm text-muted">Reading PDF in your browser…</p>
        </div>
      )}

      {/* OCR progress */}
      {state.status === "ocr" && (
        <div className="rounded-xl bg-surface border border-border px-4 py-3 space-y-1.5">
          <div className="flex items-center gap-3">
            <Spinner />
            <p className="text-sm text-muted flex-1">Scanning image-based PDF…</p>
            <span className="text-xs text-faint">{state.progress}%</span>
          </div>
          <div className="ml-8 bg-surface rounded-full h-1">
            <div className="bg-green-500 h-1 rounded-full transition-all" style={{ width: `${state.progress}%` }} />
          </div>
        </div>
      )}

      {/* AI analyzing */}
      {state.status === "analyzing" && (
        <div className="flex items-center gap-3 rounded-xl bg-surface border border-border px-4 py-3">
          <Spinner />
          <p className="text-sm text-muted">Analyzing statement…</p>
        </div>
      )}

      {/* Error */}
      {state.status === "error" && (
        <div className="flex items-center gap-2 rounded-xl bg-neg/10 border border-neg/30 px-4 py-3 text-sm text-neg">
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
          {state.message}
        </div>
      )}

      {/* ── Batch ready ───────────────────────────────────────────────────────── */}
      {state.status === "batch_ready" && (
        <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
          <div className="flex items-center justify-between gap-2 px-4 py-3 bg-surface border-b border-border">
            <div>
              <p className="text-xs font-semibold text-foreground">
                {state.files.length} statements selected
              </p>
              <p className="text-[11px] text-faint mt-0.5">
                Sorted oldest → newest. Live balance &amp; APR updated from most recent only.
              </p>
            </div>
            <button onClick={() => setState({ status: "idle" })} className="text-xs text-faint hover:text-muted">✕</button>
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-border">
            {state.files.map((f, i) => (
              <div key={i} className="flex items-center gap-2 px-4 py-2 text-xs text-muted">
                <svg className="w-3.5 h-3.5 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <span className="truncate">{f.name}</span>
              </div>
            ))}
          </div>
          <div className="border-t border-border px-4 py-3 flex items-center gap-3">
            <button
              onClick={() => startBatch(state.files)}
              className="px-3 py-1.5 text-xs font-semibold bg-green-600 hover:bg-green-700 text-white rounded-lg transition-colors"
            >
              Process {state.files.length} statements →
            </button>
            <p className="text-[11px] text-faint">~{Math.ceil(state.files.length / 3 * 15)}s estimate</p>
            <button onClick={() => setState({ status: "idle" })} className="text-xs text-muted underline ml-auto">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ── Batch processing ──────────────────────────────────────────────────── */}
      {state.status === "batch_processing" && (() => {
        const items = state.items;
        const done = items.filter((i) => i.phase === "done" || i.phase === "error").length;
        const pct = items.length > 0 ? Math.round((done / items.length) * 100) : 0;
        return (
          <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="px-4 py-3 bg-surface border-b border-border">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-foreground">Processing {debtName} statements…</p>
                <span className="text-xs text-faint">{done}/{items.length}</span>
              </div>
              <div className="h-1.5 rounded-full bg-surface overflow-hidden">
                <div className="h-full bg-green-500 rounded-full transition-all duration-300" style={{ width: `${pct}%` }} />
              </div>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-border">
              {items.map((item, i) => (
                <div key={i} className="flex items-center gap-2.5 px-4 py-2">
                  <BatchPhaseIcon phase={item.phase} />
                  <span className="flex-1 text-xs text-muted truncate">{item.file.name}</span>
                  <span className="text-[10px] shrink-0">
                    {item.phase === "queued" && <span className="text-faint">Queued</span>}
                    {item.phase === "reading" && <span className="text-faint">Reading…</span>}
                    {item.phase === "analyzing" && <span className="text-accent">Analyzing…</span>}
                    {item.phase === "applying" && <span className="text-pos">Saving…</span>}
                    {item.phase === "done" && (
                      <span className="text-pos">
                        {item.meta?.dueDate ? fmtDate(item.meta.dueDate) : "Done"}
                      </span>
                    )}
                    {item.phase === "error" && (
                      <span className="text-neg" title={item.error}>Error</span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* ── Batch complete ────────────────────────────────────────────────────── */}
      {state.status === "batch_complete" && (
        <div className="rounded-xl border border-pos/30 bg-pos/10 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2">
              <svg className="w-4 h-4 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              <p className="text-sm font-semibold text-pos">
                {state.applied} statement{state.applied !== 1 ? "s" : ""} imported
                {state.skipped > 0 && ` · ${state.skipped} skipped`}
              </p>
            </div>
            <button onClick={() => setState({ status: "idle" })} className="text-xs text-pos underline shrink-0 ml-3">
              Import more
            </button>
          </div>
          {state.rateTiers.length > 1 && (
            <div className="border-t border-pos/30 bg-card">
              <button type="button" onClick={() => setShowBreakdown((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-2.5 text-[11px] text-faint hover:text-muted hover:bg-surface transition-colors">
                <span className="font-semibold uppercase tracking-wider">Balance breakdown by rate</span>
                <svg className={`w-3.5 h-3.5 transition-transform ${showBreakdown ? "rotate-180" : ""}`}
                  fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showBreakdown && <div className="px-4 pb-4"><RateTierBreakdown tiers={state.rateTiers} /></div>}
            </div>
          )}
        </div>
      )}

      {/* ── Single scan results ───────────────────────────────────────────────── */}
      {state.status === "scanned" && (() => {
        const { meta, fileName } = state;
        const nothingFound =
          meta.apr === null && meta.balance === null && meta.minPayment === null &&
          meta.payInFullAmount === null && meta.interestCharged === null &&
          meta.termMonths === null && meta.openedDate === null && meta.notes.length === 0;
        return (
          <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="flex items-center justify-between gap-2 px-4 py-3 bg-surface border-b border-border">
              <p className="text-xs font-semibold text-foreground">Statement analysis</p>
              <span className="text-[10px] text-faint truncate max-w-[180px]">{fileName}</span>
            </div>
            {nothingFound ? (
              <div className="px-4 py-4">
                <p className="text-xs text-muted">No recognizable data found. The statement format may not be supported.</p>
              </div>
            ) : (
              <>
                {(meta.balance !== null || meta.apr !== null || meta.minPayment !== null ||
                  meta.payInFullAmount !== null || meta.interestCharged !== null || meta.dueDate) && (
                  <div className="px-4 py-3 space-y-2.5">
                    {meta.balance !== null && (
                      <DataRow label="Revolving balance" old={`$${fmt(currentBalance)}`} next={`$${fmt(meta.balance)}`} willApply warn={meta.overLimit === true} warnText="over limit" />
                    )}
                    {meta.apr !== null && (
                      <DataRow label="APR" old={`${currentApr}%`} next={`${meta.apr}%`} willApply />
                    )}
                    {meta.minPayment !== null && (
                      <DataRow label="Min payment (revolving)" old={`$${fmt(currentMinPayment)}`} next={`$${fmt(meta.minPayment)}`} willApply />
                    )}
                    {meta.payInFullAmount !== null && (
                      <DataRow label="Pay in full this month" next={`$${fmt(meta.payInFullAmount)}`} willApply={false} info="Covers new charges — not applied to revolving balance" />
                    )}
                    {meta.interestCharged !== null && (
                      <DataRow label="Interest this period" next={`$${fmt(meta.interestCharged)}`} willApply={false} />
                    )}
                    {meta.interestYtd !== null && (
                      <DataRow label={`Interest YTD ${new Date().getFullYear()}`} next={`$${fmt(meta.interestYtd)}`} willApply={false} info="From statement — will update the Interest YTD stat" />
                    )}
                    {meta.dueDate && <DataRow label="Payment due" next={fmtDate(meta.dueDate)} willApply={false} />}
                    {meta.termMonths !== null && (
                      <DataRow
                        label="Loan term"
                        next={`${meta.termMonths} months (${Math.round(meta.termMonths / 12 * 10) / 10} yrs)`}
                        willApply
                      />
                    )}
                    {meta.openedDate !== null && (
                      <DataRow label="Origination date" next={fmtDate(meta.openedDate)} willApply />
                    )}
                  </div>
                )}
                {meta.rateTiers.length > 1 && (
                  <div className="border-t border-border">
                    <button type="button" onClick={() => setShowBreakdown((v) => !v)}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-[11px] text-faint hover:text-muted hover:bg-surface transition-colors">
                      <span className="font-semibold uppercase tracking-wider">Balance breakdown by rate</span>
                      <svg className={`w-3.5 h-3.5 transition-transform ${showBreakdown ? "rotate-180" : ""}`}
                        fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    {showBreakdown && <div className="px-4 pb-4"><RateTierBreakdown tiers={meta.rateTiers} /></div>}
                  </div>
                )}
                {(meta.apr === null || meta.minPayment === null) && (meta.balance !== null) && (
                  <div className="border-t border-warn/30 px-4 py-3 bg-warn/10">
                    <p className="text-xs text-warn">
                      <span className="font-semibold">Heads up:</span>{" "}
                      {meta.apr === null && meta.minPayment === null
                        ? "APR and minimum payment weren't detected on this statement."
                        : meta.apr === null
                          ? "APR wasn't detected on this statement."
                          : "Minimum payment wasn't detected on this statement."}
                      {" "}You may need to edit the account manually after applying.
                    </p>
                  </div>
                )}
                {meta.notes.length > 0 && (
                  <div className="border-t border-border px-4 py-3 bg-surface/60">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">Key takeaways</p>
                    <ul className="space-y-1.5">
                      {meta.notes.map((note, i) => (
                        <li key={i} className="flex items-start gap-2 text-xs text-muted">
                          <span className="text-pos mt-0.5 shrink-0">•</span>
                          {note}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="border-t border-border px-4 py-3 flex items-center gap-3">
                  {hasApplyData && (
                    <button onClick={() => apply(meta)}
                      className="px-3 py-1.5 text-xs font-semibold bg-green-600 hover:bg-green-700 text-white rounded-lg transition-colors">
                      Apply to {debtName} →
                    </button>
                  )}
                  <button onClick={() => setState({ status: "idle" })} className="text-xs text-muted underline">
                    Dismiss
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* Applying */}
      {state.status === "applying" && (
        <div className="flex items-center gap-3 rounded-xl bg-surface border border-border px-4 py-3">
          <Spinner />
          <p className="text-sm text-muted">Updating {debtName}…</p>
        </div>
      )}

      {/* Applied */}
      {state.status === "applied" && (
        <div className="rounded-xl border border-pos/30 bg-pos/10 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2">
              <svg className="w-4 h-4 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              <p className="text-sm font-semibold text-pos">
                {debtName} updated — amortization schedule refreshed
              </p>
            </div>
            <button onClick={() => setState({ status: "idle" })} className="text-xs text-pos underline shrink-0 ml-3">
              Scan another
            </button>
          </div>
          {state.rateTiers.length > 1 && (
            <div className="border-t border-pos/30 bg-card">
              <button type="button" onClick={() => setShowBreakdown((v) => !v)}
                className="w-full flex items-center justify-between px-4 py-2.5 text-[11px] text-faint hover:text-muted hover:bg-surface transition-colors">
                <span className="font-semibold uppercase tracking-wider">Balance breakdown by rate</span>
                <svg className={`w-3.5 h-3.5 transition-transform ${showBreakdown ? "rotate-180" : ""}`}
                  fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {showBreakdown && <div className="px-4 pb-4"><RateTierBreakdown tiers={state.rateTiers} /></div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function Spinner() {
  return (
    <svg className="w-5 h-5 text-pos animate-spin shrink-0" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
    </svg>
  );
}

function BatchPhaseIcon({ phase }: { phase: BatchItemPhase }) {
  if (phase === "done") {
    return (
      <svg className="w-3.5 h-3.5 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
      </svg>
    );
  }
  if (phase === "error") {
    return (
      <svg className="w-3.5 h-3.5 text-neg shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
      </svg>
    );
  }
  if (phase === "queued") {
    return <span className="w-3.5 h-3.5 rounded-full border-2 border-border shrink-0 inline-block" />;
  }
  return (
    <svg className="w-3.5 h-3.5 text-pos animate-spin shrink-0" fill="none" viewBox="0 0 24 24">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
    </svg>
  );
}

function DataRow({
  label, old: oldVal, next, willApply, warn, warnText, info,
}: {
  label: string; old?: string; next: string; willApply: boolean;
  warn?: boolean; warnText?: string; info?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 text-xs">
      <div className="min-w-0">
        <span className="text-muted">{label}</span>
        {info && <p className="text-[10px] text-faint mt-0.5">{info}</p>}
      </div>
      <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
        {oldVal && <span className="text-faint line-through">{oldVal}</span>}
        <span className={`font-semibold ${warn ? "text-warn" : "text-foreground"}`}>{next}</span>
        {warn && warnText && (
          <span className="text-[9px] bg-warn/10 text-warn px-1 py-0.5 rounded font-semibold uppercase tracking-wide">{warnText}</span>
        )}
        {willApply && (
          <span className="text-[9px] bg-pos/10 text-pos px-1 py-0.5 rounded font-medium">will apply</span>
        )}
      </div>
    </div>
  );
}