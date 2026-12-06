"use client";

import { useState, useTransition } from "react";
import { uploadBankCsv, type AccountUploadResult } from "./actions";

const FORMAT_LABELS: Record<string, string> = {
  "simplifi-account": "Quicken Simplifi (per-account)",
  chase: "Chase",
  bofa: "Bank of America",
  "capital-one": "Capital One",
  "debit-credit-split": "Debit/Credit columns",
  generic: "Generic bank CSV",
};

export function AccountUpload({
  accountId,
  accountName,
}: {
  accountId: string;
  accountName: string;
}) {
  const [result, setResult] = useState<AccountUploadResult | null>(null);
  const [isPending, startTransition] = useTransition();
  const [fileName, setFileName] = useState("");

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      const r = await uploadBankCsv(formData, accountId);
      setResult(r);
    });
  }

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h3 className="text-sm font-semibold text-foreground mb-1">Import transactions</h3>
      <p className="text-xs text-muted mb-4">
        Upload a CSV exported from Quicken Simplifi (per-account) or directly from your
        bank&apos;s website. Duplicates are automatically skipped — safe to re-upload the
        same file as many times as you want.
      </p>

      <form action={handleSubmit} className="space-y-3">
        <input type="hidden" name="accountId" value={accountId} />
        <label className="block">
          <span className="sr-only">Choose CSV file for {accountName}</span>
          <input
            type="file"
            name="file"
            accept=".csv,text/csv"
            required
            onChange={(e) => {
              setFileName(e.target.files?.[0]?.name ?? "");
              setResult(null);
            }}
            className="block w-full text-sm text-foreground file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-pos/10 file:text-pos file:font-semibold hover:file:bg-pos/10 cursor-pointer"
          />
          {fileName && <p className="mt-1 text-xs text-faint">{fileName}</p>}
        </label>

        <button
          type="submit"
          disabled={isPending || !fileName}
          className="w-full py-2 rounded-lg bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors disabled:opacity-40"
        >
          {isPending ? "Importing…" : "Import"}
        </button>
      </form>

      {result && (
        <div
          className={`mt-4 p-3 rounded-lg border text-sm ${
            result.ok
              ? "bg-pos/10 border-pos/30 text-pos"
              : "bg-neg/10 border-neg/30 text-neg"
          }`}
        >
          {result.ok ? (
            <>
              <p className="font-semibold mb-1">Done!</p>
              <ul className="space-y-0.5 text-xs">
                <li>{result.inserted} new transactions added</li>
                <li>{result.skippedDupes} skipped (already imported)</li>
                {result.errorCount > 0 && <li>{result.errorCount} rows had errors</li>}
                <li className="text-pos">
                  Detected format: {FORMAT_LABELS[result.detectedFormat] ?? result.detectedFormat}
                </li>
              </ul>
            </>
          ) : (
            <>
              <p className="font-semibold mb-1">Import failed</p>
              <p className="text-xs">{result.message}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}