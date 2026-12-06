"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DEBT_TYPE_COLOR, fmtMoney, scopesForPerson, type DebtAccount } from "@/lib/debt";
import type { ParsedCreditReport, ParsedAccount } from "@/app/api/parse-credit-report/route";
import { parseCreditText } from "@/lib/parse-credit-text";
import { NEGATIVE_KIND_LABEL } from "@/lib/credit-score-factors";
import { findLikelyDuplicate, findMatch } from "@/lib/credit-account-match";

type Step = "upload" | "loading" | "review";
type InputMode = "pdf" | "paste";

type MatchedRow = {
  account: DebtAccount;
  extracted: ParsedAccount;
  balance: string;
  minPayment: string;
  apr: string;
  missed: boolean;
  include: boolean;
};

type UnmatchedRow = ParsedAccount & {
  create: boolean;
  section: string | null;
  /** Name of an existing account this line probably already is. */
  duplicateOf: string | null;
};

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";


function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Accounts on a live Plaid connection take their balance from the bank, so the
// import deliberately leaves their balance alone (the API enforces this — see
// app/api/save-credit-report-data/route.ts). Surface that in the review table
// so a balance typed here isn't silently ignored. A "manual:" plaid_account_id
// is the app's placeholder for a hand-entered account, which never syncs.
function isBankSynced(a: DebtAccount): boolean {
  return a.plaid_account_id != null && !a.plaid_account_id.startsWith("manual:");
}

function buildRows(accounts: DebtAccount[], parsed: ParsedCreditReport, ownScopes: string[]) {
  const matched: MatchedRow[] = [];
  const unmatched: UnmatchedRow[] = [];
  const usedIds = new Set<string>();

  for (const ext of parsed.accounts) {
    const available = accounts.filter((a) => !usedIds.has(a.id));
    const acct = findMatch(available, ext.name, ext.balance, ext.type, ownScopes);
    if (acct) {
      usedIds.add(acct.id);
      // Auto-uncheck accounts outside the person's own scopes (e.g. lennon mortgages
      // on Chris's credit report) — recognised so they don't get re-created, but not
      // updated from this personal import.
      const inScope = ownScopes.includes(acct.scope);
      matched.push({
        account: acct,
        extracted: ext,
        balance: (ext.balance ?? acct.balance).toFixed(2),
        minPayment: (ext.minPayment ?? acct.min_monthly_payment).toFixed(2),
        apr: ext.apr != null ? String(ext.apr) : String(acct.interest_rate),
        missed: ext.missed,
        // Authorized-user accounts are someone else's balance — don't write
        // them onto a debt record by default.
        include: inScope && !ext.authorizedUser,
      });
    } else {
      const isRealEstate = ext.type === "mortgage";
      // A balance that already exists on the books almost always means this is
      // the same debt under the lender's legal name, not a new loan. Leave the
      // box unticked and say what it collides with rather than silently
      // creating a second copy.
      const dup = findLikelyDuplicate(available, ext.balance, ext.type);
      unmatched.push({
        ...ext,
        create: !ext.authorizedUser && !dup,
        section: isRealEstate ? "Lennon Court" : null,
        duplicateOf: dup?.name ?? null,
      });
    }
  }

  return { matched, unmatched };
}

