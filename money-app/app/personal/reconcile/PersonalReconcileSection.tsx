"use client";

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { StartPersonalReconciliationForm } from "./StartPersonalReconciliationForm";
import { PersonalReconcileHistory } from "./PersonalReconcileHistory";
import type { AccountCategory } from "@/lib/account-category";

type Recon = {
  id: string;
  account: string;
  statement_end_date: string;
  statement_balance: number;
  cleared_balance: number;
  status: string;
  method: string;
  completed_at: string | null;
};

type Account = { id: string; name: string; label: string; category: AccountCategory };

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

export function PersonalReconcileSection({
  accounts,
  recons,
  initialAccount,
  anchorStart,
  anchorEnd,
  anchorClearedBalance,
}: {
  accounts: Account[];
  recons: Recon[];
  initialAccount?: string;
  anchorStart?: string | null;
  anchorEnd?: string | null;
  anchorClearedBalance?: number | null;
}) {
  const router = useRouter();
  const [selectedYear, setSelectedYear] = useState(() => new Date().getFullYear());
  const [sortByMostReconciled, setSortByMostReconciled] = useState(false);
  // Default the "Start a new reconciliation" account picker. `initialAccount`
  // (passed via ?account= after finishing a reconciliation) takes priority so
  // the next statement for that same account is ready to go immediately;
  // otherwise fall back to the most recently reconciled account overall.
  // `recons` arrives ordered by statement_end_date desc, so the first
  // complete row is the most recent one.
  const [preselect, setPreselect] = useState(
    () => initialAccount || recons.find((r) => r.status === "complete")?.account || ""
  );
  // Only meaningful right after finishing a reconciliation (came in via
  // ?lastStart=&lastEnd=). Cleared out if the user manually picks a
  // different month cell, so it doesn't get reused for the wrong period.
  const [anchor, setAnchor] = useState(
    () => (anchorStart || anchorEnd) ? { start: anchorStart ?? null, end: anchorEnd ?? null, clearedBalance: anchorClearedBalance ?? null } : null
  );
  const formRef = useRef<HTMLDivElement>(null);

  // Finish → redirect navigates to this SAME route with new search params —
  // the component doesn't remount, so the useState initializers above only
  // fire once. Re-sync on every actual change to initialAccount/anchor* so
  // each finish correctly updates the picker instead of freezing on
  // whatever was true the first time this page loaded.
  useEffect(() => {
    if (!initialAccount) return;
    setPreselect(initialAccount);
    setAnchor((anchorStart || anchorEnd) ? { start: anchorStart ?? null, end: anchorEnd ?? null, clearedBalance: anchorClearedBalance ?? null } : null);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }, [initialAccount, anchorStart, anchorEnd, anchorClearedBalance]);

  // Rename state (inline edit in the Account column).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  // Map the stored reconciliation account (plaid `name`) to the current
  // canonical label so the History list shows the SAME name as this grid.
  const nameToLabel: Record<string, string> = {};
  const nameToCategory: Record<string, AccountCategory> = {};
  for (const a of accounts) {
    nameToLabel[a.name] = a.label;
    nameToCategory[a.name] = a.category;
  }

  const done = new Set<string>();
  const autoDone = new Set<string>();
  for (const r of recons) {
    if (r.status !== "complete") continue;
    const d = new Date(r.statement_end_date + "T12:00:00");
    const key = `${r.account}-${d.getFullYear()}-${d.getMonth()}`;
    done.add(key);
    if (r.method === "auto") autoDone.add(key);
  }

  // Hide months that haven't happened yet — nothing to show there.
  const visibleMonths = MONTHS.map((_, i) => i).filter(
    (i) => !(selectedYear === currentYear && i > currentMonth)
  );

  const reconciledCounts = new Map<string, number>();
  for (const acct of accounts) {
    let count = 0;
    for (const i of visibleMonths) {
      if (done.has(`${acct.name}-${selectedYear}-${i}`)) count++;
    }
    reconciledCounts.set(acct.name, count);
  }
  const sortedAccounts = sortByMostReconciled
    ? [...accounts].sort((a, b) => (reconciledCounts.get(b.name) ?? 0) - (reconciledCounts.get(a.name) ?? 0))
    : accounts;

  const handleCellClick = (accountName: string) => {
    setPreselect(accountName);
    setAnchor(null);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const startEdit = (acct: Account) => {
    setEditingId(acct.id);
    setDraftName(acct.label);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftName("");
  };

  const saveEdit = async (acct: Account) => {
    const next = draftName.trim();
    if (next === acct.label) { cancelEdit(); return; }
    setSavingId(acct.id);
    try {
      const res = await fetch("/api/accounts/rename", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: acct.id, name: next }),
      });
      if (!res.ok) throw new Error("rename failed");
      cancelEdit();
      router.refresh();
    } catch {
      // Leave the row in edit mode so the user can retry.
    } finally {
      setSavingId(null);
    }
  };

  return (
    <>
      {/* Start new reconciliation form */}
      <div ref={formRef}>
        <StartPersonalReconciliationForm
          accounts={accounts}
          defaultAccount={preselect}
          anchor={anchor}
        />
      </div>

      {/* Account Reconciliation Status grid */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Account Reconciliation Status</h2>
            <p className="text-xs text-muted mt-0.5">Click any month cell to start reconciling that account</p>
            <div className="flex items-center gap-3 mt-1.5 text-[11px] text-faint">
              <span className="inline-flex items-center gap-1">
                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-pos/15">
                  <svg className="w-2.5 h-2.5 text-pos" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </span>
                Reconciled
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-flex items-center justify-center w-4 h-4">
                  <svg className="w-3 h-3 text-pos" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                </span>
                Reconciled for you (Claude)
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setSortByMostReconciled((v) => !v)}
              className={`text-xs font-medium px-2.5 py-1.5 rounded-lg transition-colors ${
                sortByMostReconciled
                  ? "bg-accent/15 text-accent"
                  : "bg-surface text-muted hover:text-foreground hover:bg-border"
              }`}
            >
              Most reconciled
            </button>
            <button
              onClick={() => setSelectedYear(y => y - 1)}
              className="w-7 h-7 flex items-center justify-center rounded-lg bg-surface hover:bg-border transition-colors text-muted hover:text-foreground"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <span className="text-sm font-semibold text-foreground w-12 text-center">{selectedYear}</span>
            <button
              onClick={() => setSelectedYear(y => y + 1)}
              disabled={selectedYear >= currentYear}
              className="w-7 h-7 flex items-center justify-center rounded-lg bg-surface hover:bg-border transition-colors text-muted hover:text-foreground disabled:opacity-30 disabled:cursor-not-allowed"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        </div>
        <div className="overflow-auto max-h-[70vh]">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-border bg-surface">
                <th className="px-4 py-2.5 text-left font-medium text-muted sticky left-0 top-0 bg-surface z-30 min-w-[180px]">Account</th>
                {visibleMonths.map((i) => (
                  <th
                    key={MONTHS[i]}
                    className={`px-2 py-2.5 text-center font-medium w-12 sticky top-0 bg-surface z-20 ${
                      selectedYear === currentYear && i === currentMonth ? "text-foreground" : "text-muted"
                    }`}
                  >
                    {MONTHS[i]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sortedAccounts.map((acct) => (
                <tr key={acct.name} className="group transition-colors hover:bg-surface/60">
                  <td className="px-4 py-2.5 sticky left-0 z-10 bg-card">
                    {editingId === acct.id ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          autoFocus
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveEdit(acct);
                            if (e.key === "Escape") cancelEdit();
                          }}
                          disabled={savingId === acct.id}
                          className="w-40 px-2 py-1 text-xs border border-accent rounded-md bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-accent"
                        />
                        <button
                          onClick={() => saveEdit(acct)}
                          disabled={savingId === acct.id}
                          title="Save name"
                          className="text-pos hover:opacity-80 disabled:opacity-40"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                          </svg>
                        </button>
                        <button
                          onClick={cancelEdit}
                          disabled={savingId === acct.id}
                          title="Cancel"
                          className="text-muted hover:text-foreground disabled:opacity-40"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleCellClick(acct.name)}
                          className="text-left font-medium text-xs leading-tight text-foreground hover:text-accent transition-colors"
                        >
                          {acct.label}
                        </button>
                        <button
                          onClick={() => startEdit(acct)}
                          title="Rename account"
                          className="opacity-0 group-hover:opacity-100 transition-opacity text-faint hover:text-accent shrink-0"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                      </div>
                    )}
                  </td>
                  {visibleMonths.map((monthIdx) => {
                    const m = MONTHS[monthIdx];
                    const key = `${acct.name}-${selectedYear}-${monthIdx}`;
                    const isDone = done.has(key);
                    const isAuto = autoDone.has(key);
                    return (
                      <td key={m} className="px-1 py-2.5 text-center">
                        {isDone ? (
                          isAuto ? (
                            <button
                              onClick={() => handleCellClick(acct.name)}
                              title={`${acct.label} — ${m} ${selectedYear} reconciled for you by Claude — worth a spot-check`}
                              className="inline-flex items-center justify-center w-7 h-7 rounded-full hover:bg-surface transition-colors mx-auto"
                            >
                              {/* No filled circle background — distinguishes an auto-reconciled month from one Chris ticked off himself */}
                              <svg className="w-4 h-4 text-pos" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                              </svg>
                            </button>
                          ) : (
                          <button
                            onClick={() => handleCellClick(acct.name)}
                            title={`${acct.label} — ${m} ${selectedYear} reconciled`}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-pos/15 hover:bg-pos/25 transition-colors mx-auto"
                          >
                            <svg className="w-3.5 h-3.5 text-pos" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          </button>
                          )
                        ) : (
                          <button
                            onClick={() => handleCellClick(acct.name)}
                            title={`Reconcile ${acct.label} for ${m} ${selectedYear}`}
                            className="inline-flex items-center justify-center w-7 h-7 rounded-full hover:bg-surface transition-colors mx-auto text-faint hover:text-muted"
                          >
                            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <circle cx="12" cy="12" r="9" />
                            </svg>
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* History */}
      <PersonalReconcileHistory recons={recons} nameToLabel={nameToLabel} nameToCategory={nameToCategory} />
    </>
  );
}
