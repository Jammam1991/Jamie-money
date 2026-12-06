"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { statementSourceHash } from "@/lib/dedup";
import { pdfTooBigForVision, readJsonReply } from "@/lib/ai-reader-client";

// ── Types ─────────────────────────────────────────────────────────────────────

type Txn = {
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
  | "review"
  | "applying"
  | "done"
  | "error";

type QueueItem = {
  id: string;
  file: File;
  status: FileStatus;
  ocrProgress: number;
  addedCount: number;
  error: string | null;
  meta: StatementMeta | null;
  categorizedTxns: Txn[] | null;
};

type StatementMeta = {
  apr: number | null;
  newBalance: number | null;
  minPayment: number | null;
};

type HistorySession = {
  sessionId: string;
  uploadedAt: string;
  transactions: HistoryTxn[];
  totalDebits: number;
  totalCredits: number;
};

type HistoryTxn = {
  id: string;
  date: string;
  payee: string | null;
  amount: number;
  category: string | null;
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
    month: "short", day: "numeric", year: "numeric",
  });
}

function fmtUpload(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
}

function extractMeta(text: string): StatementMeta {
  const parseAmt = (s: string | undefined) => s ? parseFloat(s.replace(/,/g, "")) : null;

  // APR — try several Kinecta formats:
  // "APR is 11.240%"  |  "Annual Percentage Rate ... 11.240%"  |  "11.240% (v)" in a table
  const aprMatch =
    text.match(/(?:annual percentage rate|apr)\s+is\s+(\d+\.\d+)\s*%/i) ??
    text.match(/(?:annual percentage rate|apr)[^\d\n]{0,30}(\d+\.\d+)\s*%/i) ??
    text.match(/(\d{1,2}\.\d{1,3})\s*%\s*\(v\)/i) ??   // "11.240% (v)" variable-rate marker
    text.match(/(?:annual percentage rate|apr)[^\d]*(\d+\.\d+)\s*%/i);

  // Balance — "New Balance: $35,501.76"  |  "New Balance\n35,501.76"  |  table cell value
  const balMatch =
    text.match(/new\s+balance[^:\d$\n]{0,10}:?\s*\$?([\d,]+\.\d{2})/i) ??
    text.match(/new\s+balance[\s\S]{0,40}?([\d,]{4,}\.\d{2})/i);

  // Min payment — "Minimum Payment Due: $2,842.00"  |  "Minimum Payment: $..."
  const minMatch =
    text.match(/minimum\s+payment\s+due[^:\d$\n]{0,5}:?\s*\$?([\d,]+\.\d{2})/i) ??
    text.match(/minimum\s+(?:payment|amount\s+due)[^\d$\n]{0,10}\$?([\d,]+\.\d{2})/i) ??
    text.match(/minimum\s+(?:payment|amount\s+due)[^\d$]*\$?([\d,]+\.?\d*)/i);

  return {
    apr: aprMatch ? parseFloat(aprMatch[1]) : null,
    newBalance: balMatch ? parseAmt(balMatch[1]) : null,
    minPayment: minMatch ? parseAmt(minMatch[1]) : null,
  };
}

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

async function ocrFile(file: File, onProgress: (pct: number) => void): Promise<string> {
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

// Sends the raw PDF to Claude for native reading — used when all text
// extraction approaches fail (e.g. image-based PDFs like Kinecta's).
async function visionExtract(file: File): Promise<{ txns: Txn[]; meta: StatementMeta | null }> {
  const tooBig = pdfTooBigForVision(file);
  if (tooBig) throw new Error(tooBig);
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  const pdf = btoa(binary);

  const res = await fetch("/api/vision-extract-transactions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pdf }),
  });
  const json = await readJsonReply<{
    transactions?: Txn[];
    meta?: StatementMeta | null;
    error?: string;
  }>(res);
  if (!res.ok || json.error) throw new Error(json.error ?? "Vision extraction failed");
  return {
    txns: json.transactions ?? [],
    meta: json.meta ?? null,
  };
}

// ── Sub-components ────────────────────────────────────────────────────────────

