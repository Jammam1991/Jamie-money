"use client";

import { useState, useRef, useTransition, useMemo, useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { todayLocalISO } from "@/lib/date-utils";
import { createPersonalTransaction, getPersonalAccountsForScan } from "@/app/personal/transactions/actions";
import type { ScannedReceipt } from "@/app/api/scan-receipt/route";
// Personal-only copy: receipts always save as a personal transaction. The
// business path below is never reached (the Personal / Business switch is
// gone); these stand-ins keep it compiling.
type ScanAccountOpt = { id: string; path: string; type: string | null; classification: string };
async function getBusinessAccountsForScan(): Promise<ScanAccountOpt[]> {
  return [];
}
async function createQuickTransaction(fd: FormData): Promise<{ ok: boolean; message?: string }> {
  void fd;
  return { ok: false, message: "This app has no business side." };
}
import type { PersonalAccountOpt } from "@/app/personal/transactions/actions";

type Step = "upload" | "scanning" | "review";
type Mode = "personal" | "business";
type BizKind = "expense" | "income" | "transfer";

interface Processed {
  blob: Blob;
  previewUrl: string;
  base64: string;
}

// ─── Image processing ────────────────────────────────────────────────────────

async function processReceiptImage(file: File): Promise<Processed> {
  // ── Load ────────────────────────────────────────────────────────────────────
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    const url = URL.createObjectURL(file);
    bitmap = await new Promise<ImageBitmap>((resolve, reject) => {
      const img = new Image();
      img.onload = () => createImageBitmap(img).then(resolve).catch(reject);
      img.onerror = reject;
      img.src = url;
    });
  }

  // ── Scale (max 1200px on longer side) ───────────────────────────────────────
  const MAX = 1200;
  const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const imageData = ctx.getImageData(0, 0, w, h);
  const px = imageData.data;

  // ── Estimate background color from the entire perimeter ─────────────────────
  // Sampling the full border (not just corners) gives a much better average,
  // especially when the receipt is near a corner of the frame.
  let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
  const addSample = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    bgR += px[i]; bgG += px[i + 1]; bgB += px[i + 2]; bgN++;
  };
  const STEP = 4;
  for (let x = 0; x < w; x += STEP) { addSample(x, 0); addSample(x, h - 1); }
  for (let y = 1; y < h - 1; y += STEP) { addSample(0, y); addSample(w - 1, y); }
  if (bgN > 0) { bgR /= bgN; bgG /= bgN; bgB /= bgN; }

  // ── Flood-fill from the entire border to find connected background ───────────
  // This is the key difference from simple thresholding: a pixel is "background"
  // only if it is connected to the border AND similar in color to the border.
  // Bright receipt pixels sitting in the middle are never touched.
  const THRESH = 80;
  const visited = new Uint8Array(w * h);
  const bgMask = new Uint8Array(w * h);
  const queue: number[] = [];

  const seed = (x: number, y: number) => {
    const idx = y * w + x;
    if (visited[idx]) return;
    const i = idx * 4;
    const d = Math.sqrt((px[i] - bgR) ** 2 + (px[i + 1] - bgG) ** 2 + (px[i + 2] - bgB) ** 2);
    if (d < THRESH) { visited[idx] = 1; bgMask[idx] = 1; queue.push(idx); }
  };

  for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { seed(0, y); seed(w - 1, y); }

  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx / w) | 0;
    if (y > 0)     { const ni = idx - w; if (!visited[ni]) { const pi = ni * 4; if (Math.sqrt((px[pi] - bgR) ** 2 + (px[pi+1] - bgG) ** 2 + (px[pi+2] - bgB) ** 2) < THRESH) { visited[ni] = 1; bgMask[ni] = 1; queue.push(ni); } } }
    if (y < h - 1) { const ni = idx + w; if (!visited[ni]) { const pi = ni * 4; if (Math.sqrt((px[pi] - bgR) ** 2 + (px[pi+1] - bgG) ** 2 + (px[pi+2] - bgB) ** 2) < THRESH) { visited[ni] = 1; bgMask[ni] = 1; queue.push(ni); } } }
    if (x > 0)     { const ni = idx - 1; if (!visited[ni]) { const pi = ni * 4; if (Math.sqrt((px[pi] - bgR) ** 2 + (px[pi+1] - bgG) ** 2 + (px[pi+2] - bgB) ** 2) < THRESH) { visited[ni] = 1; bgMask[ni] = 1; queue.push(ni); } } }
    if (x < w - 1) { const ni = idx + 1; if (!visited[ni]) { const pi = ni * 4; if (Math.sqrt((px[pi] - bgR) ** 2 + (px[pi+1] - bgG) ** 2 + (px[pi+2] - bgB) ** 2) < THRESH) { visited[ni] = 1; bgMask[ni] = 1; queue.push(ni); } } }
  }

  // ── Replace background pixels with white; find content bounding box ──────────
  let minX = w, maxX = 0, minY = h, maxY = 0, hasContent = false;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const i = idx * 4;
      if (bgMask[idx]) {
        px[i] = px[i + 1] = px[i + 2] = 255; // paint background white
      } else {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        hasContent = true;
      }
    }
  }
  ctx.putImageData(imageData, 0, 0);

  // ── Crop to the receipt bounding box ────────────────────────────────────────
  const PAD = 20;
  let cx = 0, cy = 0, cw = w, ch = h;
  if (hasContent && maxX > minX && maxY > minY) {
    cx = Math.max(0, minX - PAD);
    cy = Math.max(0, minY - PAD);
    cw = Math.min(w, maxX + PAD + 1) - cx;
    ch = Math.min(h, maxY + PAD + 1) - cy;
  }

  const out = document.createElement("canvas");
  out.width = Math.max(1, cw);
  out.height = Math.max(1, ch);
  const outCtx = out.getContext("2d")!;
  outCtx.drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);

  // ── Contrast stretch [15, 240] → [0, 255] ───────────────────────────────────
  const od = outCtx.getImageData(0, 0, cw, ch);
  const d = od.data;
  const lo = 15, hi = 240, rng = hi - lo;
  for (let i = 0; i < d.length; i += 4) {
    d[i]     = Math.round(255 * (Math.min(hi, Math.max(lo, d[i]))     - lo) / rng);
    d[i + 1] = Math.round(255 * (Math.min(hi, Math.max(lo, d[i + 1])) - lo) / rng);
    d[i + 2] = Math.round(255 * (Math.min(hi, Math.max(lo, d[i + 2])) - lo) / rng);
  }
  outCtx.putImageData(od, 0, 0);

  // ── Export ───────────────────────────────────────────────────────────────────
  const blob = await new Promise<Blob>((resolve) =>
    out.toBlob((b) => resolve(b!), "image/jpeg", 0.88)
  );
  const previewUrl = URL.createObjectURL(blob);
  const base64 = await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve((e.target!.result as string).split(",")[1]);
    reader.readAsDataURL(blob);
  });

  return { blob, previewUrl, base64 };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function todayISO() {
  return todayLocalISO(); // Pacific calendar day, like the rest of the app
}

