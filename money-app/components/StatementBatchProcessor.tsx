"use client";

import { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { applyStatementCategories } from "@/lib/statement-apply";
import { readJsonReply } from "@/lib/ai-reader-client";

// ── Types ─────────────────────────────────────────────────────────────────────

type BatchTxn = {
  date: string;
  payee: string;
  amount: number;
  category?: string;
};

type FileStatus =
  | "queued"
  | "reading"
  | "ocr"
  | "parsing"
  | "categorizing"
  | "applying"
  | "done"
  | "error";

type QueueItem = {
  id: string;
  file: File;
  status: FileStatus;
  ocrProgress: number;
  transactions: BatchTxn[];
  addedCount: number;
  error: string | null;
  institution: string | null;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const BALANCE_ROW = /\b(previous|new)\s+balance\b|^balance\s+subject|\bnew\s*$/i;

function redact(text: string): string {
  return text
    .replace(/\b\d{9,}\b/g, "[ACCT]")
    .replace(/[X*x•]{3,}\d{3,}/g, "[ACCT]")
    .replace(/\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g, "[SSN]")
    .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g, "[PHONE]")
    .replace(/\b\d{8}\b/g, "[ACCT]");
}

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string) {
  return new Date(iso + "T12:00:00").toLocaleDateString("en-US", {
    month: "short", day: "numeric",
  });
}

function detectInstitution(text: string): string | null {
  const patterns: [RegExp, string][] = [
    [/kinecta/i, "Kinecta"],
    [/keybank|key bank/i, "KeyBank"],
    [/sofi/i, "SoFi"],
    [/chase/i, "Chase"],
    [/bank of america|bofa/i, "Bank of America"],
    [/wells fargo/i, "Wells Fargo"],
    [/citi(?:bank)?/i, "Citi"],
    [/american express|amex/i, "American Express"],
    [/discover/i, "Discover"],
    [/capital one/i, "Capital One"],
    [/us bank/i, "US Bank"],
    [/pnc bank/i, "PNC"],
    [/td bank/i, "TD Bank"],
  ];
  for (const [re, name] of patterns) {
    if (re.test(text)) return name;
  }
  return null;
}

// ── Core per-file pipeline ────────────────────────────────────────────────────

async function extractTextViaPdfjs(file: File): Promise<string> {
  const pdfjsLib = await import("pdfjs-dist");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (pdfjsLib as any).GlobalWorkerOptions.workerSrc =
    `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  let full = "";
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    full += content.items.map((i) => ("str" in i ? (i.str ?? "") : "")).join(" ") + "\n";
  }
  return full;
}

async function ocrFile(
  file: File,
  onProgress: (pct: number) => void
): Promise<string> {
  const pdfjsLib = await import("pdfjs-dist");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (pdfjsLib as any).GlobalWorkerOptions.workerSrc =
    `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;

  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
  const numPages = pdf.numPages;

  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng");

  let allText = "";
  for (let p = 1; p <= numPages; p++) {
    const page = await pdf.getPage(p);
    // Use scale 3 for better OCR accuracy on low-DPI or faint scans
    const vp = page.getViewport({ scale: 3 });
    const canvas = document.createElement("canvas");
    canvas.width = vp.width;
    canvas.height = vp.height;
    const ctx = canvas.getContext("2d")!;
    // White background so Tesseract doesn't see a transparent/black canvas
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
    const { data: { text } } = await worker.recognize(canvas);
    allText += text + "\n";
    onProgress(Math.round((p / numPages) * 100));
  }
  await worker.terminate();
  return allText;
}

async function serverExtractText(file: File): Promise<string> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/extract-statement-text", { method: "POST", body: form });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(json.error ?? "Server extraction failed");
  return json.text ?? "";
}

async function aiParseTransactions(text: string): Promise<BatchTxn[]> {
  const res = await fetch("/api/extract-transactions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: redact(text) }),
  });
  const json = await readJsonReply<{ transactions?: BatchTxn[]; error?: string }>(res);
  if (!res.ok || json.error) throw new Error(json.error ?? "AI parse failed");
  return (json.transactions ?? []) as BatchTxn[];
}

async function aiCategorize(
  txns: BatchTxn[],
  categories: string[],
  institution: string | null
): Promise<BatchTxn[]> {
  const res = await fetch("/api/categorize-statement", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      transactions: txns.map(t => ({ ...t, payee: redact(t.payee) })),
      categories,
      institution,
    }),
  });
  const json = await readJsonReply<{ results?: { date: string; payee: string; amount: number; suggestedCategory: string }[]; error?: string }>(res);
  if (!res.ok || json.error) throw new Error(json.error ?? "Categorize failed");
  return (json.results ?? []).map((r: { date: string; payee: string; amount: number; suggestedCategory: string }) => ({
    date: r.date,
    payee: r.payee,
    amount: r.amount,
    category: r.suggestedCategory,
  }));
}