function FileRow({ item }: { item: QueueItem }) {
  const statusLabel: Record<FileStatus, string> = {
    queued: "Queued",
    reading: "Reading…",
    ocr: `Scanning…`,
    parsing: "Parsing…",
    categorizing: "Categorizing…",
    review: `${item.categorizedTxns?.length ?? 0} txn${(item.categorizedTxns?.length ?? 0) !== 1 ? "s" : ""} ready to review`,
    applying: "Saving…",
    done: item.addedCount === 0 ? "No transactions — statement data detected" : `${item.addedCount} txn${item.addedCount !== 1 ? "s" : ""} added`,
    error: "Error",
  };

  return (
    <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-surface border border-border">
      {/* Icon */}
      <div className="shrink-0">
        {item.status === "done" && (
          <div className="w-6 h-6 rounded-full bg-pos/10 flex items-center justify-center">
            <svg className="w-3.5 h-3.5 text-pos" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          </div>
        )}
        {item.status === "error" && (
          <div className="w-6 h-6 rounded-full bg-neg/10 flex items-center justify-center">
            <svg className="w-3.5 h-3.5 text-neg" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </div>
        )}
        {item.status === "queued" && (
          <div className="w-6 h-6 rounded-full bg-surface flex items-center justify-center">
            <svg className="w-3 h-3 text-faint" fill="currentColor" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="3" />
            </svg>
          </div>
        )}
        {item.status === "review" && (
          <div className="w-6 h-6 rounded-full bg-warn/10 flex items-center justify-center">
            <svg className="w-3.5 h-3.5 text-warn" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
            </svg>
          </div>
        )}
        {!["done", "error", "queued", "review"].includes(item.status) && (
          <svg className="w-6 h-6 text-pos animate-spin" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
          </svg>
        )}
      </div>

      {/* Name + status */}
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-foreground truncate">{item.file.name}</p>
        {item.status === "ocr" ? (
          <div className="flex items-center gap-2 mt-0.5">
            <div className="flex-1 bg-surface rounded-full h-1">
              <div className="bg-green-500 h-1 rounded-full transition-all" style={{ width: `${item.ocrProgress}%` }} />
            </div>
            <span className="text-[10px] text-faint shrink-0">{item.ocrProgress}%</span>
          </div>
        ) : (
          <p className={`text-[10px] mt-0.5 ${item.status === "error" ? "text-neg" : item.status === "done" ? "text-pos" : item.status === "review" ? "text-warn" : "text-faint"}`}>
            {item.status === "error" ? item.error : statusLabel[item.status]}
          </p>
        )}
      </div>
    </div>
  );
}

