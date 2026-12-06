"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { uploadCsv, deleteAllTransactions, type UploadResult } from "@/app/personal/upload/actions";
import { uploadTooBig, UPLOAD_FAILED_MESSAGE } from "@/lib/upload-limit";

export default function CsvUploadSection() {
  const [result, setResult] = useState<UploadResult | null>(null);
  const [isPending, startTransition] = useTransition();
  const [fileName, setFileName] = useState<string>("");

  return (
    <div className="mt-5 rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-border">
        <p className="text-sm font-semibold text-foreground">Import Transactions</p>
        <p className="text-xs text-muted mt-0.5">
          Export from <span className="font-semibold">Quicken Simplifi</span> as CSV and upload here.
        </p>
      </div>
      <div className="px-5 py-4 space-y-4">
        <form
          action={(formData) => {
            const file = formData.get("file");
            const tooBig = uploadTooBig([file instanceof File ? file : null]);
            if (tooBig) {
              setResult({ ok: false, inserted: 0, updated: 0, skippedDupes: 0, excluded: 0, parentsExcluded: 0, errorCount: 0, message: tooBig });
              return;
            }
            startTransition(async () => {
              const r: UploadResult = await uploadCsv(formData).catch(() => (
                { ok: false, inserted: 0, updated: 0, skippedDupes: 0, excluded: 0, parentsExcluded: 0, errorCount: 0, message: UPLOAD_FAILED_MESSAGE }
              ));
              setResult(r);
            });
          }}
          className="space-y-3"
        >
          <label className="block">
            <span className="text-xs font-semibold text-muted uppercase tracking-wider">CSV file</span>
            <input
              type="file"
              name="file"
              accept=".csv,text/csv"
              required
              onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")}
              className="mt-1.5 block w-full text-sm text-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-accent/10 file:text-accent file:font-semibold hover:file:bg-accent/10 cursor-pointer"
            />
            {fileName && <p className="mt-1 text-xs text-muted">{fileName}</p>}
          </label>

          <button
            type="submit"
            disabled={isPending}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            {isPending ? "Uploading…" : "Upload CSV"}
          </button>
        </form>

        {result && (
          <div
            className={`p-4 rounded-lg border text-sm ${
              result.ok
                ? "bg-pos/10 border-pos/30 text-pos"
                : "bg-neg/10 border-neg/30 text-neg"
            }`}
          >
            {result.ok ? (
              <>
                <p className="font-semibold mb-1">Done!</p>
                <ul className="space-y-0.5">
                  <li>{result.inserted} new transactions added</li>
                  <li>{result.skippedDupes} skipped (already imported)</li>
                  <li>{result.excluded} marked as excluded</li>
                  {result.errorCount > 0 && <li>{result.errorCount} rows had errors</li>}
                </ul>
                <Link
                  href="/personal"
                  className="inline-block mt-2 font-medium text-accent hover:text-accent"
                >
                  View dashboard →
                </Link>
              </>
            ) : (
              <>
                <p className="font-semibold mb-1">Upload failed</p>
                <p>{result.message}</p>
              </>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-border">
          <p className="text-xs font-semibold text-neg mb-1">Danger zone</p>
          <p className="text-xs text-muted mb-2">Wipe all transactions and start fresh.</p>
          <form
            action={() => {
              if (confirm("Delete ALL transactions? This cannot be undone.")) {
                startTransition(async () => {
                  await deleteAllTransactions();
                  setResult(null);
                });
              }
            }}
          >
            <button
              type="submit"
              className="text-xs font-medium px-3 py-1.5 rounded-lg border border-neg/30 bg-card text-neg hover:bg-neg/10 transition-colors"
            >
              Delete all transactions
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}