"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { BackButton } from "@/components/BackButton";
import { uploadTooBig, UPLOAD_FAILED_MESSAGE } from "@/lib/upload-limit";
import {
  uploadCsv,
  deleteAllTransactions,
  importCategoriesFromSimplifi,
  importTagsFromCsv,
  previewCsv,
  applyPreviewImport,
  type UploadResult,
  type CategoryImportResult,
  type TagImportResult,
  type PreviewMatchedRow,
  type PreviewResult,
} from "./actions";
import type { ParsedRow } from "@/lib/csv-parse";

type UploadStep = "upload" | "reviewing" | "done";

type UnmatchedState = ParsedRow & { include: boolean; categoryOverride: string };
type MatchedState = PreviewMatchedRow & { include: boolean };

export default function UploadPage() {
  // ── Simplifi full import state ──────────────────────────────────────────────
  const [step, setStep] = useState<UploadStep>("upload");
  const [isPending, startTransition] = useTransition();
  const [fileName, setFileName] = useState<string>("");
  const [previewError, setPreviewError] = useState<string>("");
  const [unmatched, setUnmatched] = useState<UnmatchedState[]>([]);
  const [matched, setMatched] = useState<MatchedState[]>([]);
  const [errorCount, setErrorCount] = useState(0);
  const [matchedOpen, setMatchedOpen] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);

  // ── Category import state ────────────────────────────────────────────────────
  const [catResult, setCatResult] = useState<CategoryImportResult | null>(null);
  const [isCatPending, startCatTransition] = useTransition();
  const [catFileName, setCatFileName] = useState<string>("");

  // ── Tag import state ─────────────────────────────────────────────────────────
  const [tagResult, setTagResult] = useState<TagImportResult | null>(null);
  const [isTagPending, startTagTransition] = useTransition();

  // ── Computed counts ──────────────────────────────────────────────────────────
  const selectedNew = unmatched.filter((u) => u.include).length;
  const selectedUpdate = matched.filter((m) => m.include).length;
  const skipped = unmatched.filter((u) => !u.include).length + matched.filter((m) => !m.include).length;
  const canConfirm = selectedNew + selectedUpdate > 0;

  // ── Handlers ─────────────────────────────────────────────────────────────────
  function handlePreview(formData: FormData) {
    setPreviewError("");
    const file = formData.get("file");
    const tooBig = uploadTooBig([file instanceof File ? file : null]);
    if (tooBig) {
      setPreviewError(tooBig);
      return;
    }
    startTransition(async () => {
      let r: PreviewResult;
      try {
        r = await previewCsv(formData);
      } catch {
        setPreviewError(UPLOAD_FAILED_MESSAGE);
        return;
      }
      if (!r.ok) {
        setPreviewError(r.message ?? "Preview failed.");
        return;
      }
      setUnmatched(
        r.unmatched.map((row) => ({ ...row, include: true, categoryOverride: row.category ?? "" })),
      );
      setMatched(r.matched.map((m) => ({ ...m, include: true })));
      setErrorCount(r.errorCount);
      setStep("reviewing");
    });
  }

  function handleConfirm() {
    startTransition(async () => {
      const updates = matched
        .filter((m) => m.include)
        .map((m) => ({ id: m.existingId, row: m.csvRow }));

      const inserts = unmatched
        .filter((u) => u.include)
        .map((u) => {
          const { include: _, categoryOverride, ...row } = u;
          return { ...row, categoryOverride: categoryOverride || null };
        });

      // A thrown action (too large, timed out) used to leave the page stuck;
      // now it lands on the result card with the reason.
      const r: UploadResult = await applyPreviewImport({ updates, inserts }).catch(() => (
        { ok: false, inserted: 0, updated: 0, skippedDupes: 0, excluded: 0, parentsExcluded: 0, errorCount: 0, message: UPLOAD_FAILED_MESSAGE }
      ));
      setResult(r);
      setStep("done");
    });
  }

  function resetUpload() {
    setStep("upload");
    setFileName("");
    setPreviewError("");
    setUnmatched([]);
    setMatched([]);
    setErrorCount(0);
    setMatchedOpen(false);
    setResult(null);
  }

  // ── Render ────────────────────────────────────────────────────────────────────
  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <BackButton />
          <h1 className="text-xl sm:text-2xl font-bold text-foreground">Upload Transactions</h1>
        </div>
      </div>

      {/* ── Panel 1: Simplifi full import ── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5 sm:p-6">

        {/* Step: upload */}
        {step === "upload" && (
          <>
            <p className="text-sm text-muted mb-4">
              Export your transactions from <span className="font-semibold">Quicken Simplifi</span> as CSV and upload here.
              Rows marked <span className="font-mono text-xs bg-surface px-1.5 py-0.5 rounded">Exclusion = yes</span>{" "}
              (gym &amp; husband) are imported but hidden from the dashboard by default.
              <span className="block mt-1 text-muted">
                For direct Amex, Chase, or bank CSV exports, go to <span className="font-medium">Accounts → click the account → Import transactions</span> instead.
              </span>
            </p>

            <form
              action={handlePreview}
              className="space-y-4"
            >
              <label className="block">
                <span className="text-sm font-medium text-foreground">CSV file</span>
                <input
                  type="file"
                  name="file"
                  accept=".csv,text/csv"
                  required
                  onChange={(e) => setFileName(e.target.files?.[0]?.name ?? "")}
                  className="mt-1.5 block w-full text-sm text-foreground file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-pos/10 file:text-pos file:font-semibold hover:file:bg-pos/10 cursor-pointer"
                />
                {fileName && <p className="mt-1 text-xs text-muted">{fileName}</p>}
              </label>

              <button
                type="submit"
                disabled={isPending}
                className="w-full py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {isPending ? "Analyzing…" : "Preview Import"}
              </button>
            </form>

            {previewError && (
              <div className="mt-4 p-4 rounded-lg border bg-neg/10 border-neg/30 text-neg">
                <p className="font-semibold mb-1 text-sm">Error</p>
                <p className="text-sm">{previewError}</p>
              </div>
            )}
          </>
        )}

        {/* Step: reviewing */}
        {step === "reviewing" && (
          <>
            {/* Header bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div className="text-sm text-muted">
                <span className="font-semibold text-pos">{selectedNew} new</span>
                {" · "}
                <span className="font-semibold text-foreground">{selectedUpdate} updates</span>
                {" · "}
                <span className="text-muted">{skipped} skipped</span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={resetUpload}
                  disabled={isPending}
                  className="px-4 py-2 rounded-lg border border-border text-sm text-foreground hover:bg-surface transition-colors disabled:opacity-50"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={handleConfirm}
                  disabled={isPending || !canConfirm}
                  className="px-4 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors disabled:opacity-50"
                >
                  {isPending ? "Saving…" : "Confirm"}
                </button>
              </div>
            </div>

            {/* Unmatched (new) rows */}
            <div className="mb-5">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold text-foreground">
                  New ({unmatched.length}) — No existing match — will be added
                </h3>
                <div className="flex gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setUnmatched((u) => u.map((r) => ({ ...r, include: true })))}
                    className="text-pos hover:underline"
                  >
                    All
                  </button>
                  <span className="text-muted">·</span>
                  <button
                    type="button"
                    onClick={() => setUnmatched((u) => u.map((r) => ({ ...r, include: false })))}
                    className="text-muted hover:underline"
                  >
                    None
                  </button>
                </div>
              </div>

              {unmatched.length === 0 ? (
                <p className="text-sm text-muted italic">No new rows — everything matched an existing transaction.</p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-surface">
                        <th className="w-8 px-2 py-2 text-left"></th>
                        <th className="px-2 py-2 text-left text-muted font-medium whitespace-nowrap">Date</th>
                        <th className="px-2 py-2 text-left text-muted font-medium">Payee</th>
                        <th className="px-2 py-2 text-right text-muted font-medium whitespace-nowrap">Amount</th>
                        <th className="px-2 py-2 text-left text-muted font-medium">Account</th>
                        <th className="px-2 py-2 text-left text-muted font-medium">Category</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {unmatched.map((row, i) => (
                        <tr
                          key={row.source_hash}
                          className={`${row.include ? "" : "opacity-40"} hover:bg-surface/50 transition-colors`}
                        >
                          <td className="px-2 py-1.5 text-center">
                            <input
                              type="checkbox"
                              checked={row.include}
                              onChange={(e) =>
                                setUnmatched((u) =>
                                  u.map((r, j) => j === i ? { ...r, include: e.target.checked } : r),
                                )
                              }
                              className="accent-green-500 cursor-pointer"
                            />
                          </td>
                          <td className="px-2 py-1.5 text-muted whitespace-nowrap">{row.date}</td>
                          <td className="px-2 py-1.5 text-foreground max-w-[180px] truncate">{row.payee}</td>
                          <td className={`px-2 py-1.5 text-right font-mono whitespace-nowrap ${row.amount < 0 ? "text-neg" : "text-pos"}`}>
                            {row.amount < 0 ? `-$${Math.abs(row.amount).toFixed(2)}` : `+$${row.amount.toFixed(2)}`}
                          </td>
                          <td className="px-2 py-1.5 text-muted max-w-[120px] truncate">{row.account}</td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={row.categoryOverride}
                              onChange={(e) =>
                                setUnmatched((u) =>
                                  u.map((r, j) => j === i ? { ...r, categoryOverride: e.target.value } : r),
                                )
                              }
                              placeholder="(none)"
                              className="w-full min-w-[120px] bg-transparent border border-border rounded px-1.5 py-0.5 text-xs text-foreground placeholder:text-muted focus:outline-none focus:border-pos"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Matched (update) rows — collapsed by default */}
            <div>
              <button
                type="button"
                onClick={() => setMatchedOpen((o) => !o)}
                className="flex items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground transition-colors mb-2"
              >
                <span>{matchedOpen ? "▼" : "▶"}</span>
                <span>Matched — will update ({matched.length})</span>
              </button>

              {matchedOpen && matched.length > 0 && (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-surface">
                        <th className="w-8 px-2 py-2 text-left"></th>
                        <th className="px-2 py-2 text-left text-muted font-medium whitespace-nowrap">Date</th>
                        <th className="px-2 py-2 text-left text-muted font-medium">Payee</th>
                        <th className="px-2 py-2 text-right text-muted font-medium whitespace-nowrap">Amount</th>
                        <th className="px-2 py-2 text-left text-muted font-medium">Category</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {matched.map((m, i) => {
                        const payeeChanged = m.csvRow.payee !== m.existingPayee;
                        const catChanged = (m.csvRow.category || null) !== m.existingCategory;
                        return (
                          <tr
                            key={m.existingId}
                            className={`${m.include ? "" : "opacity-40"} hover:bg-surface/50 transition-colors`}
                          >
                            <td className="px-2 py-1.5 text-center">
                              <input
                                type="checkbox"
                                checked={m.include}
                                onChange={(e) =>
                                  setMatched((ms) =>
                                    ms.map((r, j) => j === i ? { ...r, include: e.target.checked } : r),
                                  )
                                }
                                className="accent-green-500 cursor-pointer"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-muted whitespace-nowrap">{m.existingDate}</td>
                            <td className="px-2 py-1.5 text-foreground max-w-[200px]">
                              {payeeChanged ? (
                                <span>
                                  <span className="text-pos">{m.csvRow.payee}</span>
                                  <span className="text-muted"> → {m.existingPayee}</span>
                                </span>
                              ) : (
                                <span className="truncate block">{m.csvRow.payee}</span>
                              )}
                            </td>
                            <td className={`px-2 py-1.5 text-right font-mono whitespace-nowrap ${m.existingAmount < 0 ? "text-neg" : "text-pos"}`}>
                              {m.existingAmount < 0
                                ? `-$${Math.abs(m.existingAmount).toFixed(2)}`
                                : `+$${m.existingAmount.toFixed(2)}`}
                            </td>
                            <td className="px-2 py-1.5 text-foreground max-w-[160px]">
                              {catChanged ? (
                                <span>
                                  <span className="text-pos">{m.csvRow.category || "(none)"}</span>
                                  <span className="text-muted"> → {m.existingCategory || "(none)"}</span>
                                </span>
                              ) : (
                                <span className="truncate block text-muted">{m.csvRow.category || "(none)"}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {matchedOpen && matched.length === 0 && (
                <p className="text-sm text-muted italic">No matched rows.</p>
              )}
            </div>

            {errorCount > 0 && (
              <p className="mt-4 text-xs text-muted">{errorCount} row{errorCount !== 1 ? "s" : ""} had parse errors and were skipped.</p>
            )}

            {/* Bottom confirm bar */}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={resetUpload}
                disabled={isPending}
                className="px-4 py-2 rounded-lg border border-border text-sm text-foreground hover:bg-surface transition-colors disabled:opacity-50"
              >
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={isPending || !canConfirm}
                className="px-4 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition-colors disabled:opacity-50"
              >
                {isPending ? "Saving…" : `Confirm (${selectedNew + selectedUpdate})`}
              </button>
            </div>
          </>
        )}

        {/* Step: done */}
        {step === "done" && result && (
          <>
            <div
              className={`p-4 rounded-lg border ${
                result.ok
                  ? "bg-pos/10 border-pos/30 text-pos"
                  : "bg-neg/10 border-neg/30 text-neg"
              }`}
            >
              {result.ok ? (
                <>
                  <p className="font-semibold mb-1">Done!</p>
                  <ul className="text-sm space-y-0.5">
                    <li>{result.inserted} new transactions added</li>
                    <li>{result.updated} existing transactions updated from CSV</li>
                    {result.skippedDupes > 0 && <li>{result.skippedDupes} exact duplicates skipped</li>}
                    <li>{result.excluded} marked as excluded (gym/husband)</li>
                    {result.parentsExcluded > 0 && (
                      <li>{result.parentsExcluded} original transaction{result.parentsExcluded !== 1 ? "s" : ""} hidden — replaced by split rows</li>
                    )}
                    {result.errorCount > 0 && <li>{result.errorCount} rows had errors</li>}
                  </ul>
                  <Link
                    href="/personal"
                    className="inline-block mt-3 text-sm font-medium text-pos hover:text-pos"
                  >
                    View dashboard →
                  </Link>
                </>
              ) : (
                <>
                  <p className="font-semibold mb-1">Import failed</p>
                  <p className="text-sm">{result.message}</p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={resetUpload}
              className="mt-4 text-sm text-muted hover:text-foreground underline"
            >
              Upload another
            </button>
          </>
        )}
      </div>

      {/* ── Category import from Simplifi ── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-foreground mb-1">Import Categories from Simplifi</h2>
        <p className="text-sm text-muted mb-4">
          Already categorized transactions in Simplifi? Upload the same CSV export here and those
          categories will be applied to any matching transactions already in MoneyApp.
          Nothing is deleted or re-inserted — only the category field is updated.
        </p>

        <form
          action={(formData) => {
            startCatTransition(async () => {
              const r = await importCategoriesFromSimplifi(formData);
              setCatResult(r);
            });
          }}
          className="space-y-4"
        >
          <label className="block">
            <span className="text-sm font-medium text-foreground">CSV file</span>
            <input
              type="file"
              name="file"
              accept=".csv,text/csv"
              required
              onChange={(e) => setCatFileName(e.target.files?.[0]?.name ?? "")}
              className="mt-1.5 block w-full text-sm text-foreground file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-accent/10 file:text-accent file:font-semibold hover:file:bg-accent/10 cursor-pointer"
            />
            {catFileName && <p className="mt-1 text-xs text-muted">{catFileName}</p>}
          </label>

          <button
            type="submit"
            disabled={isCatPending}
            className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            {isCatPending ? "Applying categories…" : "Import Categories"}
          </button>
        </form>

        {catResult && (
          <div
            className={`mt-5 p-4 rounded-lg border ${
              catResult.ok
                ? "bg-pos/10 border-pos/30 text-pos"
                : "bg-neg/10 border-neg/30 text-neg"
            }`}
          >
            {catResult.ok ? (
              <>
                <p className="font-semibold mb-1">Categories applied!</p>
                <ul className="text-sm space-y-0.5">
                  <li>{catResult.updated} transactions updated</li>
                  {catResult.unmatched > 0 && (
                    <li>{catResult.unmatched} rows had no matching transaction (date/amount/payee didn&apos;t match)</li>
                  )}
                  {catResult.skippedNoCategory > 0 && (
                    <li>{catResult.skippedNoCategory} rows skipped (no category set in Simplifi)</li>
                  )}
                </ul>
                <Link
                  href="/personal"
                  className="inline-block mt-3 text-sm font-medium text-pos hover:text-pos"
                >
                  View dashboard →
                </Link>
              </>
            ) : (
              <>
                <p className="font-semibold mb-1">Import failed</p>
                <p className="text-sm">{catResult.message}</p>
              </>
            )}
          </div>
        )}
      </div>

      {/* ── Tag import from stored CSV data ── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-foreground mb-1">Import Tags from Simplifi</h2>
        <p className="text-sm text-muted mb-4">
          Tags from your Simplifi CSV export are already stored — click below to turn them into real
          tags and attach them to the right transactions. No file needed.
        </p>
        <button
          type="button"
          disabled={isTagPending}
          onClick={() => startTagTransition(async () => setTagResult(await importTagsFromCsv()))}
          className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold transition-colors disabled:opacity-50"
        >
          {isTagPending ? "Importing tags…" : "Import Tags"}
        </button>
        {tagResult && (
          <div
            className={`mt-5 p-4 rounded-lg border ${
              tagResult.ok
                ? "bg-pos/10 border-pos/30 text-pos"
                : "bg-neg/10 border-neg/30 text-neg"
            }`}
          >
            {tagResult.ok ? (
              <>
                <p className="font-semibold mb-1">Tags imported!</p>
                <ul className="text-sm space-y-0.5">
                  <li>{tagResult.tagsCreated} new tag{tagResult.tagsCreated !== 1 ? "s" : ""} created</li>
                  <li>{tagResult.linksCreated} transaction{tagResult.linksCreated !== 1 ? "s" : ""} tagged</li>
                  {tagResult.message && <li>{tagResult.message}</li>}
                </ul>
                <Link
                  href="/personal/transactions"
                  className="inline-block mt-3 text-sm font-medium text-pos hover:text-pos"
                >
                  View transactions →
                </Link>
              </>
            ) : (
              <>
                <p className="font-semibold mb-1">Import failed</p>
                <p className="text-sm">{tagResult.message}</p>
              </>
            )}
          </div>
        )}
      </div>

      {/* ── Danger zone ── */}
      <div className="bg-card rounded-2xl border border-border shadow-sm p-5">
        <h2 className="text-sm font-semibold text-foreground mb-2">Danger zone</h2>
        <p className="text-xs text-muted mb-3">Wipe all transactions and start over.</p>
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
            className="text-sm font-medium px-4 py-2 rounded-lg border border-neg/30 bg-card text-neg hover:bg-neg/10 transition-colors"
          >
            Delete all transactions
          </button>
        </form>
      </div>
    </div>
  );
}