async function uploadReceiptImage(blob: Blob): Promise<string | null> {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const path = `${user.id}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from("receipts").upload(path, blob, {
    contentType: "image/jpeg",
    upsert: false,
  });
  if (error) {
    console.warn("Receipt upload failed:", error.message);
    return null;
  }
  return path;
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const LABEL = "text-xs font-medium text-foreground mb-1 block";
const INPUT = "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const SELECT = "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";

// ─── Component ───────────────────────────────────────────────────────────────

export function ReceiptScanModal() {
  const [open, setOpen]               = useState(false);
  const [step, setStep]               = useState<Step>("upload");
  const [mode, setMode]               = useState<Mode>("personal");
  const [error, setError]             = useState<string | null>(null);
  const [extracted, setExtracted]     = useState<ScannedReceipt | null>(null);
  const [processed, setProcessed]     = useState<Processed | null>(null);
  const [personalAccounts, setPersonalAccounts] = useState<PersonalAccountOpt[]>([]);
  const [personalAcctsLoading, setPersonalAcctsLoading] = useState(false);
  const [bizAccounts, setBizAccounts] = useState<ScanAccountOpt[]>([]);
  const [isPending, startTransition]  = useTransition();

  // Review form fields
  const [date, setDate]               = useState(todayISO());
  const [amount, setAmount]           = useState("");
  const [merchant, setMerchant]       = useState("");
  const [category, setCategory]       = useState("");
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [bizKind, setBizKind]         = useState<BizKind>("expense");
  const [primaryAcctId, setPrimaryAcctId] = useState("");
  const [cashAcctId, setCashAcctId]   = useState("");
  const [memo, setMemo]               = useState("");

  const fileRef = useRef<HTMLInputElement>(null);
  const router  = useRouter();

  // Revoke object URL when modal closes to avoid memory leaks
  useEffect(() => {
    if (!open && processed) {
      URL.revokeObjectURL(processed.previewUrl);
      setProcessed(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const cashAccounts = useMemo(
    () => bizAccounts.filter((a) => a.type === "bank" || a.type === "credit_card" || a.classification === "asset"),
    [bizAccounts]
  );
  const primaryAccounts = useMemo(() => {
    if (bizKind === "income")   return bizAccounts.filter((a) => a.classification === "income" || a.classification === "liability");
    if (bizKind === "expense")  return bizAccounts.filter((a) => ["expense", "other_expense", "cogs"].includes(a.classification));
    return cashAccounts;
  }, [bizKind, bizAccounts, cashAccounts]);

  // Load personal accounts once when the modal first opens
  useEffect(() => {
    if (open && personalAccounts.length === 0 && !personalAcctsLoading) {
      setPersonalAcctsLoading(true);
      getPersonalAccountsForScan()
        .then(setPersonalAccounts)
        .catch(() => {})
        .finally(() => setPersonalAcctsLoading(false));
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (mode === "business" && bizAccounts.length === 0) {
      getBusinessAccountsForScan().then(setBizAccounts).catch(() => {});
    }
  }, [mode, bizAccounts.length]);

  function handleOpen() {
    setStep("upload");
    setError(null);
    setExtracted(null);
    setDate(todayISO());
    setAmount("");
    setMerchant("");
    setCategory("");
    setSelectedAccountId("");
    setBizKind("expense");
    setPrimaryAcctId("");
    setCashAcctId("");
    setMemo("");
    setOpen(true);
  }

  async function processFile(file: File) {
    setStep("scanning");
    setError(null);
    try {
      // 1. Process image: detect background, crop to receipt, enhance contrast
      const result = await processReceiptImage(file);
      setProcessed(result);

      // 2. Send to Claude for data extraction
      const res = await fetch("/api/scan-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: result.base64, mediaType: "image/jpeg" }),
      });
      let json: Record<string, unknown>;
      try {
        json = await res.json();
      } catch {
        const raw = await res.text().catch(() => "(no response)");
        setError(`Server error (${res.status}): ${raw.slice(0, 200)}`);
        setStep("upload");
        return;
      }
      if (!res.ok) {
        setError((json.error as string) ?? "Something went wrong");
        setStep("upload");
        return;
      }
      const receipt = json as unknown as ScannedReceipt;
      setExtracted(receipt);
      setDate(receipt.date ?? todayISO());
      setAmount(receipt.total != null ? String(receipt.total) : "");
      setMerchant(receipt.merchant ?? "");
      setCategory(receipt.category ?? "");
      setMemo(receipt.memo ?? "");
      setStep("review");
    } catch (err) {
      setError(`Error: ${err instanceof Error ? err.message : String(err)}`);
      setStep("upload");
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) await processFile(file);
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file?.type.startsWith("image/")) await processFile(file);
  }

  function handleSave() {
    startTransition(async () => {
      setError(null);
      const amtNum = parseFloat(amount);
      if (isNaN(amtNum) || amtNum <= 0) { setError("A valid amount is required."); return; }

      // Check the form before uploading: each failed Save used to upload the
      // picture first and leave a stray copy behind.
      if (mode === "personal" && !selectedAccountId) { setError("Please select an account."); return; }
      if (mode !== "personal" && (!primaryAcctId || !cashAcctId)) { setError("Both accounts are required."); return; }

      // Upload the processed receipt image to Supabase Storage
      const receiptUrl = processed ? await uploadReceiptImage(processed.blob) : null;

      if (mode === "personal") {
        if (!selectedAccountId) { setError("Please select an account."); return; }
        const selectedAcct = personalAccounts.find((a) => a.id === selectedAccountId);
        const result = await createPersonalTransaction({
          date,
          account: selectedAcct?.name ?? selectedAccountId,
          plaid_account_id: selectedAccountId,
          payee: merchant.trim() || "Unknown",
          category: category.trim() || null,
          amount: -Math.abs(amtNum),
          receipt_url: receiptUrl,
        });
        if (result.error) { setError(result.error); return; }
      } else {
        if (!primaryAcctId || !cashAcctId) { setError("Both accounts are required."); return; }
        const fd = new FormData();
        fd.set("kind", bizKind);
        fd.set("date", date);
        fd.set("amount", String(Math.abs(amtNum)));
        fd.set("name", merchant.trim());
        fd.set("memo", memo.trim());
        fd.set("primary_account_id", primaryAcctId);
        fd.set("cash_account_id", cashAcctId);
        if (receiptUrl) fd.set("receipt_url", receiptUrl);
        const result = await createQuickTransaction(fd);
        if (!result.ok) { setError(result.message ?? "Save failed."); return; }
      }

      setOpen(false);
      router.refresh();
    });
  }

  const primaryLabel = bizKind === "income" ? "Income category" : bizKind === "expense" ? "Expense category" : "Transfer to";
  const cashLabel    = bizKind === "income" ? "Deposit to"      : bizKind === "expense" ? "Paid from"       : "Transfer from";

  return (
    <>
      {/* Sidebar trigger */}
      <button
        onClick={handleOpen}
        className="flex items-center gap-3 w-full px-3 py-2.5 rounded-lg text-sm font-medium transition-all hover:bg-surface"
        style={{ color: "var(--sidebar-muted)" }}
      >
        <span style={{ opacity: 0.7 }}>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </span>
        Scan Receipt
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget && step !== "scanning") setOpen(false); }}
        >
          <div className="bg-card rounded-xl w-full max-w-lg shadow-xl max-h-[90vh] flex flex-col">

            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Scan Receipt</h2>
                <p className="text-[11px] text-faint mt-0.5">
                  {step === "upload"   && "Upload or drop a photo of your receipt"}
                  {step === "scanning" && "Cropping and reading your receipt…"}
                  {step === "review"   && "Review and save as a transaction"}
                </p>
              </div>
              {step !== "scanning" && (
                <button onClick={() => setOpen(false)} className="text-faint hover:text-foreground text-lg leading-none">✕</button>
              )}
            </div>

            {/* ── Upload ── */}
            {step === "upload" && (
              <div className="p-6 flex flex-col items-center gap-4">
                <div
                  className="w-full border-2 border-dashed border-border rounded-xl p-10 flex flex-col items-center gap-3 cursor-pointer hover:border-accent/30 hover:bg-accent/10 transition-colors"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDrop}
                  onClick={() => fileRef.current?.click()}
                >
                  <div className="text-3xl">📷</div>
                  <p className="text-sm font-medium text-foreground">Drop an image here or click to browse</p>
                  <p className="text-xs text-faint">JPG, PNG, HEIC, WebP — phone photos work great</p>
                  <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
                </div>
                <p className="text-[11px] text-faint text-center">
                  The background is automatically removed and the image is saved with your transaction.
                </p>
                {error && (
                  <p className="text-sm text-neg bg-neg/10 border border-neg/30 rounded-lg px-4 py-3 w-full">{error}</p>
                )}
              </div>
            )}

            {/* ── Scanning ── */}
            {step === "scanning" && (
              <div className="p-10 flex flex-col items-center gap-4">
                <div className="w-10 h-10 border-4 border-accent/30 border-t-indigo-600 rounded-full animate-spin" />
                <p className="text-sm text-muted">Processing and reading your receipt…</p>
                <p className="text-xs text-faint">Removing background, then asking Claude to extract the details</p>
              </div>
            )}

            {/* ── Review ── */}
            {step === "review" && extracted && (
              <>
                <div className="overflow-y-auto flex-1 p-5 space-y-4">

                  {/* Receipt preview */}
                  {processed && (
                    <div className="rounded-xl overflow-hidden border border-border bg-surface relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={processed.previewUrl}
                        alt="Processed receipt"
                        className="w-full max-h-48 object-contain"
                      />
                      <button
                        type="button"
                        onClick={() => setStep("upload")}
                        className="absolute top-2 right-2 px-2 py-1 text-[11px] font-medium bg-black/40 text-white rounded-md hover:bg-black/60 transition-colors"
                      >
                        Rescan
                      </button>
                    </div>
                  )}

                  {/* Common fields */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={LABEL}>Date *</label>
                      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} />
                    </div>
                    <div>
                      <label className={LABEL}>Amount ($) *</label>
                      <input type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={INPUT} placeholder="0.00" />
                    </div>
                  </div>
                  <div>
                    <label className={LABEL}>Merchant / Payee</label>
                    <input type="text" value={merchant} onChange={(e) => setMerchant(e.target.value)} className={INPUT} placeholder="Store or vendor name" />
                  </div>

                  {/* Personal fields */}
                  {mode === "personal" && (
                    <>
                      <div>
                        <label className={LABEL}>Account *</label>
                        {personalAcctsLoading ? (
                          <div className="flex items-center gap-2 px-3 py-2 border border-border rounded-lg text-xs text-faint">
                            <div className="w-3 h-3 border-2 border-border border-t-border rounded-full animate-spin" />
                            Loading accounts…
                          </div>
                        ) : personalAccounts.length === 0 ? (
                          <div className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2.5 text-xs text-warn">
                            No accounts yet.{" "}
                            <a href="/personal/accounts" className="font-semibold underline">
                              Add one in Personal → Accounts
                            </a>
                            {" "}— add a Cash account for cash spending.
                          </div>
                        ) : (
                          <select
                            value={selectedAccountId}
                            onChange={(e) => setSelectedAccountId(e.target.value)}
                            className={SELECT}
                          >
                            <option value="">— pick an account —</option>
                            {personalAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}{a.subtype ? ` (${a.subtype})` : ""}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                      <div>
                        <label className={LABEL}>Category</label>
                        <input type="text" value={category} onChange={(e) => setCategory(e.target.value)} className={INPUT} placeholder="e.g. Groceries, Dining & Drinks" />
                      </div>
                    </>
                  )}

                  {/* Business fields */}
                  {mode === "business" && (
                    <>
                      <div className="inline-flex rounded-lg border border-border overflow-hidden text-xs font-semibold w-full">
                        {(["expense", "income", "transfer"] as BizKind[]).map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setBizKind(k)}
                            className={`flex-1 py-1.5 transition-colors ${
                              bizKind === k
                                ? k === "income" ? "bg-emerald-600 text-white" : k === "expense" ? "bg-rose-600 text-white" : "bg-indigo-600 text-white"
                                : "bg-card text-muted hover:bg-surface"
                            }`}
                          >
                            {k.charAt(0).toUpperCase() + k.slice(1)}
                          </button>
                        ))}
                      </div>
                      {bizAccounts.length === 0 ? (
                        <p className="text-xs text-faint text-center py-2">Loading accounts…</p>
                      ) : (
                        <>
                          <div>
                            <label className={LABEL}>{primaryLabel} *</label>
                            <select value={primaryAcctId} onChange={(e) => setPrimaryAcctId(e.target.value)} className={SELECT}>
                              <option value="">— pick —</option>
                              {primaryAccounts.map((a) => <option key={a.id} value={a.id}>{a.path}</option>)}
                            </select>
                          </div>
                          <div>
                            <label className={LABEL}>{cashLabel} *</label>
                            <select value={cashAcctId} onChange={(e) => setCashAcctId(e.target.value)} className={SELECT}>
                              <option value="">— pick —</option>
                              {cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.path}</option>)}
                            </select>
                          </div>
                        </>
                      )}
                      <div>
                        <label className={LABEL}>Memo</label>
                        <input type="text" value={memo} onChange={(e) => setMemo(e.target.value)} className={INPUT} placeholder="Optional note" />
                      </div>
                    </>
                  )}
                </div>

                {error && (
                  <p className="text-sm text-neg bg-neg/10 border border-neg/30 rounded-lg px-4 py-3 mx-5 shrink-0">{error}</p>
                )}
                <div className="flex gap-3 px-5 py-4 border-t border-border shrink-0">
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSave}
                    disabled={isPending}
                    className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                  >
                    {isPending ? "Saving…" : "Save Transaction"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}