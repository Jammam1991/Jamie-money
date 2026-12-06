"use client";

import { useState, useEffect, useRef } from "react";
import {
  getReceiptsForTransaction,
  attachReceiptToTransaction,
  detachReceiptFromTransaction,
  getReceiptSignedUrl,
  type ReceiptRecord,
} from "./actions";
import type { TxSuggestion } from "@/app/api/invoices/scan/route";

type ScanResult = {
  invoiceId: string;
  filePath: string;
  extracted: {
    vendor_name: string | null;
    amount: number | null;
    invoice_date: string | null;
    invoice_number: string | null;
    description: string | null;
  };
  suggestions: TxSuggestion[];
  autoMatched: TxSuggestion | null;
};

const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function ReceiptSection({
  txId,
  txSide = "personal",
}: {
  txId: string;
  txSide?: "personal" | "business";
}) {
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attaching, setAttaching] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getReceiptsForTransaction(txId).then(({ receipts }) => {
      setReceipts(receipts);
      setLoading(false);
    });
  }, [txId]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (fileRef.current) fileRef.current.value = "";
    setUploading(true);
    setError(null);
    setScanResult(null);

    const fd = new FormData();
    fd.append("file", file);

    try {
      const res = await fetch("/api/invoices/scan", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) { setError(data.error ?? "Upload failed"); return; }
      setScanResult(data as ScanResult);
    } catch {
      setError("Upload failed. Please try again.");
    } finally {
      setUploading(false);
    }
  }

  async function handleAttach(invoiceId?: string) {
    const id = invoiceId ?? scanResult?.invoiceId;
    if (!id) return;
    setAttaching(true);
    setError(null);
    const result = await attachReceiptToTransaction(id, txId, txSide);
    if (result.error) {
      setError(result.error);
    } else if (scanResult) {
      setReceipts((prev) => [...prev, {
        id: scanResult.invoiceId,
        vendor_name: scanResult.extracted.vendor_name,
        amount: scanResult.extracted.amount,
        invoice_date: scanResult.extracted.invoice_date,
        invoice_number: scanResult.extracted.invoice_number,
        file_name: null,
        file_path: scanResult.filePath,
        status: "matched",
        source: "upload" as const,
      }]);
      setScanResult(null);
    }
    setAttaching(false);
  }

  async function handleDetach(receipt: ReceiptRecord) {
    setError(null);
    const result = await detachReceiptFromTransaction(receipt.id, txId, txSide);
    if (result.error) { setError(result.error); return; }
    setReceipts((prev) => prev.filter((r) => r.id !== receipt.id));
  }

  async function openReceipt(receipt: ReceiptRecord) {
    if (!receipt.file_path) return;
    const { url } = await getReceiptSignedUrl(receipt.file_path);
    if (url) window.open(url, "_blank");
  }

  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-muted uppercase tracking-wide">
          Receipts{receipts.length > 0 ? ` (${receipts.length})` : ""}
        </p>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading || attaching}
          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent disabled:opacity-50"
        >
          {uploading ? (
            <>
              <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Scanning…
            </>
          ) : (
            <>
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
              </svg>
              Attach
            </>
          )}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,image/jpeg,image/png,image/webp,image/heic"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>

      {error && (
        <p className="text-xs text-neg bg-neg/10 px-2 py-1 rounded">{error}</p>
      )}

      {loading ? (
        <p className="text-xs text-faint">Loading…</p>
      ) : receipts.length === 0 && !scanResult ? (
        <p className="text-xs text-faint">No receipts attached. Tap Attach to upload a PDF or photo.</p>
      ) : null}

      {/* Attached receipts */}
      <div className="space-y-1.5">
        {receipts.map((r) => (
          <div key={r.id} className="flex items-center gap-2 bg-card rounded-lg border border-border px-3 py-2">
            <svg className="w-4 h-4 text-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-foreground truncate">
                {r.vendor_name ?? r.file_name ?? "Receipt"}
              </p>
              <p className="text-xs text-faint">
                {r.amount != null && fmt.format(r.amount)}
                {r.invoice_date ? ` · ${r.invoice_date}` : ""}
                {r.source === "email" && " · via email"}
              </p>
            </div>
            {r.file_path && (
              <button
                type="button"
                onClick={() => openReceipt(r)}
                className="text-xs text-accent hover:text-accent shrink-0 font-medium"
              >
                View
              </button>
            )}
            <button
              type="button"
              onClick={() => handleDetach(r)}
              aria-label="Detach receipt"
              className="text-faint hover:text-neg shrink-0 text-base leading-none"
            >
              ×
            </button>
          </div>
        ))}
      </div>

      {/* Scan result preview */}
      {scanResult && (
        <div className="bg-accent/10 rounded-lg border border-accent/30 px-3 py-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-accent">Receipt scanned — confirm</p>
            <button
              type="button"
              onClick={() => setScanResult(null)}
              className="text-faint hover:text-muted text-base leading-none"
            >
              ×
            </button>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-foreground">
            {scanResult.extracted.vendor_name && (
              <span className="truncate"><span className="text-faint">Vendor </span>{scanResult.extracted.vendor_name}</span>
            )}
            {scanResult.extracted.amount != null && (
              <span><span className="text-faint">Amount </span>{fmt.format(scanResult.extracted.amount)}</span>
            )}
            {scanResult.extracted.invoice_date && (
              <span><span className="text-faint">Date </span>{scanResult.extracted.invoice_date}</span>
            )}
            {scanResult.extracted.invoice_number && (
              <span className="truncate"><span className="text-faint">No. </span>{scanResult.extracted.invoice_number}</span>
            )}
          </div>

          {scanResult.extracted.description && (
            <p className="text-xs text-muted italic">{scanResult.extracted.description}</p>
          )}

          {/* Suggestions (if any besides the current transaction) */}
          {scanResult.suggestions.filter((s) => s.id !== txId).length > 0 && (
            <div className="pt-1">
              <p className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-1">
                Possible matches
              </p>
              <div className="space-y-1">
                {scanResult.suggestions.filter((s) => s.id !== txId).slice(0, 3).map((s) => (
                  <div key={s.id} className="flex items-center justify-between bg-card rounded px-2 py-1.5 text-xs">
                    <div className="min-w-0">
                      <span className="font-medium text-foreground truncate block">{s.name ?? "—"}</span>
                      <span className="text-faint">{s.date} · {fmt.format(s.amount)} · {s.side}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAttach(s.id)}
                      disabled={attaching}
                      className="ml-2 shrink-0 text-xs text-accent hover:text-accent disabled:opacity-50"
                    >
                      Attach
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => handleAttach()}
              disabled={attaching}
              className="flex-1 text-xs font-semibold px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              {attaching ? "Attaching…" : "Attach to this transaction"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}