// ── Component ─────────────────────────────────────────────────────────────────

export function StatementBatchProcessor() {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const supabase = useMemo(() => createClient(), []);

  // Load categories once
  useEffect(() => {
    supabase.from("custom_categories").select("name").order("name").then(({ data }) => {
      setCategories((data ?? []).map(r => r.name as string));
    });
  }, [supabase]);

  function updateItem(id: string, patch: Partial<QueueItem>) {
    setQueue(q => q.map(item => item.id === id ? { ...item, ...patch } : item));
  }

  function addFiles(files: File[]) {
    const pdfs = files.filter(f => f.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length === 0) return;
    const newItems: QueueItem[] = pdfs.map(f => ({
      id: `${f.name}-${f.size}-${Date.now()}-${Math.random()}`,
      file: f,
      status: "queued",
      ocrProgress: 0,
      transactions: [],
      addedCount: 0,
      error: null,
      institution: null,
    }));
    setQueue(q => [...q, ...newItems]);
    setDone(false);
  }

  const processFile = useCallback(async (item: QueueItem) => {
    const { id, file } = item;

    // Step 1 — try pdfjs text extraction
    updateItem(id, { status: "reading" });
    let text = "";
    let useOcr = false;

    try {
      text = await extractTextViaPdfjs(file);
      if (text.trim().length < 100) useOcr = true;
    } catch {
      useOcr = true;
    }

    // Detect institution from whatever text we have
    const institution = detectInstitution(text) || item.institution;
    updateItem(id, { institution });

    // Step 2 — if text is OK, check if we got real (non-balance) lines
    if (!useOcr && text.trim().length >= 100) {
      const hasOnlyBalanceRows = text
        .split("\n")
        .filter(l => l.trim().length > 0)
        .every(l => BALANCE_ROW.test(l.trim()));
      if (hasOnlyBalanceRows) useOcr = true;
    }

    // Step 3 — OCR if needed
    if (useOcr) {
      updateItem(id, { status: "ocr", ocrProgress: 0 });
      try {
        const ocrText = await ocrFile(file, pct => updateItem(id, { ocrProgress: pct }));
        // Keep whichever gave more content
        if (ocrText.trim().length > text.trim().length) text = ocrText;
      } catch {
        // OCR threw — keep pdfjs text and try server fallback below
      }
      const inst = detectInstitution(text) || institution;
      updateItem(id, { institution: inst });
    }

    // If browser-side got nothing, try server-side pdf-parse fallback
    if (text.trim().length < 20) {
      updateItem(id, { status: "reading" });
      try {
        text = await serverExtractText(file);
      } catch (e) {
        updateItem(id, { status: "error", error: `Couldn't read PDF. Try re-downloading from your bank. (${e instanceof Error ? e.message : String(e)})` });
        return;
      }
    }

    if (text.trim().length < 20) {
      updateItem(id, { status: "error", error: "Couldn't extract any text from this PDF — try re-downloading it." });
      return;
    }

    // Step 4 — AI parse
    updateItem(id, { status: "parsing" });
    let txns: BatchTxn[];
    try {
      txns = await aiParseTransactions(text);
    } catch (e) {
      updateItem(id, { status: "error", error: `Parse failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }

    if (txns.length === 0) {
      updateItem(id, { status: "error", error: "No transactions found in this statement." });
      return;
    }

    // Step 5 — AI categorize
    const inst = detectInstitution(text) || item.institution;
    updateItem(id, { status: "categorizing", institution: inst });
    let categorized: BatchTxn[];
    try {
      categorized = await aiCategorize(txns, categories, inst);
    } catch (e) {
      updateItem(id, { status: "error", error: `Categorize failed: ${e instanceof Error ? e.message : String(e)}` });
      return;
    }

    // Step 6 — Apply to Supabase
    updateItem(id, { status: "applying" });
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in");

      // Which card is this? Several cards from one bank all match the bank's
      // name, and taking the first one let a statement for card A re-label
      // card B's charges. Use the card whose last 4 digits appear in the
      // statement; with one card from this bank, that's it; otherwise stop
      // rather than guess.
      let account: { name: string | null; id: string | null; ids: string[] } = { name: null, id: null, ids: [] };
      if (inst) {
        const { data: accts } = await supabase
          .from("plaid_accounts")
          .select("id, name, custom_name, mask")
          .ilike("name", `%${inst}%`)
          .limit(20);
        const all = accts ?? [];
        const head = text.slice(0, 4000);
        const masks = [...new Set(all.map((a) => String(a.mask ?? "")).filter((m) => /^\d{4}$/.test(m)))];
        const seen = masks.filter((m) => new RegExp(`(?<!\\d)${m}(?!\\d)`).test(head));
        const pick = seen.length === 1 ? seen[0] : masks.length === 1 ? masks[0] : null;
        if (!pick && all.length > 0) {
          updateItem(id, {
            status: "error",
            error: `Couldn't tell which ${inst} card this statement is for. Open it on its own to categorize it.`,
          });
          return;
        }
        const forCard = pick ? all.filter((a) => String(a.mask ?? "") === pick) : [];
        if (all.length === 0) {
          // No linked card from this bank: new lines are saved under the
          // bank's name, as before.
          account = { name: inst, id: null, ids: [] };
        } else if (forCard.length > 0) {
          const a = forCard[0];
          account = {
            name: (a.custom_name as string | null) ?? (a.name as string) ?? inst,
            id: String(a.id),
            ids: forCard.map((x) => String(x.id)),
          };
        }
      }

      // Shared with the single-statement screen (lib/statement-apply.ts):
      // scoped to this card, each existing row claimed once, repeats kept.
      const lines = categorized
        .filter((r) => r.category && r.category !== "Other" && r.category !== "—")
        .map((r) => ({ date: r.date, payee: r.payee, amount: r.amount, category: r.category as string }));
      const res = await applyStatementCategories(supabase, user.id, lines, account);
      if (res.failed > 0) {
        updateItem(id, {
          status: "error",
          error: `${res.failed} line${res.failed === 1 ? "" : "s"} could not be saved: ${res.firstError}`,
          transactions: categorized,
          addedCount: res.updated + res.inserted,
        });
        return;
      }
      const addedCount = res.updated + res.inserted;

      updateItem(id, { status: "done", transactions: categorized, addedCount });
    } catch (e) {
      updateItem(id, { status: "error", error: `Save failed: ${e instanceof Error ? e.message : String(e)}` });
    }
  }, [supabase, categories]);

  const startBatch = useCallback(async () => {
    setRunning(true);
    setDone(false);
    const pending = queue.filter(i => i.status === "queued" || i.status === "error");
    for (const item of pending) {
      await processFile(item);
    }
    setRunning(false);
    setDone(true);
  }, [queue, processFile]);

  const totalAdded = queue.reduce((s, i) => s + i.addedCount, 0);
  const doneCount = queue.filter(i => i.status === "done").length;
  const errorCount = queue.filter(i => i.status === "error").length;
  const queuedCount = queue.filter(i => i.status === "queued").length;

  return (
    <div className="space-y-4">
      {/* Drop zone */}
      <div
        onDrop={e => { e.preventDefault(); setDragging(false); addFiles([...e.dataTransfer.files]); }}
        onDragOver={e => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onClick={() => inputRef.current?.click()}
        className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
          dragging ? "border-green-400 bg-pos/10" : "border-border hover:border-ring hover:bg-surface"
        }`}
      >
        <div className="w-10 h-10 mx-auto rounded-xl bg-surface flex items-center justify-center mb-2">
          <svg className="w-5 h-5 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
              d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
          </svg>
        </div>
        <p className="text-sm font-medium text-foreground">Drop PDFs here</p>
        <p className="text-xs text-faint mt-0.5">Select multiple files — processed one at a time in your browser</p>
        <div className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 bg-surface rounded-lg">
          <svg className="w-3 h-3 text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
          <span className="text-xs text-muted font-medium">PDFs stay on your device</span>
        </div>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf"
        multiple
        className="hidden"
        onChange={e => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }}
      />

      {/* Queue */}
      {queue.length > 0 && (
        <div className="rounded-2xl border border-border overflow-hidden">
          {/* Header + controls */}
          <div className="flex items-center justify-between px-5 py-3 bg-card border-b border-border">
            <div className="flex items-center gap-3">
              <p className="text-sm font-semibold text-foreground">
                {queue.length} file{queue.length !== 1 ? "s" : ""}
              </p>
              {(doneCount > 0 || errorCount > 0) && (
                <div className="flex items-center gap-2 text-xs">
                  {doneCount > 0 && <span className="text-pos font-medium">✓ {doneCount} done</span>}
                  {errorCount > 0 && <span className="text-neg font-medium">✗ {errorCount} error{errorCount !== 1 ? "s" : ""}</span>}
                  {totalAdded > 0 && <span className="text-muted">· {totalAdded} transactions saved</span>}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {!running && queuedCount > 0 && (
                <button
                  onClick={startBatch}
                  className="px-4 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold transition-colors"
                >
                  Start {queuedCount > 1 ? `all ${queuedCount}` : ""} →
                </button>
              )}
              {!running && errorCount > 0 && queuedCount === 0 && (
                <button
                  onClick={() => {
                    setQueue(q => q.map(i => i.status === "error" ? { ...i, status: "queued", error: null } : i));
                  }}
                  className="px-3 py-1.5 rounded-lg bg-warn/10 hover:bg-amber-200 text-warn text-xs font-semibold transition-colors"
                >
                  Retry errors
                </button>
              )}
              {!running && (
                <button
                  onClick={() => { setQueue([]); setDone(false); }}
                  className="px-3 py-1.5 rounded-lg bg-surface hover:bg-surface text-muted text-xs font-semibold transition-colors"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* File rows */}
          <div className="divide-y divide-border">
            {queue.map(item => (
              <FileRow key={item.id} item={item} />
            ))}
          </div>

          {/* Summary footer */}
          {done && (
            <div className="px-5 py-3 bg-pos/10 border-t border-pos/30 flex items-center justify-between">
              <p className="text-sm font-semibold text-pos">
                ✓ Batch complete — {totalAdded} transaction{totalAdded !== 1 ? "s" : ""} saved to MoneyApp
              </p>
              <a href="/personal/statement-history" className="text-xs text-pos underline font-medium">
                View history →
              </a>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── File row ──────────────────────────────────────────────────────────────────

function FileRow({ item }: { item: QueueItem }) {
  const [expanded, setExpanded] = useState(false);

  const statusBadge = {
    queued:       { label: "Queued",       color: "bg-surface text-muted" },
    reading:      { label: "Reading…",     color: "bg-accent/10 text-accent" },
    ocr:          { label: `OCR ${item.ocrProgress}%`, color: "bg-accent/10 text-accent" },
    parsing:      { label: "AI Parsing…",  color: "bg-purple-50 text-purple-700" },
    categorizing: { label: "Categorizing…",color: "bg-warn/10 text-warn" },
    applying:     { label: "Saving…",      color: "bg-warn/10 text-warn" },
    done:         { label: `✓ ${item.addedCount} saved`, color: "bg-pos/10 text-pos" },
    error:        { label: "✗ Error",      color: "bg-neg/10 text-neg" },
  }[item.status];

  const isActive = ["reading","ocr","parsing","categorizing","applying"].includes(item.status);

  return (
    <div>
      <div
        className={`flex items-center gap-3 px-4 py-3 ${item.status === "done" && item.transactions.length > 0 ? "cursor-pointer hover:bg-surface" : ""}`}
        onClick={() => item.status === "done" && item.transactions.length > 0 && setExpanded(e => !e)}
      >
        {/* Status icon */}
        <div className="shrink-0 w-6 flex justify-center">
          {isActive ? (
            <div className="w-4 h-4 border-2 border-border border-t-green-500 rounded-full animate-spin" />
          ) : item.status === "done" ? (
            <svg className="w-4 h-4 text-pos" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          ) : item.status === "error" ? (
            <svg className="w-4 h-4 text-neg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          ) : (
            <div className="w-2 h-2 rounded-full bg-surface" />
          )}
        </div>

        {/* File name */}
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-foreground truncate">{item.file.name}</p>
          {item.institution && (
            <p className="text-[10px] text-faint mt-0.5">{item.institution}</p>
          )}
          {item.status === "error" && item.error && (
            <p className="text-[10px] text-neg mt-0.5 line-clamp-1">{item.error}</p>
          )}
        </div>

        {/* OCR progress bar */}
        {item.status === "ocr" && (
          <div className="w-20 h-1.5 bg-surface rounded-full overflow-hidden shrink-0">
            <div
              className="h-full bg-blue-400 rounded-full transition-all duration-300"
              style={{ width: `${item.ocrProgress}%` }}
            />
          </div>
        )}

        {/* Badge */}
        <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusBadge.color}`}>
          {statusBadge.label}
        </span>

        {/* Expand chevron */}
        {item.status === "done" && item.transactions.length > 0 && (
          <svg
            className={`w-3.5 h-3.5 text-faint shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </div>

      {/* Expanded transactions */}
      {expanded && item.transactions.length > 0 && (
        <div className="ml-10 mr-4 mb-3 rounded-xl border border-border overflow-hidden divide-y divide-border bg-surface/40">
          {item.transactions.map((t, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2 text-xs">
              <span className="text-faint shrink-0 w-12">{fmtDate(t.date)}</span>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-foreground truncate">{t.payee}</p>
                {t.category && (
                  <p className="text-[10px] text-faint truncate mt-0.5">{t.category}</p>
                )}
              </div>
              <span className={`font-semibold shrink-0 ${t.amount >= 0 ? "text-pos" : "text-foreground"}`}>
                {t.amount >= 0 ? "+" : "−"}${fmt(Math.abs(t.amount))}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}