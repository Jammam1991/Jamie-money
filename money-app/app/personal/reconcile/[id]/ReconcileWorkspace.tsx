"use client";

import { useMemo, useState, useTransition, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  toggleTransactionCleared,
  completePersonalReconciliation,
  deletePersonalReconciliation,
  updatePersonalReconciliationSetup,
  uncheckAllPersonalCleared,
  getLastPersonalClearedBalance,
} from "../actions";

export type Tx = {
  id: string;
  date: string;
  payee: string | null;
  category: string | null;
  amount: number;
  cleared: boolean;
  reviewed: boolean;
  isSplitParent?: boolean;
};

// Cap rendered rows — balance math always covers every transaction.
const RENDER_CAP = 2000;

function fmt2(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Parse "YYYY-MM-DD" without timezone conversion (UTC midnight shifts the day back in Pacific time).
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDate(isoDate: string) {
  const [, m, d] = isoDate.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

export function ReconcileWorkspace({
  reconId,
  account,
  status,
  statementBalance,
  beginningBalance,
  statementStartDate,
  statementEndDate,
  isCredit,
  txs: initialTxs,
}: {
  reconId: string;
  account: string;
  status: string;
  statementBalance: number;
  beginningBalance: number;
  statementStartDate: string | null;
  statementEndDate: string;
  isCredit: boolean;
  txs: Tx[];
}) {
  const router = useRouter();
  const [txs, setTxs] = useState<Tx[]>(initialTxs);
  // Resync the table when the server sends a fresh set — e.g. after changing the
  // statement dates and router.refresh() re-queries the new window. Without this,
  // `txs` keeps its initial useState value and the list looks stale until a full
  // page reload. `initialTxs` is a stable reference between client-side
  // re-renders, so this only fires on an actual server refetch, not on each
  // optimistic toggle.
  // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional prop→state sync on server refetch
  useEffect(() => { setTxs(initialTxs); }, [initialTxs]);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "cleared" | "uncleared">("all");
  const [sort, setSort] = useState<{ col: "date" | "payee" | "amount"; dir: "asc" | "desc" } | null>(null);
  const [editingSetup, setEditingSetup] = useState(false);
  const [isPendingComplete, startCompleteTransition] = useTransition();
  const [isResetting, startResetTransition] = useTransition();
  const readOnly = status === "complete";

  // Column A = money going out (charges on CC / withdrawals from bank).
  // Column B = money coming in (payments on CC / deposits to bank).
  const colALabel = isCredit ? "Charge" : "Withdrawal";
  const colBLabel = isCredit ? "Payment" : "Deposit";

  // Net balance effect of cleared transactions.
  // Credit card: charges (negative amounts) increase what you owe → negate.
  // Bank: deposits (positive amounts) increase balance → use directly.
  const clearedNet = useMemo(
    () => txs.filter((t) => t.cleared).reduce(
      (s, t) => s + (isCredit ? -t.amount : t.amount),
      0
    ),
    [txs, isCredit]
  );

  const clearedColA = useMemo(() => txs.filter((t) => t.cleared && t.amount < 0), [txs]);
  const clearedColB = useMemo(() => txs.filter((t) => t.cleared && t.amount > 0), [txs]);

  // Split column A the same way bank statements do: withdrawals vs. fees,
  // so the KPI card can show "Withdrawals + Fees = Total" matching the statement.
  const clearedColAFees = useMemo(
    () => clearedColA.filter((t) => (t.category ?? "").startsWith("Fees & Charges")),
    [clearedColA]
  );
  const clearedColAWithdrawals = useMemo(
    () => clearedColA.filter((t) => !(t.category ?? "").startsWith("Fees & Charges")),
    [clearedColA]
  );

  const clearedBalance = beginningBalance + clearedNet;
  const diff = statementBalance - clearedBalance;
  const balanced = Math.abs(diff) < 0.005;
  const clearedCount = txs.filter((t) => t.cleared).length;

  function toggleSort(col: "date" | "payee" | "amount") {
    setSort((prev) => {
      if (!prev || prev.col !== col) return { col, dir: "desc" };
      if (prev.dir === "desc") return { col, dir: "asc" };
      return null;
    });
  }

  const visibleTxs = useMemo(() => {
    const filtered = txs.filter((t) =>
      filter === "all" ? true : filter === "cleared" ? t.cleared : !t.cleared
    );
    if (!sort) return filtered;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sort.col === "date") cmp = a.date.localeCompare(b.date);
      else if (sort.col === "payee") cmp = (a.payee ?? "").localeCompare(b.payee ?? "");
      else if (sort.col === "amount") cmp = a.amount - b.amount;
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [txs, filter, sort]);

  const renderedTxs = visibleTxs.length > RENDER_CAP ? visibleTxs.slice(0, RENDER_CAP) : visibleTxs;
  const hiddenCount = visibleTxs.length - renderedTxs.length;

  async function toggle(tx: Tx) {
    if (readOnly) return;
    const next = !tx.cleared;
    setTxs((prev) => prev.map((t) => (t.id === tx.id ? { ...t, cleared: next } : t)));
    setBusy((prev) => new Set([...prev, tx.id]));
    const r = await toggleTransactionCleared(tx.id, next);
    setBusy((prev) => { const s = new Set(prev); s.delete(tx.id); return s; });
    if (!r.ok) {
      setErr(r.message ?? "Failed");
      setTxs((prev) => prev.map((t) => (t.id === tx.id ? { ...t, cleared: !next } : t)));
    }
  }

  return (
    <>
      {err && (
        <div className="bg-neg/10 border border-neg/30 text-neg text-sm rounded-2xl p-3">{err}</div>
      )}

      {/* Editable statement setup */}
      <SetupCard
        // Remount when the saved values change so the edit form re-seeds from
        // fresh server data instead of its stale initial useState.
        key={`${statementStartDate ?? ""}|${statementEndDate}|${statementBalance}|${beginningBalance}`}
        reconId={reconId}
        account={account}
        readOnly={readOnly}
        editing={editingSetup}
        setEditing={setEditingSetup}
        statementStartDate={statementStartDate}
        statementEndDate={statementEndDate}
        statementBalance={statementBalance}
        beginningBalance={beginningBalance}
        onSaved={() => router.refresh()}
        onError={setErr}
      />

      {/* KPI summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <KPI label="Statement balance" value={`$${fmt2(statementBalance)}`} />
        <KPI label="Cleared balance" value={`$${fmt2(clearedBalance)}`} />
        <KPI
          label={`Cleared ${colALabel.toLowerCase()}s (${clearedColA.length})`}
          value={`$${fmt2(clearedColA.reduce((s, t) => s + Math.abs(t.amount), 0))}`}
          tone="rose"
          breakdown={
            clearedColAFees.length > 0
              ? `${colALabel}s $${fmt2(clearedColAWithdrawals.reduce((s, t) => s + Math.abs(t.amount), 0))} + Fees $${fmt2(clearedColAFees.reduce((s, t) => s + Math.abs(t.amount), 0))}`
              : undefined
          }
        />
        <KPI
          label={`Cleared ${colBLabel.toLowerCase()}s (${clearedColB.length})`}
          value={`$${fmt2(clearedColB.reduce((s, t) => s + t.amount, 0))}`}
          tone="emerald"
        />
        <KPI
          label="Difference"
          value={`${diff < 0 ? "-" : ""}$${fmt2(Math.abs(diff))}`}
          tone={balanced ? "emerald" : "amber"}
        />
      </div>

      {/* Status banner + action buttons */}
      <div className={`rounded-2xl border p-4 flex items-center justify-between gap-4 flex-wrap ${
        balanced ? "bg-pos/10 border-pos/30" : "bg-warn/10 border-warn/30"
      }`}>
        <p className="text-sm font-semibold">
          {balanced ? "✓ Balanced — ready to finish" : `Off by $${fmt2(Math.abs(diff))} — keep checking items`}
        </p>
        <div className="flex gap-2">
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                if (!confirm("Discard this reconciliation? Cleared marks will be kept on transactions.")) return;
                startCompleteTransition(async () => {
                  const r = await deletePersonalReconciliation(reconId);
                  if (r.ok) router.push("/personal/reconcile");
                  else setErr(r.message ?? "Delete failed");
                });
              }}
              disabled={isPendingComplete}
              className="px-3 py-1.5 text-sm rounded-md border border-border bg-card text-muted hover:bg-surface disabled:opacity-50"
            >
              Discard
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              disabled={!balanced || isPendingComplete}
              onClick={() => {
                setErr(null);
                startCompleteTransition(async () => {
                  const r = await completePersonalReconciliation(reconId);
                  if (!r.ok) { setErr(r.message ?? "Failed"); return; }
                  const params = new URLSearchParams({
                    account,
                    lastStart: statementStartDate ?? "",
                    lastEnd: statementEndDate,
                    clearedBalance: String(clearedBalance),
                  });
                  router.push(`/personal/reconcile?${params.toString()}`);
                });
              }}
              className="px-4 py-1.5 text-sm rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
            >
              {isPendingComplete ? "Saving…" : "Finish reconciliation"}
            </button>
          )}
          {readOnly && (
            <>
              <span className="text-sm font-semibold text-pos">Locked ✓</span>
              <button
                type="button"
                onClick={() => {
                  if (!confirm("Delete this completed reconciliation?\n\nThis will unlock all the transactions that were cleared in it so you can reconcile again from scratch. The transactions themselves are not changed.")) return;
                  startCompleteTransition(async () => {
                    const r = await deletePersonalReconciliation(reconId);
                    if (r.ok) router.push("/personal/reconcile");
                    else setErr(r.message ?? "Delete failed");
                  });
                }}
                disabled={isPendingComplete}
                className="px-3 py-1.5 text-sm rounded-md border border-neg/40 text-neg hover:bg-neg/10 disabled:opacity-50"
              >
                Delete
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filter tabs + progress */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs">
          {(["all", "uncleared", "cleared"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-3 py-1 rounded-md font-medium capitalize ${
                filter === f ? "bg-surface text-foreground" : "text-muted hover:text-foreground"
              }`}
            >
              {f}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          {!readOnly && clearedCount > 0 && (
            <button
              type="button"
              disabled={isResetting}
              onClick={() => {
                if (!confirm(
                  `Uncheck all ${clearedCount} item${clearedCount === 1 ? "" : "s"} and start fresh?\n\n` +
                  `This removes the checkmarks so you can re-tick each one against your statement. It does not delete or change the transactions.`
                )) return;
                setErr(null);
                startResetTransition(async () => {
                  const r = await uncheckAllPersonalCleared(reconId);
                  if (!r.ok) { setErr(r.message ?? "Could not uncheck."); return; }
                  setTxs((prev) => prev.map((t) => (t.cleared ? { ...t, cleared: false } : t)));
                });
              }}
              className="text-xs font-medium text-muted hover:text-neg underline underline-offset-2 disabled:opacity-50"
            >
              {isResetting ? "Unchecking…" : "Start fresh (uncheck all)"}
            </button>
          )}
          <p className="text-xs text-muted">{clearedCount} of {txs.length} checked off</p>
        </div>
      </div>

      {/* Transaction table */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead className="bg-surface text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="text-left px-4 py-2 font-semibold w-12">✓</th>
              {(["date", "payee"] as const).map((col) => {
                const label = col === "date" ? "Date" : "Payee / Category";
                const active = sort?.col === col;
                return (
                  <th
                    key={col}
                    onClick={() => toggleSort(col)}
                    className={`text-left px-4 py-2 font-semibold cursor-pointer select-none hover:text-foreground ${active ? "text-foreground" : ""}`}
                  >
                    {label}{active ? (sort!.dir === "asc" ? " ↑" : " ↓") : ""}
                  </th>
                );
              })}
              <th className="text-right px-4 py-2 font-semibold">
                <button
                  type="button"
                  onClick={() => toggleSort("amount")}
                  className={`inline-flex items-center gap-1 hover:text-foreground select-none ${sort?.col === "amount" ? "text-foreground" : ""}`}
                >
                  Amount
                  <span className="text-[10px]">{sort?.col === "amount" ? (sort.dir === "desc" ? "↓" : "↑") : "↕"}</span>
                </button>
              </th>
              <th className="text-right px-4 py-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visibleTxs.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-faint">
                  {txs.length === 0 ? "No transactions to reconcile in this date range." : "Nothing matches this filter."}
                </td>
              </tr>
            )}
            {renderedTxs.map((tx) => (
              <tr
                key={tx.id}
                onClick={() => !readOnly && !busy.has(tx.id) && toggle(tx)}
                className={`${tx.cleared ? "bg-pos/10" : "hover:bg-surface"} ${readOnly ? "" : "cursor-pointer"}`}
              >
                <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={tx.cleared}
                    disabled={readOnly || busy.has(tx.id)}
                    onChange={() => toggle(tx)}
                    className="h-5 w-5 text-pos rounded cursor-pointer disabled:cursor-not-allowed"
                  />
                </td>
                <td className="px-4 py-2 text-foreground tabular-nums whitespace-nowrap">
                  {fmtDate(tx.date)}
                </td>
                <td className="px-4 py-2 max-w-md">
                  <div className="flex items-center gap-1.5">
                    <p className="text-foreground truncate font-medium">{tx.payee || "—"}</p>
                    {tx.isSplitParent && (
                      <span className="shrink-0 text-[10px] font-semibold bg-accent/20 text-accent px-1.5 py-0.5 rounded-full">Split</span>
                    )}
                    {!tx.reviewed && (
                      <span title="Not yet reviewed" className="shrink-0 h-1.5 w-1.5 rounded-full bg-warn" />
                    )}
                  </div>
                  <p className="text-xs text-faint truncate">
                    {tx.isSplitParent ? "Split transaction" : (tx.category || "Uncategorized")}
                  </p>
                </td>
                <td className={`px-4 py-2 text-right tabular-nums ${tx.amount < 0 ? "text-neg" : "text-pos"}`}>
                  {tx.amount < 0 ? "-" : "+"}${fmt2(Math.abs(tx.amount))}
                </td>
                <td className="px-4 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                  <Link
                    href={`/personal/transactions?txId=${tx.id}&back=${encodeURIComponent(`/personal/reconcile/${reconId}`)}`}
                    className="text-xs text-muted hover:text-pos"
                  >
                    Edit
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {hiddenCount > 0 && (
        <p className="text-xs text-muted text-center">
          Showing the first {RENDER_CAP.toLocaleString()} of {visibleTxs.length.toLocaleString()} —
          totals above still cover every transaction. Use the <b>Uncleared</b> filter or a tighter
          statement date range to narrow the list.
        </p>
      )}
    </>
  );
}

function SetupCard({
  reconId,
  account,
  readOnly,
  editing,
  setEditing,
  statementStartDate,
  statementEndDate,
  statementBalance,
  beginningBalance,
  onSaved,
  onError,
}: {
  reconId: string;
  account: string;
  readOnly: boolean;
  editing: boolean;
  setEditing: (v: boolean) => void;
  statementStartDate: string | null;
  statementEndDate: string;
  statementBalance: number;
  beginningBalance: number;
  onSaved: () => void;
  onError: (msg: string) => void;
}) {
  const [start, setStart] = useState(statementStartDate ?? "");
  const [end, setEnd] = useState(statementEndDate);
  const [stmtBal, setStmtBal] = useState(String(statementBalance));
  const [beginBal, setBeginBal] = useState(String(beginningBalance));
  const [recompute, setRecompute] = useState(false);
  const [saving, startSave] = useTransition();
  const [fetchingPrev, setFetchingPrev] = useState(false);

  if (!editing) {
    return (
      <div className="bg-card rounded-2xl border border-border shadow-sm px-4 py-3 flex items-center justify-between flex-wrap gap-2">
        <div className="text-xs text-muted flex flex-wrap gap-x-4 gap-y-1">
          <span>Period: <span className="text-foreground">{statementStartDate ? `${statementStartDate} → ${statementEndDate}` : `through ${statementEndDate}`}</span></span>
          <span>Beginning: <span className="text-foreground">${fmt2(beginningBalance)}</span></span>
          <span>Statement: <span className="text-foreground">${fmt2(statementBalance)}</span></span>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-xs font-medium text-accent hover:text-accent"
          >
            Edit dates / balances
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-card rounded-2xl border border-accent/40 shadow-sm p-4 space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className="text-xs text-muted space-y-1">
          <span className="block font-semibold">Start date</span>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)}
            className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-foreground" />
        </label>
        <label className="text-xs text-muted space-y-1">
          <span className="block font-semibold">End date</span>
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)}
            className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-foreground" />
        </label>
        <label className="text-xs text-muted space-y-1">
          <span className="block font-semibold">Beginning balance</span>
          <input type="text" inputMode="decimal" value={beginBal} onChange={(e) => setBeginBal(e.target.value)}
            disabled={recompute}
            className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-foreground disabled:opacity-50" />
          <button
            type="button"
            disabled={recompute || fetchingPrev}
            onClick={async () => {
              setFetchingPrev(true);
              const bal = await getLastPersonalClearedBalance(account);
              setFetchingPrev(false);
              if (bal !== null) setBeginBal(String(bal));
              else onError("No completed reconciliation found for this account.");
            }}
            className="text-[11px] text-accent hover:underline disabled:opacity-40"
          >
            {fetchingPrev ? "Loading…" : "Use previous reconciliation balance"}
          </button>
        </label>
        <label className="text-xs text-muted space-y-1">
          <span className="block font-semibold">Statement balance</span>
          <input type="text" inputMode="decimal" value={stmtBal} onChange={(e) => setStmtBal(e.target.value)}
            className="w-full bg-surface border border-border rounded-md px-2 py-1.5 text-foreground" />
        </label>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted">
        <input type="checkbox" checked={recompute} onChange={(e) => setRecompute(e.target.checked)}
          className="h-3.5 w-3.5" />
        Recompute beginning balance from cleared history (needs a start date)
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => {
            startSave(async () => {
              const r = await updatePersonalReconciliationSetup(reconId, {
                statement_start_date: start || null,
                statement_end_date: end,
                statement_balance: Number(stmtBal.replace(/[$,]/g, "")) || 0,
                beginning_balance: Number(beginBal.replace(/[$,]/g, "")) || 0,
                recomputeBeginning: recompute,
              });
              if (r.ok) {
                setEditing(false);
                onSaved();
              } else {
                onError(r.message ?? "Save failed");
              }
            });
          }}
          className="px-4 py-1.5 text-sm rounded-md bg-accent hover:opacity-90 text-white font-semibold disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="px-3 py-1.5 text-sm rounded-md border border-border bg-card text-muted hover:bg-surface"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function KPI({
  label,
  value,
  tone,
  breakdown,
}: {
  label: string;
  value: string;
  tone?: "emerald" | "rose" | "amber";
  breakdown?: string;
}) {
  const cls =
    tone === "emerald" ? "text-pos" :
    tone === "rose" ? "text-neg" :
    tone === "amber" ? "text-warn" :
    "text-foreground";
  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-0.5">{label}</p>
      <p className={`text-base font-bold ${cls}`}>{value}</p>
      {breakdown && <p className="text-[10px] text-faint mt-0.5">{breakdown}</p>}
    </div>
  );
}
