"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { INSTITUTION_NAMES } from "@/lib/institutions";
import { applyStatementCategories } from "@/lib/statement-apply";
import { readJsonReply } from "@/lib/ai-reader-client";
import type { CategorizeResult } from "@/app/api/categorize-statement/route";

// ── Types ─────────────────────────────────────────────────────────────────────

export type CategorizeTxnInput = {
  date: string;
  payee: string;
  amount: number;
};

// ── Redaction ─────────────────────────────────────────────────────────────────
// Runs entirely in the browser before anything is sent to the server.

const REDACT_RULES: [RegExp, string][] = [
  [/\b\d{9,}\b/g, "[ACCT]"],                          // 9+ digit account / routing numbers
  [/[X*x•]{3,}\d{3,}/g, "[ACCT]"],                   // masked accounts: XXXX1234
  [/\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g, "[SSN]"],       // SSN pattern
  [/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g, "[PHONE]"], // phone numbers
  [/\b\d{8}\b/g, "[ACCT]"],                           // 8-digit account numbers
];

function redactPayee(payee: string): string {
  let s = payee;
  for (const [re, label] of REDACT_RULES) {
    s = s.replace(re, label);
  }
  return s.trim();
}

function countRedactions(original: string, redacted: string): number {
  const matches = original.match(
    /\b\d{8,}\b|[X*x•]{3,}\d{3,}|\b\d{3}[-\s]\d{2}[-\s]\d{4}\b|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/g
  );
  return original === redacted ? 0 : (matches?.length ?? 1);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmt(n: number) {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDate(iso: string) {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ── Persistence ───────────────────────────────────────────────────────────────
// Remember the open panel + AI suggestions + edits per statement, so leaving
// for the transactions page and coming back restores exactly where you were.
// sessionStorage = survives in-tab navigation, auto-clears when the tab closes.

type StepName = "preview" | "loading" | "results" | "applied";

type PersistedState = {
  open: boolean;
  step: StepName;
  results: CategorizeResult[];
  edited: Record<number, string>;
};

const STORE_PREFIX = "moneyapp.statement-categorize.v1::";

function loadPersisted(key?: string): PersistedState | null {
  if (!key || typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORE_PREFIX + key);
    return raw ? (JSON.parse(raw) as PersistedState) : null;
  } catch {
    return null;
  }
}

// ── Component ─────────────────────────────────────────────────────────────────

export function StatementCategorize({
  transactions,
  institution,
  accountMask,
  autoOpen,
  onOpened,
  storageKey,
}: {
  transactions: CategorizeTxnInput[];
  institution?: string;
  accountMask?: string | null;
  autoOpen?: boolean;
  onOpened?: () => void;
  storageKey?: string;
}) {
  // Restore where we left off (panel open, AI suggestions, edits) for this
  // statement. Lazy initializers run once on mount.
  const [open, setOpen] = useState(() => loadPersisted(storageKey)?.open ?? false);
  const [step, setStep] = useState<StepName>(
    // never restore the transient "loading" state — it would hang the panel
    () => {
      const s = loadPersisted(storageKey)?.step ?? "preview";
      return s === "loading" ? "preview" : s;
    }
  );

  // Auto-open when triggered from AI parse confirmation
  useEffect(() => {
    if (autoOpen) {
      setOpen(true);
      onOpened?.();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen]);
  const [categories, setCategories] = useState<string[]>([]);
  const [loadingCats, setLoadingCats] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<CategorizeResult[]>(
    () => loadPersisted(storageKey)?.results ?? []
  );
  const [edited, setEdited] = useState<Record<number, string>>(
    () => loadPersisted(storageKey)?.edited ?? {}
  );
  const [applying, setApplying] = useState(false);
  const [appliedCount, setAppliedCount] = useState(0);
  const [insertedCount, setInsertedCount] = useState(0);

  // Which institution this statement is from. Defaults to the auto-detected one
  // but the user can correct it — this is what enforces the wrong-lender guard,
  // so an accurate value here is what stops a KeyBank statement getting a
  // "Kinecta …" category.
  const [inst, setInst] = useState<string | undefined>(institution);
  useEffect(() => {
    setInst(institution);
  }, [institution]);

  // Persist the panel state so navigating away and back restores it.
  useEffect(() => {
    if (!storageKey || typeof window === "undefined") return;
    const k = STORE_PREFIX + storageKey;
    try {
      const isPristine =
        !open && step === "preview" && results.length === 0 && Object.keys(edited).length === 0;
      if (isPristine) {
        window.sessionStorage.removeItem(k);
      } else {
        const toSave: PersistedState = {
          open,
          step: step === "loading" ? "preview" : step,
          results,
          edited,
        };
        window.sessionStorage.setItem(k, JSON.stringify(toSave));
      }
    } catch {
      /* ignore quota / serialization errors */
    }
  }, [open, step, results, edited, storageKey]);

  const supabase = useMemo(() => createClient(), []);

  // Redacted transactions — computed once
  const redacted = useMemo(
    () =>
      transactions.map((t) => ({
        ...t,
        payee: redactPayee(t.payee),
      })),
    [transactions]
  );

  const totalRedactions = useMemo(
    () =>
      transactions.reduce(
        (sum, t, i) => sum + countRedactions(t.payee, redacted[i].payee),
        0
      ),
    [transactions, redacted]
  );

  // Fetch user's categories when the panel opens
  useEffect(() => {
    if (!open || categories.length > 0) return;
    setLoadingCats(true);
    (async () => {
      const { data } = await supabase
        .from("custom_categories")
        .select("name")
        .order("name", { ascending: true });
      setCategories((data ?? []).map((r) => r.name as string));
      setLoadingCats(false);
    })();
  }, [open, categories.length, supabase]);

  // Step 2 → call the API
  const runCategorize = useCallback(async () => {
    setStep("loading");
    setError(null);
    try {
      const res = await fetch("/api/categorize-statement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactions: redacted, categories, institution: inst }),
      });
      const json = await readJsonReply<{ results?: CategorizeResult[]; error?: string }>(res);
      if (!res.ok || json.error) throw new Error(json.error ?? "API error");
      setResults(json.results ?? []);
      setStep("results");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setStep("preview");
    }
  }, [redacted, categories, inst]);

  // Step 3 → apply categories to MoneyApp
  const applyCategories = useCallback(async () => {
    if (results.length === 0) return;
    setApplying(true);
    setError(null);

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setError("Not signed in.");
      setApplying(false);
      return;
    }

    // Look up account name/id by mask so we can insert new loan entries if needed
    let resolvedAccountName: string | null = inst ?? null;
    let resolvedAccountId: string | null = null;
    // A mask is NOT unique — the same physical card can be linked through Plaid
    // twice (two plaid_accounts rows, different uuids). Collect every id for the
    // mask, the way StatementReconcile does, instead of picking one arbitrarily.
    let resolvedAccountIds: string[] = [];
    if (accountMask) {
      const { data: accts } = await supabase
        .from("plaid_accounts")
        .select("id, name, custom_name")
        .eq("mask", accountMask);
      if (accts && accts.length > 0) {
        resolvedAccountName =
          (accts[0].custom_name as string | null) ?? (accts[0].name as string) ?? inst ?? null;
        resolvedAccountId = String(accts[0].id);
        resolvedAccountIds = accts.map((a) => String(a.id));
      }
    }

    // Match each line to an existing row on this card (each row claimed once),
    // or add it — shared with the batch screen (lib/statement-apply.ts).
    const lines = results
      .map((r, i) => ({ date: r.date, payee: r.payee, amount: r.amount, category: edited[i] ?? r.suggestedCategory }))
      .filter((l): l is { date: string; payee: string; amount: number; category: string } =>
        !!l.category && l.category !== "Other" && l.category !== "—");
    const res = await applyStatementCategories(supabase, user.id, lines, {
      name: resolvedAccountName,
      id: resolvedAccountId,
      ids: resolvedAccountIds,
    });
    if (res.failed > 0) {
      setError(`${res.failed} line${res.failed === 1 ? "" : "s"} could not be saved: ${res.firstError}`);
    }

    setAppliedCount(res.updated + res.inserted);
    setInsertedCount(res.inserted);
    setApplying(false);
    setStep("applied");
  }, [results, edited, supabase, accountMask, inst]);

  if (!open) {
    return (
      <div className="px-5 py-4 border-t border-border">
        <button
          onClick={() => setOpen(true)}
          className="w-full px-4 py-2.5 rounded-xl bg-surface hover:bg-surface text-sm font-semibold text-foreground transition-colors"
        >
          Categorize Transactions with AI →
        </button>
      </div>
    );
  }

  return (
    <div className="px-5 py-4 border-t border-border space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold text-muted uppercase tracking-wide">
            Categorize with AI
          </p>
          <p className="text-xs text-faint mt-0.5">
            Private info is stripped before anything is sent
          </p>
        </div>
        <button
          onClick={() => {
            setOpen(false);
            setStep("preview");
            setResults([]);
            setEdited({});
            setError(null);
          }}
          className="text-xs text-faint hover:text-muted"
        >
          Close
        </button>
      </div>

      {error && (
        <div className="px-4 py-3 bg-neg/10 border border-neg/30 rounded-xl text-sm text-neg">
          {error}
        </div>
      )}

      {/* ── Step 1: Redaction preview ── */}
      {step === "preview" && (
        <div className="space-y-3">
          {/* Privacy badge */}
          <div className="flex items-start gap-2 px-4 py-3 bg-pos/10 border border-pos/30 rounded-xl">
            <svg
              className="w-4 h-4 text-pos shrink-0 mt-0.5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
              />
            </svg>
            <div className="text-xs text-pos">
              <p className="font-semibold">Your PDF stayed on this device.</p>
              <p className="mt-0.5 text-pos">
                Only the table below — dates, amounts, and cleaned descriptions —
                will be sent for categorization.
                {totalRedactions > 0 && (
                  <> {totalRedactions} sensitive pattern{totalRedactions !== 1 ? "s" : ""} removed.</>
                )}
              </p>
            </div>
          </div>

          {/* Redacted transaction preview */}
          <div className="rounded-xl border border-border overflow-hidden">
            <div className="px-4 py-2 bg-surface border-b border-border">
              <p className="text-[10px] font-semibold text-faint uppercase tracking-wide">
                What will be sent ({redacted.length} transactions)
              </p>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-border">
              {redacted.map((t, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-3">
                    <span className="text-faint shrink-0 w-16">
                      {fmtDate(t.date)}
                    </span>
                    <span className="text-foreground truncate">{t.payee || "—"}</span>
                  </div>
                  <span
                    className={`font-semibold shrink-0 ml-3 ${
                      t.amount >= 0 ? "text-pos" : "text-foreground"
                    }`}
                  >
                    {t.amount >= 0 ? "+" : "−"}${fmt(Math.abs(t.amount))}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Which bank this statement is from — drives the wrong-lender guard */}
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-border bg-surface">
            <label className="text-xs text-muted shrink-0">Statement is from</label>
            <select
              value={inst ?? ""}
              onChange={(e) => setInst(e.target.value || undefined)}
              className="text-xs font-medium text-foreground bg-transparent border-0 p-0 focus:ring-0 cursor-pointer text-right max-w-[60%]"
            >
              <option value="">Unknown</option>
              {INSTITUTION_NAMES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={runCategorize}
            disabled={loadingCats}
            className="w-full py-2.5 rounded-xl bg-green-600 hover:bg-green-700 disabled:bg-surface disabled:text-faint text-white text-sm font-semibold transition-colors"
          >
            {loadingCats ? "Loading categories…" : "Categorize →"}
          </button>
        </div>
      )}

      {/* ── Step 2: Loading ── */}
      {step === "loading" && (
        <div className="flex flex-col items-center gap-3 py-8">
          <div className="w-8 h-8 border-2 border-border border-t-green-500 rounded-full animate-spin" />
          <p className="text-sm text-muted">Claude is categorizing…</p>
        </div>
      )}

      {/* ── Step 3: Results ── */}
      {step === "results" && results.length > 0 && (
        <div className="space-y-3">
          <p className="text-xs text-muted">
            Review and edit categories, then apply to MoneyApp.
          </p>
          <div className="rounded-xl border border-border overflow-hidden">
            <div className="max-h-96 overflow-y-auto divide-y divide-border">
              {results.map((r, i) => (
                <div
                  key={i}
                  className="grid grid-cols-[56px_1fr_80px] sm:grid-cols-[72px_1fr_100px] items-center gap-2 px-3 py-2.5"
                >
                  <span className="text-xs text-faint">{fmtDate(r.date)}</span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">
                      {r.payee || "—"}
                    </p>
                    <select
                      value={edited[i] ?? r.suggestedCategory}
                      onChange={(e) =>
                        setEdited((prev) => ({ ...prev, [i]: e.target.value }))
                      }
                      className="mt-0.5 w-full text-[11px] text-muted bg-transparent border-0 p-0 focus:ring-0 cursor-pointer"
                    >
                      <option value={r.suggestedCategory}>
                        {r.suggestedCategory}
                      </option>
                      {categories
                        .filter((c) => c !== r.suggestedCategory)
                        .map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <span
                    className={`text-xs font-semibold text-right ${
                      r.amount >= 0 ? "text-pos" : "text-foreground"
                    }`}
                  >
                    {r.amount >= 0 ? "+" : "−"}${fmt(Math.abs(r.amount))}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <button
            onClick={applyCategories}
            disabled={applying}
            className="w-full py-2.5 rounded-xl bg-green-600 hover:bg-green-700 disabled:bg-surface disabled:text-faint text-white text-sm font-semibold transition-colors"
          >
            {applying ? "Applying…" : `Apply to MoneyApp (${results.length} transactions)`}
          </button>
        </div>
      )}

      {/* ── Step 4: Applied ── */}
      {step === "applied" && (
        <div className="px-4 py-4 bg-pos/10 border border-pos/30 rounded-xl text-center space-y-1">
          <p className="text-sm font-semibold text-pos">
            ✓ {appliedCount} transaction{appliedCount !== 1 ? "s" : ""} saved
          </p>
          {insertedCount > 0 && (
            <p className="text-xs text-pos">
              {insertedCount} new entr{insertedCount !== 1 ? "ies" : "y"} added to MoneyApp
              {appliedCount - insertedCount > 0 ? `, ${appliedCount - insertedCount} existing updated` : ""}.
            </p>
          )}
          {appliedCount < results.length && insertedCount === 0 && (
            <p className="text-xs text-pos">
              {results.length - appliedCount} couldn&apos;t be matched — they may not be in MoneyApp yet.
            </p>
          )}
          <button
            onClick={() => {
              setStep("preview");
              setResults([]);
              setEdited({});
            }}
            className="mt-2 text-xs text-pos underline"
          >
            Start over
          </button>
        </div>
      )}
    </div>
  );
}