export function CreditReportUploadModal({
  accounts,
  person,
}: {
  accounts: DebtAccount[];
  person: "chris" | "jamie" | "joint" | "lennon";
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("upload");
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedCreditReport | null>(null);
  const [cbDate, setCbDate] = useState(todayISO());
  const [ficoScore, setFicoScore] = useState<string>("");
  const [includeFico, setIncludeFico] = useState(true);
  const [rows, setRows] = useState<MatchedRow[]>([]);
  const [unmatched, setUnmatched] = useState<UnmatchedRow[]>([]);
  const [inputMode, setInputMode] = useState<InputMode>("pdf");
  const [pasteText, setPasteText] = useState("");
  const [isPending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const ficoTarget = person === "joint" ? null : person === "lennon" ? null : person;

  function handleOpen() {
    setStep("upload");
    setError(null);
    setParsed(null);
    setCbDate(todayISO());
    setFicoScore("");
    setIncludeFico(true);
    setRows([]);
    setUnmatched([]);
    setInputMode("pdf");
    setPasteText("");
    setOpen(true);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file?.type === "application/pdf") await processFile(file);
  }

  function processText(text: string) {
    setError(null);
    const report = parseCreditText(text);
    if (report.accounts.length === 0) {
      setError("No accounts found. Make sure you selected all (Cmd+A) from the Experian credit report page before copying.");
      return;
    }
    const { matched, unmatched: um } = buildRows(accounts, report, scopesForPerson(person));
    setParsed(report); setRows(matched); setUnmatched(um);
    setCbDate(report.reportDate ?? todayISO());
    setFicoScore(report.ficoScore != null ? String(report.ficoScore) : "");
    setIncludeFico(report.ficoScore != null);
    setStep("review");
  }

  async function processFile(file: File) {
    setStep("loading");
    setError(null);

    try {
      const form = new FormData();
      form.append("pdf", file);

      const res = await fetch("/api/parse-credit-report", {
        method: "POST",
        body: form,
      });
      let data: Record<string, unknown>;
      try {
        data = await res.json();
      } catch {
        const raw = await res.text().catch(() => "(no response body)");
        setError(`Server error (${res.status}): ${raw.slice(0, 200)}`);
        setStep("upload");
        return;
      }
      if (!res.ok) {
        setError((data.error as string) ?? "Something went wrong");
        setStep("upload");
        return;
      }
      const report = data as unknown as ParsedCreditReport;
      const { matched, unmatched: um } = buildRows(accounts, report, scopesForPerson(person));
      setParsed(report);
      setRows(matched);
      setUnmatched(um);
      setCbDate(report.reportDate ?? todayISO());
      setFicoScore(report.ficoScore != null ? String(report.ficoScore) : "");
      setIncludeFico(report.ficoScore != null);
      setStep("review");
    } catch (err) {
      setError(`Network error: ${err instanceof Error ? err.message : String(err)}`);
      setStep("upload");
    }
  }

  function setRowField(idx: number, field: keyof MatchedRow, value: unknown) {
    setRows((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], [field]: value };
      return next;
    });
  }

  function handleSave() {
    startTransition(async () => {
      setError(null);
      try {
        const scope = person === "joint" ? "chris" : person;
        const updates = rows
          .filter((r) => r.include)
          .map((r) => ({
            accountId: r.account.id,
            balance: Math.abs(parseFloat(r.balance) || 0),
            minPayment: Math.abs(parseFloat(r.minPayment) || 0),
            missed: r.missed,
            apr: r.apr !== "" ? Math.abs(parseFloat(r.apr)) : undefined,
          }));
        const creates = unmatched
          .filter((r) => r.create)
          .map((r) => ({
            name: r.name,
            type: r.type,
            balance: r.balance,
            apr: r.apr ?? 0,
            minPayment: r.minPayment ?? 0,
            section: r.section ?? null,
          }));
        const scoreNum = parseInt(ficoScore, 10);
        const fico =
          ficoTarget && includeFico && ficoScore !== "" && !isNaN(scoreNum) && scoreNum >= 300 && scoreNum <= 850
            ? { person: ficoTarget, score: scoreNum }
            : null;

        // The score factors / derogatory items / inquiries ride along with the
        // FICO row so the Credit Report page can explain the score, not just
        // show the number.
        // Experian's report-summary page has balances only — no per-account
        // detail or score factors. Saving its empty lists would make this row
        // the page's "latest snapshot" and blank the account tiles, so leave
        // them null and the page keeps reading the last full report.
        const fullReport =
          parsed != null && ((parsed.reportAccounts?.length ?? 0) > 0 || parsed.reasons != null);
        const snapshot = parsed
          ? {
              reasons: parsed.reasons ?? null,
              negatives: fullReport ? (parsed.negatives ?? []) : null,
              summary: parsed.summary ?? null,
              inquiries: parsed.inquiries ?? [],
              reportAccounts: fullReport ? (parsed.reportAccounts ?? []) : null,
            }
          : null;

        const res = await fetch("/api/save-credit-report-data", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope, cbDate, updates, creates, fico, snapshot }),
        });

        let data: { created?: string[]; errors?: string[]; error?: string } = {};
        try {
          data = await res.json();
        } catch {
          // ignore parse error
        }

        if (!res.ok) {
          setError(`Save failed (${res.status}): ${data.error ?? "Unknown error"}`);
          return;
        }

        if (data.errors && data.errors.length > 0) {
          setError(
            `Saved ${data.created?.length ?? 0} of ${creates.length} new accounts. Issues: ${data.errors.join("; ")}`
          );
          router.refresh();
          if (fico) window.dispatchEvent(new Event("money-alerts:refresh"));
          return;
        }

        setOpen(false);
        router.refresh();
        // The sidebar's Credit Report badge clears in place.
        if (fico) window.dispatchEvent(new Event("money-alerts:refresh"));
      } catch (err) {
        setError(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  const includedCount = rows.filter((r) => r.include).length;
  const createCount = unmatched.filter((r) => r.create).length;

  return (
    <>
      <button
        onClick={handleOpen}
        className="text-sm font-semibold px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-sm"
      >
        Import CR
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && step !== "loading") setOpen(false);
          }}
        >
          <div className="bg-card rounded-xl w-full max-w-2xl shadow-xl max-h-[90vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
              <div>
                <h2 className="text-sm font-semibold text-foreground">Import Credit Report</h2>
                <p className="text-[11px] text-faint mt-0.5">
                  {step === "upload" && inputMode === "pdf" && "Upload a PDF — text is extracted on our server, nothing leaves your account"}
                  {step === "upload" && inputMode === "paste" && "Copy all text from the Experian site and paste it below"}
                  {step === "loading" && "Reading your credit report…"}
                  {step === "review" && "Review the extracted data before saving"}
                </p>
              </div>
              {step !== "loading" && (
                <button
                  onClick={() => setOpen(false)}
                  className="text-faint hover:text-foreground text-lg leading-none"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Step: Upload */}
            {step === "upload" && (
              <div className="p-6 flex flex-col gap-4">
                {/* Mode tabs */}
                <div className="flex rounded-lg border border-border overflow-hidden text-sm font-medium">
                  <button
                    onClick={() => setInputMode("pdf")}
                    className={`flex-1 py-2 transition-colors ${inputMode === "pdf" ? "bg-indigo-600 text-white" : "bg-card text-muted hover:bg-surface"}`}
                  >
                    Upload PDF
                  </button>
                  <button
                    onClick={() => setInputMode("paste")}
                    className={`flex-1 py-2 transition-colors ${inputMode === "paste" ? "bg-indigo-600 text-white" : "bg-card text-muted hover:bg-surface"}`}
                  >
                    Paste from Experian
                  </button>
                </div>

                {inputMode === "pdf" && (
                  <>
                    <div
                      className="w-full border-2 border-dashed border-border rounded-xl p-10 flex flex-col items-center gap-3 cursor-pointer hover:border-accent/30 hover:bg-accent/10 transition-colors"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={handleDrop}
                      onClick={() => fileRef.current?.click()}
                    >
                      <div className="text-3xl">📄</div>
                      <p className="text-sm font-medium text-foreground">Drop a PDF here or click to browse</p>
                      <p className="text-xs text-faint">Experian downloadable PDF — not browser print</p>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="application/pdf"
                        className="hidden"
                        onChange={handleFileChange}
                      />
                    </div>
                    <div className="w-full rounded-lg bg-surface border border-border px-4 py-3 text-xs text-muted space-y-1">
                      <p className="font-semibold text-muted">What happens to your PDF</p>
                      <ul className="space-y-0.5 list-disc list-inside">
                        <li>Uploaded to <span className="font-medium">your own app server</span> — never touches any third-party AI</li>
                        <li>Text is extracted and scanned for: creditor name, balance, APR, min payment, payment status, FICO score</li>
                        <li>Account numbers, SSNs, addresses — <span className="font-medium">never saved</span></li>
                      </ul>
                    </div>
                  </>
                )}

                {inputMode === "paste" && (
                  <>
                    <div className="w-full rounded-lg bg-warn/10 border border-warn/30 px-4 py-3 text-xs text-warn space-y-1">
                      <p className="font-semibold">How to copy from Experian</p>
                      <ol className="list-decimal list-inside space-y-0.5">
                        <li>On the Experian site, click <span className="font-medium">Credit Report</span></li>
                        <li>Press <span className="font-medium">Cmd+A</span> to select all, then <span className="font-medium">Cmd+C</span> to copy</li>
                        <li>Paste below with <span className="font-medium">Cmd+V</span></li>
                      </ol>
                    </div>
                    <textarea
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      placeholder="Paste your Experian credit report text here…"
                      className="w-full h-40 bg-card border border-border rounded-lg px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400 resize-none font-mono"
                    />
                    <button
                      onClick={() => processText(pasteText)}
                      disabled={pasteText.trim().length < 20}
                      className="w-full py-2.5 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-40 transition-colors"
                    >
                      Parse pasted text
                    </button>
                  </>
                )}

                {error && (
                  <p className="text-sm text-neg bg-neg/10 border border-neg/30 rounded-lg px-4 py-3 w-full">
                    {error}
                  </p>
                )}
              </div>
            )}

            {/* Step: Loading */}
            {step === "loading" && (
              <div className="p-10 flex flex-col items-center gap-4">
                <div className="w-10 h-10 border-4 border-accent/30 border-t-indigo-600 rounded-full animate-spin" />
                <p className="text-sm text-muted">Reading your credit report…</p>
                <p className="text-xs text-faint">Extracting text from PDF — usually a few seconds</p>
              </div>
            )}

            {/* Step: Review */}
            {step === "review" && parsed && (
              <>
                <div className="overflow-y-auto flex-1 p-5 space-y-4">
                  {/* Report date */}
                  <div className="flex items-center gap-4">
                    <div className="flex-1">
                      <label className={LABEL}>Credit report date</label>
                      <input
                        type="date"
                        value={cbDate}
                        onChange={(e) => setCbDate(e.target.value)}
                        className="w-44 bg-card border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-400"
                      />
                    </div>
                  </div>

                  {/* FICO score */}
                  {ficoTarget && (
                    <div className="rounded-xl border border-border bg-surface p-4">
                      <div className="flex items-center gap-3 mb-3">
                        <input
                          id="include-fico"
                          type="checkbox"
                          checked={includeFico}
                          onChange={(e) => setIncludeFico(e.target.checked)}
                          className="w-4 h-4 accent-indigo-600"
                        />
                        <label htmlFor="include-fico" className="text-xs font-semibold text-foreground uppercase tracking-wide">
                          FICO Score — {ficoTarget === "jamie" ? "Jamie" : "Chris"}
                        </label>
                      </div>
                      <input
                        type="number"
                        min="300"
                        max="850"
                        value={ficoScore}
                        onChange={(e) => setFicoScore(e.target.value)}
                        placeholder="e.g. 720"
                        disabled={!includeFico}
                        className={`w-32 bg-card border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-indigo-400 disabled:opacity-40`}
                      />
                    </div>
                  )}

                  {/* Score factors / derogatory items found in the report */}
                  {(parsed.negatives?.length ||
                    parsed.reasons ||
                    parsed.inquiries?.length) && (
                    <div className="rounded-xl border border-border bg-surface p-4 space-y-2">
                      <p className="text-xs font-semibold text-foreground uppercase tracking-wide">
                        Also captured
                      </p>
                      <ul className="text-xs text-muted space-y-1">
                        {parsed.reasons && (
                          <li>
                            {parsed.reasons.hurting.length} score factors hurting ·{" "}
                            {parsed.reasons.helping.length} helping
                          </li>
                        )}
                        {parsed.inquiries?.length > 0 && (
                          <li>{parsed.inquiries.length} hard inquiries</li>
                        )}
                        {parsed.summary?.usagePct != null && (
                          <li>{parsed.summary.usagePct}% overall credit usage</li>
                        )}
                      </ul>
                      {parsed.negatives?.length > 0 && (
                        <div className="space-y-1 pt-1">
                          {parsed.negatives.map((n, i) => (
                            <div
                              key={`${n.name}-${i}`}
                              className="flex items-center gap-2 text-xs rounded-lg border border-neg/30 bg-neg/10 px-3 py-2"
                            >
                              <span className="font-semibold text-neg shrink-0">
                                {NEGATIVE_KIND_LABEL[n.kind]}
                              </span>
                              <span className="text-foreground truncate flex-1">{n.name}</span>
                              {n.pastDue != null && n.pastDue > 0 && (
                                <span className="text-neg shrink-0 tabular-nums">
                                  {fmtMoney(n.pastDue, { decimals: 0 })} past due
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Matched accounts */}
                  {rows.length > 0 && (
                    <div className="space-y-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-faint">
                        Matched accounts ({rows.length})
                      </p>
                      {rows.map((row, idx) => (
                        <div
                          key={row.account.id}
                          className={`rounded-xl border p-4 transition-colors ${
                            row.include ? "border-accent/30 bg-accent/10" : "border-border bg-surface opacity-50"
                          }`}
                        >
                          <div className="flex items-center gap-2 mb-3">
                            <input
                              type="checkbox"
                              checked={row.include}
                              onChange={(e) => setRowField(idx, "include", e.target.checked)}
                              className="w-4 h-4 accent-indigo-600 shrink-0"
                            />
                            <span
                              className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${DEBT_TYPE_COLOR[row.account.type]}`}
                            />
                            <p className="text-sm font-semibold text-foreground flex-1 min-w-0 truncate">
                              {row.account.name}
                            </p>
                            {row.extracted.authorizedUser && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-warn/10 text-warn shrink-0">
                                AUTH USER
                              </span>
                            )}
                            {isBankSynced(row.account) && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-accent/10 text-accent shrink-0">
                                BANK-SYNCED
                              </span>
                            )}
                            <p className="text-[11px] text-faint shrink-0">
                              was {fmtMoney(row.account.balance, { decimals: 0 })}
                            </p>
                          </div>
                          <div className="grid grid-cols-3 gap-3">
                            <div>
                              <label className={LABEL}>Balance ($)</label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={row.balance}
                                onChange={(e) => setRowField(idx, "balance", e.target.value)}
                                disabled={!row.include || isBankSynced(row.account)}
                                className={INPUT}
                              />
                              {isBankSynced(row.account) && (
                                <p className="text-[10px] text-faint mt-1 leading-tight">
                                  Balance comes from the bank — min payment and APR still update.
                                </p>
                              )}
                            </div>
                            <div>
                              <label className={LABEL}>Min payment ($)</label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={row.minPayment}
                                onChange={(e) => setRowField(idx, "minPayment", e.target.value)}
                                disabled={!row.include}
                                className={INPUT}
                              />
                            </div>
                            <div>
                              <label className={LABEL}>APR (%)</label>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={row.apr}
                                onChange={(e) => setRowField(idx, "apr", e.target.value)}
                                disabled={!row.include}
                                className={INPUT}
                              />
                            </div>
                          </div>
                          <div className="mt-3">
                            <label className={LABEL}>Payment status</label>
                            <select
                              value={row.missed ? "late" : "on_time"}
                              onChange={(e) => setRowField(idx, "missed", e.target.value === "late")}
                              disabled={!row.include}
                              className={INPUT}
                            >
                              <option value="on_time">Paid / On time</option>
                              <option value="late">Late / Missed</option>
                            </select>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Unmatched from credit report — offer to create */}
                  {unmatched.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-faint">
                        New accounts ({unmatched.length})
                      </p>
                      <p className="text-xs text-faint">
                        These were found in the credit report but aren&apos;t in your list yet. Check the ones you want to add.
                      </p>
                      {unmatched.map((u, i) => (
                        <div
                          key={i}
                          className={`rounded-lg border px-4 py-3 flex items-center gap-3 transition-colors ${
                            u.create ? "border-pos/30 bg-pos/10" : "border-border bg-surface opacity-50"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={u.create}
                            onChange={(e) =>
                              setUnmatched((prev) =>
                                prev.map((r, j) => (j === i ? { ...r, create: e.target.checked } : r))
                              )
                            }
                            className="w-4 h-4 accent-emerald-600 shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="text-sm text-foreground truncate">{u.name}</p>
                            {u.duplicateOf && (
                              <p className="text-[11px] text-warn truncate">
                                Looks like {u.duplicateOf} — already on your list
                              </p>
                            )}
                          </div>
                          {u.authorizedUser && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-warn/10 text-warn shrink-0">
                              AUTH USER
                            </span>
                          )}
                          {u.section === "Lennon Court" && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-accent/10 text-accent shrink-0">LC</span>
                          )}
                          <p className="text-xs text-faint shrink-0">{fmtMoney(u.balance, { decimals: 0 })}</p>
                          {u.apr != null && (
                            <p className="text-xs text-faint shrink-0">{u.apr}% APR</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {rows.length === 0 && unmatched.length === 0 && (
                    <p className="text-sm text-faint text-center py-4">
                      No accounts found in this PDF.
                    </p>
                  )}
                </div>

                {/* Footer */}
                {error && (
                  <p className="text-sm text-neg bg-neg/10 border border-neg/30 rounded-lg px-4 py-3 mx-5 shrink-0">
                    {error}
                  </p>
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
                    disabled={isPending || (includedCount === 0 && createCount === 0 && (!ficoTarget || !includeFico || ficoScore === ""))}
                    className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                  >
                    {isPending
                      ? "Saving…"
                      : [
                          includedCount > 0 && `Update ${includedCount}`,
                          createCount > 0 && `Add ${createCount}`,
                          ficoTarget && includeFico && ficoScore ? "FICO" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Save"}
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