function SessionRow({ session }: { session: HistorySession }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-border rounded-xl overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-4 py-3 hover:bg-surface text-left transition-colors"
      >
        <span className="text-xs text-muted">{fmtUpload(session.uploadedAt)}</span>
        <div className="flex items-center gap-3">
          {session.totalDebits > 0 && (
            <span className="text-xs font-semibold text-foreground">−${fmt(session.totalDebits)}</span>
          )}
          {session.totalCredits > 0 && (
            <span className="text-xs font-semibold text-pos">+${fmt(session.totalCredits)}</span>
          )}
          <span className="text-xs text-faint">{session.transactions.length} txn{session.transactions.length !== 1 ? "s" : ""}</span>
          <svg className={`w-4 h-4 text-faint transition-transform ${open ? "rotate-180" : ""}`}
            fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>
      {open && (
        <div className="border-t border-border divide-y divide-border bg-surface/40">
          {session.transactions.map(t => (
            <div key={t.id} className="flex items-center gap-3 px-4 py-2.5 text-xs">
              <span className="text-faint shrink-0 w-20">{fmtDate(t.date)}</span>
              <div className="flex-1 min-w-0">
                <p className="font-medium text-foreground truncate">{t.payee || "—"}</p>
                {t.category && <p className="text-faint truncate text-[10px] mt-0.5">{t.category}</p>}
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

// ── Main component ────────────────────────────────────────────────────────────

export function DebtStatements({
  debtId,
  debtName,
  plaidAccountId,
  currentApr,
  currentBalance,
  currentMinPayment,
  institution,
}: {
  debtId: string;
  debtName: string;
  plaidAccountId: string | null;
  currentApr: number;
  currentBalance: number;
  currentMinPayment: number;
  institution?: string | null;
}) {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [running, setRunning] = useState(false);
  const [batchDone, setBatchDone] = useState(false);

  // Review step — after categorizing, before saving
  const [reviewEdits, setReviewEdits] = useState<Record<string, string>>({});
  const [applyingReview, setApplyingReview] = useState(false);

  // Pending meta update from last processed file
  const [pendingMeta, setPendingMeta] = useState<StatementMeta | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateDone, setUpdateDone] = useState(false);

  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);

  useEffect(() => {
    supabase.from("custom_categories").select("name").order("name").then(({ data }) => {
      setCategories((data ?? []).map(r => r.name as string));
    });
    loadHistory();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadHistory = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    let q = supabase
      .from("transactions")
      .select("id, date, payee, amount, category, account, plaid_account_id, created_at")
      .eq("user_id", user.id)
      .like("source_hash", "stmt-%")
      .order("created_at", { ascending: false })
      .limit(500);
    if (plaidAccountId) {
      q = q.eq("plaid_account_id", plaidAccountId);
    } else {
      q = q.ilike("account", `%${debtName.split(" ")[0]}%`);
    }
    const { data: rows } = await q;
    if (!rows || rows.length === 0) { setSessions([]); return; }
    type RawRow = typeof rows[0];
    const grouped: HistorySession[] = [];
    let current: HistorySession | null = null;
    for (const row of rows as RawRow[]) {
      const t = new Date(row.created_at as string).getTime();
      const isNew = !current || Math.abs(new Date(current.uploadedAt).getTime() - t) > 2 * 60 * 1000;
      if (isNew) {
        current = { sessionId: row.id as string, uploadedAt: row.created_at as string, transactions: [], totalDebits: 0, totalCredits: 0 };
        grouped.push(current);
      }
      const amt = Number(row.amount);
      current!.transactions.push({ id: row.id as string, date: row.date as string, payee: row.payee as string | null, amount: amt, category: row.category as string | null });
      if (amt < 0) current!.totalDebits += Math.abs(amt);
      else current!.totalCredits += amt;
    }
    setSessions(grouped);
  }, [supabase, plaidAccountId, debtName]);

  const updateItem = useCallback((id: string, patch: Partial<QueueItem>) => {
    setQueue(q => q.map(item => item.id === id ? { ...item, ...patch } : item));
  }, []);

  function addFiles(files: File[]) {
    const pdfs = files.filter(f => f.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length === 0) return;
    const newItems: QueueItem[] = pdfs.map(f => ({
      id: `${f.name}-${f.size}-${Date.now()}-${Math.random()}`,
      file: f,
      status: "queued",
      ocrProgress: 0,
      addedCount: 0,
      error: null,
      meta: null,
      categorizedTxns: null,
    }));
    setQueue(q => [...q, ...newItems]);
    setBatchDone(false);
    setUpdateDone(false);
    setPendingMeta(null);
  }

  const processFile = useCallback(async (item: QueueItem) => {
    const { id, file } = item;

    updateItem(id, { status: "reading" });
    let text = "";
    let useOcr = false;
    try {
      text = await extractTextViaPdfjs(file);
      if (text.trim().length < 100) useOcr = true;
    } catch { useOcr = true; }

    if (!useOcr && text.trim().length >= 100) {
      const hasOnlyBalanceRows = text.split("\n").filter(l => l.trim().length > 0).every(l => BALANCE_ROW.test(l.trim()));
      if (hasOnlyBalanceRows) useOcr = true;
    }

    if (useOcr) {
      updateItem(id, { status: "ocr", ocrProgress: 0 });
      try {
        const ocrText = await ocrFile(file, pct => updateItem(id, { ocrProgress: pct }));
        // Keep whichever gave more content — OCR or original pdfjs
        if (ocrText.trim().length > text.trim().length) text = ocrText;
      } catch {
        // OCR threw — keep whatever pdfjs gave us and try server fallback below
      }
    }

    // If browser-side extraction got nothing, try the server-side pdf-parse fallback
    if (text.trim().length < 20) {
      updateItem(id, { status: "reading" });
      try {
        text = await serverExtractText(file);
      } catch (e) {
        updateItem(id, { status: "error", error: `Couldn't read this PDF. Try re-downloading it from your bank. (${e instanceof Error ? e.message : String(e)})` });
        return null;
      }
    }

    // AI parse — also returns meta (APR/balance/minPayment) alongside transactions
    updateItem(id, { status: "parsing" });
    let txns: Txn[];
    let aiMeta: StatementMeta | null = null;

    if (text.trim().length < 20) {
      // All text extraction failed — send PDF directly to Claude for native reading
      try {
        const { txns: vTxns, meta: vMeta } = await visionExtract(file);
        txns = vTxns;
        aiMeta = vMeta;
      } catch (e) {
        updateItem(id, { status: "error", error: `Vision parse failed: ${e instanceof Error ? e.message : String(e)}` });
        return null;
      }
    } else {
      try {
        const res = await fetch("/api/extract-transactions", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: redact(text) }),
        });
        const json = await readJsonReply<{ transactions?: Txn[]; meta?: { apr?: number | null; newBalance?: number | null; minPayment?: number | null } | null; error?: string }>(res);
        if (!res.ok || json.error) throw new Error(json.error ?? "AI parse failed");
        txns = json.transactions ?? [];
        // Merge AI meta with regex meta — prefer AI values when present
        if (json.meta) {
          const regexMeta = extractMeta(text);
          aiMeta = {
            apr: json.meta.apr ?? regexMeta.apr,
            newBalance: json.meta.newBalance ?? regexMeta.newBalance,
            minPayment: json.meta.minPayment ?? regexMeta.minPayment,
          };
        } else {
          aiMeta = extractMeta(text);
        }
      } catch (e) {
        updateItem(id, { status: "error", error: `Parse failed: ${e instanceof Error ? e.message : String(e)}` });
        return null;
      }
    }

    if (txns.length === 0) {
      // No transactions, but if we found APR/balance data still surface that
      const hasMeta = aiMeta !== null && (aiMeta.apr !== null || aiMeta.newBalance !== null || aiMeta.minPayment !== null);
      if (hasMeta) {
        updateItem(id, { status: "done", addedCount: 0, meta: aiMeta });
        return aiMeta;
      }
      updateItem(id, { status: "error", error: "No transactions found in this statement." });
      return null;
    }

    // AI categorize
    updateItem(id, { status: "categorizing" });
    let categorized: Txn[];
    const inst = institution ?? debtName.split(" ")[0];
    try {
      const res = await fetch("/api/categorize-statement", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transactions: txns.map(t => ({ ...t, payee: redact(t.payee) })),
          categories,
          institution: inst,
        }),
      });
      const json = await readJsonReply<{ results?: { date: string; payee: string; amount: number; suggestedCategory: string }[]; error?: string }>(res);
      if (!res.ok || json.error) throw new Error(json.error ?? "Categorize failed");
      categorized = (json.results ?? []).map((r: { date: string; payee: string; amount: number; suggestedCategory: string }) => ({
        date: r.date, payee: r.payee, amount: r.amount, category: r.suggestedCategory,
      }));
    } catch (e) {
      updateItem(id, { status: "error", error: `Categorize failed: ${e instanceof Error ? e.message : String(e)}` });
      return null;
    }

    // Pause for review — caller will trigger save after user confirms
    updateItem(id, { status: "review", categorizedTxns: categorized, meta: aiMeta });
    return { categorized, meta: aiMeta };
  }, [supabase, categories, institution, debtName, plaidAccountId, updateItem]);

  const saveItem = useCallback(async (id: string, categorized: Txn[], aiMeta: StatementMeta | null): Promise<StatementMeta | null> => {
    updateItem(id, { status: "applying" });
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in");

      // Resolve the UUID for plaid_account_id (debt_accounts may store either the
      // UUID or the Plaid text ID — transactions always need the UUID)
      let resolvedAccountName: string = debtName;
      let resolvedAccountId: string | null = null;
      const isUUID = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

      if (plaidAccountId) {
        const q = isUUID(plaidAccountId)
          ? supabase.from("plaid_accounts").select("id, name, custom_name").eq("id", plaidAccountId)
          : supabase.from("plaid_accounts").select("id, name, custom_name").eq("plaid_account_id", plaidAccountId);
        const { data: acct } = await q.single();
        if (acct) {
          resolvedAccountId = String(acct.id);
          resolvedAccountName = (acct.custom_name as string | null) ?? (acct.name as string) ?? debtName;
        }
      }
      // No bank link on this debt: the rows are saved under the debt's own
      // name with no account attached. Guessing one by the first word of the
      // name ("Amex", "Chase") filed a card's charges under another card or a
      // checking account, and could exclude a real row there.

      // Group principal+interest pairs from the same date into split transactions
      type Entry = { principal?: Txn; interest?: Txn; others: Txn[] };
      const byDate = new Map<string, Entry>();
      for (const r of categorized) {
        if (!byDate.has(r.date)) byDate.set(r.date, { others: [] });
        const entry = byDate.get(r.date)!;
        const goodCategory = r.category && r.category !== "Other" && r.category !== "—";
        if (goodCategory && /principal/i.test(r.payee) && !entry.principal) entry.principal = r;
        else if (goodCategory && /interest/i.test(r.payee) && !entry.interest) entry.interest = r;
        else entry.others.push(r);
      }

      const pairs: { date: string; principal: Txn; interest: Txn }[] = [];
      const individuals: Txn[] = [];
      for (const [date, entry] of byDate) {
        if (entry.principal && entry.interest) {
          pairs.push({ date, principal: entry.principal, interest: entry.interest });
        } else {
          if (entry.principal) individuals.push(entry.principal);
          if (entry.interest) individuals.push(entry.interest);
        }
        individuals.push(...entry.others);
      }

      let added = 0;

      // Save principal+interest pairs as split transactions
      for (const { date, principal: p, interest: i } of pairs) {
        const totalAmt = p.amount + i.amount;
        // The account is part of the key: two loans paid the same total on the
        // same day are two payments. Older imports used the key without it, so
        // that form still counts as "already imported" — but only on THIS loan.
        const amtKey = Math.abs(totalAmt).toFixed(2);
        const parentHash = `stmt-${resolvedAccountId ?? resolvedAccountName}-${date}-${amtKey}-loanpmt`;
        const legacyHash = `stmt-${date}-${amtKey}-loanpmt`;

        const { data: existingRows, error: existingErr } = await supabase.from("transactions")
          .select("id, source_hash, account, plaid_account_id")
          .eq("user_id", user.id)
          .in("source_hash", [parentHash, legacyHash]);
        if (existingErr) throw new Error(existingErr.message);
        const already = (existingRows ?? []).some((row) =>
          row.source_hash === parentHash ||
          (resolvedAccountId ? row.plaid_account_id === resolvedAccountId : row.account === resolvedAccountName),
        );
        if (already) { added++; continue; }

        // If a Plaid transaction for this same date + principal amount already exists on
        // this account, exclude it so the statement split (principal + interest breakdown)
        // is the authoritative record and we don't double-count the payment.
        // Pattern: Plaid records the inflow as the principal amount only (positive),
        // while the statement captures principal + interest separately.
        if (resolvedAccountId) {
          const principalAmt = Math.abs(p.amount); // Plaid inflow = principal amount
          const { data: plaidMatch } = await supabase.from("transactions")
            .select("id, exclusion")
            .eq("user_id", user.id)
            .eq("plaid_account_id", resolvedAccountId)
            .eq("date", date)
            .eq("amount", principalAmt)
            .eq("is_split_parent", false)
            .eq("is_split", false)
            .maybeSingle();
          if (plaidMatch && !plaidMatch.exclusion) {
            // Checked: if the bank's copy stays counted, the split added
            // below would count the same payment twice.
            const { error: exErr } = await supabase.from("transactions")
              .update({ exclusion: true })
              .eq("id", plaidMatch.id);
            if (exErr) throw new Error(`Couldn't set aside the bank's copy of the ${date} payment: ${exErr.message}`);
          }
        }

        const parentCategory = (p.category ?? "").replace(/:Principal$/i, "").replace(/:Interest$/i, "");
        const { data: parentRow, error: parentErr } = await supabase.from("transactions").insert({
          user_id: user.id, date, payee: "Loan Payment", amount: totalAmt,
          category: parentCategory || null, account: resolvedAccountName,
          plaid_account_id: resolvedAccountId, status: "Cleared",
          is_split_parent: true, source_hash: parentHash,
        }).select("id").single();
        if (parentErr) throw new Error(parentErr.message);

        if (parentRow) {
          const parentId = parentRow.id;
          const { error: childErr } = await supabase.from("transactions").insert([
            {
              user_id: user.id, date, payee: p.payee, amount: p.amount,
              category: p.category, account: resolvedAccountName,
              plaid_account_id: resolvedAccountId, status: "Cleared",
              is_split: true, created_via: "split",
              source_hash: `split:${parentId}:${crypto.randomUUID()}`,
            },
            {
              user_id: user.id, date, payee: i.payee, amount: i.amount,
              category: i.category, account: resolvedAccountName,
              plaid_account_id: resolvedAccountId, status: "Cleared",
              is_split: true, created_via: "split",
              source_hash: `split:${parentId}:${crypto.randomUUID()}`,
            },
          ]);
          if (childErr) {
            // A split parent is hidden from totals, so one left without its
            // pieces would make the payment vanish. Take it back out.
            await supabase.from("transactions").delete().eq("id", parentId).eq("user_id", user.id);
            throw new Error(childErr.message);
          }
          added++;
        }
      }

      // Save remaining individual transactions. Suffix repeated hashes so two
      // real same-day same-amount lines don't collapse into one row (the
      // statement hash ignores the payee).
      //
      // A line left as "Other" (or blank) is still a real charge: it's saved
      // with no category for later, never dropped.
      //
      // A line the bank already sent is matched ONLY on this debt's own
      // account (same amount, within a day), never a split piece or an
      // excluded row, and a category already on that row is never replaced.
      // The old match looked across every account, so a -$39 fee here could
      // overwrite the category of a -$39 grocery charge on another card.
      const occSeen = new Map<string, number>();
      const claimed = new Set<string>();
      for (const r of individuals) {
        const category = r.category && r.category !== "Other" && r.category !== "—" ? r.category : null;
        if (resolvedAccountId) {
          const dateD = new Date(r.date + "T12:00:00");
          const dateMin = new Date(dateD); dateMin.setDate(dateMin.getDate() - 1);
          const dateMax = new Date(dateD); dateMax.setDate(dateMax.getDate() + 1);
          const { data: matches, error: matchErr } = await supabase.from("transactions").select("id, category")
            .eq("user_id", user.id)
            .eq("plaid_account_id", resolvedAccountId)
            .gte("date", dateMin.toISOString().slice(0, 10))
            .lte("date", dateMax.toISOString().slice(0, 10))
            .filter("amount", "eq", r.amount)
            .not("is_split", "is", true)
            .not("is_split_parent", "is", true)
            .not("exclusion", "is", true)
            .order("date", { ascending: true })
            .limit(10);
          if (matchErr) throw new Error(matchErr.message);
          const match = (matches ?? []).find((m) => !claimed.has(String(m.id)));
          if (match) {
            claimed.add(String(match.id));
            if (category && !match.category) {
              const { error: catErr } = await supabase.from("transactions")
                .update({ category })
                .eq("id", match.id)
                .eq("user_id", user.id);
              if (catErr) throw new Error(catErr.message);
            }
            added++;
            continue;
          }
        }
        const baseHash = statementSourceHash(resolvedAccountName, r.date, r.amount);
        const occ = occSeen.get(baseHash) ?? 0;
        occSeen.set(baseHash, occ + 1);
        const { error: upErr } = await supabase.from("transactions").upsert(
          { user_id: user.id, date: r.date, payee: r.payee, amount: r.amount, category, account: resolvedAccountName, plaid_account_id: resolvedAccountId, status: "Cleared", source_hash: occ === 0 ? baseHash : `${baseHash}:${occ}` },
          { onConflict: "user_id,source_hash", ignoreDuplicates: true }
        );
        if (upErr) throw new Error(upErr.message);
        added++;
      }

      updateItem(id, { status: "done", addedCount: added, meta: aiMeta });
      return aiMeta;
    } catch (e) {
      updateItem(id, { status: "error", error: `Save failed: ${e instanceof Error ? e.message : String(e)}` });
      return null;
    }
  }, [supabase, debtName, plaidAccountId, updateItem]);

  const startBatch = useCallback(async () => {
    setRunning(true);
    setBatchDone(false);
    setPendingMeta(null);
    setReviewEdits({});

    const pending = queue.filter(i => i.status === "queued" || i.status === "error");
    for (const item of pending) {
      await processFile(item);
    }

    setRunning(false);
    setBatchDone(true);
  }, [queue, processFile]);

  const applyReview = useCallback(async () => {
    setApplyingReview(true);
    const toSave = queue.filter(i => i.status === "review" && i.categorizedTxns);
    let lastMeta: StatementMeta | null = null;
    for (const item of toSave) {
      const finalTxns = (item.categorizedTxns ?? []).map((t, idx) => ({
        ...t,
        category: reviewEdits[`${item.id}:${idx}`] ?? t.category,
      }));
      const meta = await saveItem(item.id, finalTxns, item.meta);
      if (meta && (meta.apr !== null || meta.newBalance !== null || meta.minPayment !== null)) {
        lastMeta = meta;
      }
    }
    setApplyingReview(false);
    if (lastMeta) setPendingMeta(lastMeta);
    await loadHistory();
  }, [queue, reviewEdits, saveItem, loadHistory]);

  const applyMeta = useCallback(async () => {
    if (!pendingMeta) return;
    setUpdating(true);
    const patch: { interest_rate?: number; balance?: number; min_monthly_payment?: number } = {};
    if (pendingMeta.apr !== null) patch.interest_rate = pendingMeta.apr;
    if (pendingMeta.newBalance !== null) patch.balance = pendingMeta.newBalance;
    if (pendingMeta.minPayment !== null) patch.min_monthly_payment = pendingMeta.minPayment;
    const res = await fetch(`/api/debt/${debtId}/apply-statement`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...patch, log_history: pendingMeta.newBalance !== null }),
    });
    setUpdating(false);
    if (res.ok) { setUpdateDone(true); setPendingMeta(null); router.refresh(); }
  }, [pendingMeta, debtId, router]);

  const totalAdded = queue.reduce((s, i) => s + i.addedCount, 0);
  const doneCount = queue.filter(i => i.status === "done").length;
  const errorCount = queue.filter(i => i.status === "error").length;
  const hasQueued = queue.some(i => i.status === "queued" || i.status === "error");
  const isRunning = running;

  return (
    <div className="space-y-4">
      {/* Drop zone */}
      <div
        onDrop={e => { e.preventDefault(); setDragging(false); addFiles([...e.dataTransfer.files]); }}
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
        <p className="text-sm font-medium text-foreground">Drop {debtName} statements here</p>
        <p className="text-xs text-faint mt-0.5">Multiple PDFs OK · processed one at a time in your browser</p>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf"
        multiple
        className="hidden"
        onChange={e => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }}
      />

      {/* Queue list */}
      {queue.length > 0 && (
        <div className="space-y-1.5">
          {queue.map(item => <FileRow key={item.id} item={item} />)}
        </div>
      )}

      {/* Start button */}
      {hasQueued && !isRunning && (
        <button
          onClick={startBatch}
          className="w-full py-2 text-sm font-semibold bg-green-600 hover:bg-green-700 text-white rounded-xl transition-colors"
        >
          Process {queue.filter(i => i.status === "queued" || i.status === "error").length} statement{queue.filter(i => i.status === "queued" || i.status === "error").length !== 1 ? "s" : ""}
        </button>
      )}

      {/* Review panel — shown after categorizing, before saving */}
      {(() => {
        const reviewItems = queue.filter(i => i.status === "review" && (i.categorizedTxns?.length ?? 0) > 0);
        if (reviewItems.length === 0 || isRunning) return null;
        const allTxns = reviewItems.flatMap(item =>
          (item.categorizedTxns ?? []).map((t, idx) => ({ ...t, itemId: item.id, idx }))
        );
        return (
          <div className="rounded-xl border border-warn/30 bg-warn/10 space-y-3 overflow-hidden">
            <div className="px-4 pt-4">
              <p className="text-sm font-semibold text-warn">Review before saving</p>
              <p className="text-xs text-warn mt-0.5">AI suggested categories below. Change any before applying.</p>
            </div>
            <div className="border border-warn/30 rounded-lg mx-4 overflow-hidden bg-card">
              <div className="max-h-80 overflow-y-auto divide-y divide-border">
                {allTxns.map(({ itemId, idx, date, payee, amount, category }) => {
                  const key = `${itemId}:${idx}`;
                  const currentCat = reviewEdits[key] ?? category ?? "";
                  return (
                    <div key={key} className="grid grid-cols-[60px_1fr_90px] items-center gap-2 px-3 py-2">
                      <span className="text-[11px] text-faint">
                        {new Date(date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-foreground truncate">{payee || "—"}</p>
                        <select
                          value={currentCat}
                          onChange={e => setReviewEdits(prev => ({ ...prev, [key]: e.target.value }))}
                          className="mt-0.5 w-full text-[11px] text-muted bg-transparent border-0 p-0 focus:ring-0 cursor-pointer"
                        >
                          {currentCat && <option value={currentCat}>{currentCat}</option>}
                          {categories.filter(c => c !== currentCat).map(c => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <span className={`text-xs font-semibold text-right ${amount >= 0 ? "text-pos" : "text-foreground"}`}>
                        {amount >= 0 ? "+" : "−"}${Math.abs(amount).toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="px-4 pb-4">
              <button
                onClick={applyReview}
                disabled={applyingReview}
                className="w-full py-2.5 rounded-xl bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {applyingReview ? "Saving…" : `Save ${allTxns.length} transaction${allTxns.length !== 1 ? "s" : ""} to MoneyApp`}
              </button>
            </div>
          </div>
        );
      })()}

      {/* Batch done banner */}
      {batchDone && !isRunning && queue.some(i => i.status === "done") && (
        <div className="rounded-xl border border-pos/30 bg-pos/10 px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
            <span className="text-sm font-semibold text-pos">
              Done — {totalAdded} transaction{totalAdded !== 1 ? "s" : ""} added
              {errorCount > 0 && `, ${errorCount} failed`}
              {doneCount > 0 && ` across ${doneCount} statement${doneCount !== 1 ? "s" : ""}`}
            </span>
          </div>
          <button onClick={() => { setQueue([]); setBatchDone(false); }} className="text-xs text-pos underline shrink-0">
            Clear
          </button>
        </div>
      )}

      {/* Update applied */}
      {updateDone && (
        <div className="rounded-xl border border-pos/30 bg-pos/10 px-4 py-3 flex items-center gap-2">
          <svg className="w-4 h-4 text-pos shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
          <p className="text-sm font-semibold text-pos">{debtName} record updated</p>
        </div>
      )}

      {/* Meta update card */}
      {pendingMeta && (
        <div className="rounded-xl border border-warn/30 bg-warn/10 px-4 py-4 space-y-3">
          <p className="text-sm font-semibold text-warn">Statement data detected</p>
          <div className="space-y-1.5">
            {pendingMeta.apr !== null && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-warn">APR</span>
                <div className="flex items-center gap-2">
                  <span className="text-muted line-through">{currentApr}%</span>
                  <span className="font-semibold text-warn">{pendingMeta.apr}%</span>
                </div>
              </div>
            )}
            {pendingMeta.newBalance !== null && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-warn">Balance</span>
                <div className="flex items-center gap-2">
                  <span className="text-muted line-through">${fmt(currentBalance)}</span>
                  <span className="font-semibold text-warn">${fmt(pendingMeta.newBalance)}</span>
                </div>
              </div>
            )}
            {pendingMeta.minPayment !== null && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-warn">Min payment</span>
                <div className="flex items-center gap-2">
                  <span className="text-muted line-through">${fmt(currentMinPayment)}</span>
                  <span className="font-semibold text-warn">${fmt(pendingMeta.minPayment)}</span>
                </div>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={applyMeta}
              disabled={updating}
              className="px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition-colors disabled:opacity-50"
            >
              {updating ? "Updating…" : `Update ${debtName} record →`}
            </button>
            <button onClick={() => setPendingMeta(null)} className="text-xs text-warn underline">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* History */}
      {sessions.length > 0 && (
        <div className="rounded-xl border border-border overflow-hidden">
          <button
            onClick={() => setHistoryOpen(o => !o)}
            className="w-full flex items-center justify-between px-4 py-3 bg-card hover:bg-surface transition-colors text-left"
          >
            <div>
              <p className="text-sm font-semibold text-foreground">Upload history</p>
              <p className="text-xs text-faint mt-0.5">
                {sessions.length} upload{sessions.length !== 1 ? "s" : ""} · {sessions.reduce((s, x) => s + x.transactions.length, 0)} transactions
              </p>
            </div>
            <svg className={`w-4 h-4 text-faint transition-transform ${historyOpen ? "rotate-180" : ""}`}
              fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {historyOpen && (
            <div className="border-t border-border divide-y divide-border px-3 py-2 space-y-1.5 bg-surface/60">
              {sessions.map(s => <SessionRow key={s.sessionId} session={s} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}