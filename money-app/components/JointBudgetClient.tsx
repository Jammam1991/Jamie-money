"use client";

import { useState, useRef } from "react";
import { BudgetSortBar, useBudgetSort } from "./BudgetSortBar";
import { sortBudgetRows } from "@/lib/budget-sort";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { CategoryTx } from "./BudgetClient";

export type JointBudgetRow = {
  category: string;
  chrisBudgeted: number;
  chrisActual: number;
  jamieBudgeted: number;
  jamieActual: number;
  chrisHasEntry: boolean;
  jamieHasEntry: boolean;
};

type Props = {
  rows: JointBudgetRow[];
  allCategories: string[];
  monthLabel: string;
  monthKey: string;
  categoryTxs: Record<string, CategoryTx[]>;
};

function fmt(n: number) {
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
}

function fmtExact(n: number) {
  return "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function MiniBar({ actual, budgeted, color }: { actual: number; budgeted: number; color: "indigo" | "violet" }) {
  if (budgeted <= 0) return <div className="w-full h-0.5 bg-surface rounded-full" />;
  const pct = Math.min((actual / budgeted) * 100, 100);
  const over = Math.round(actual * 100) > Math.round(budgeted * 100);
  const cls = over ? "bg-rose-500" : pct >= 100 ? "bg-amber-400" : color === "indigo" ? "bg-indigo-400" : "bg-violet-400";
  return (
    <div className="w-full h-0.5 bg-surface rounded-full overflow-hidden">
      <div className={`h-0.5 rounded-full transition-all ${cls}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

function EditableBudgetCell({
  value,
  scope,
  category,
  onSaved,
}: {
  value: number;
  scope: "chris" | "jamie";
  category: string;
  onSaved: (category: string, scope: "chris" | "jamie", amount: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [inputVal, setInputVal] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const amount = parseFloat(inputVal.replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(amount) || amount < 0) {
      setEditing(false);
      return;
    }
    setSaving(true);
    await fetch("/api/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category, monthly_amount: amount }),
    });
    setSaving(false);
    onSaved(category, scope, amount);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="text-right w-20">
        <input
          type="number"
          min="0"
          step="10"
          value={inputVal}
          onChange={(e) => setInputVal(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setEditing(false);
          }}
          className="w-20 text-right text-sm border border-accent/30 rounded px-1.5 py-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
          autoFocus
          disabled={saving}
        />
      </div>
    );
  }

  return (
    <div className="text-right w-20">
      <button
        onClick={() => { setEditing(true); setInputVal(String(value || "")); }}
        className="text-sm font-medium text-muted hover:text-accent transition-colors tabular-nums w-full text-right"
        title="Click to edit"
      >
        {value > 0 ? fmt(value) : <span className="text-faint">Set</span>}
      </button>
    </div>
  );
}

function ChrisActualCell({ row, txs }: { row: JointBudgetRow; txs: CategoryTx[] }) {
  const [hovered, setHovered] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const over = row.chrisBudgeted > 0 && Math.round(row.chrisActual * 100) > Math.round(row.chrisBudgeted * 100);

  function onEnter() {
    if (timer.current) clearTimeout(timer.current);
    setHovered(true);
  }
  function onLeave() {
    timer.current = setTimeout(() => setHovered(false), 150);
  }

  return (
    <div
      className="relative text-right w-20"
      onMouseEnter={txs.length > 0 ? onEnter : undefined}
      onMouseLeave={txs.length > 0 ? onLeave : undefined}
    >
      <span className={`text-sm tabular-nums font-medium ${over ? "text-neg" : "text-foreground"}`}>
        {fmt(row.chrisActual)}
      </span>
      {hovered && txs.length > 0 && (
        <div
          className="absolute z-50 right-0 bottom-full mb-1 w-64 bg-card border border-border rounded-xl shadow-xl overflow-hidden"
          onMouseEnter={onEnter}
          onMouseLeave={onLeave}
        >
          <div className="px-3 py-2 bg-surface border-b border-border flex items-baseline justify-between gap-2">
            <p className="text-xs font-semibold text-foreground truncate">{row.category}</p>
            <p className="text-[10px] text-faint shrink-0">{txs.length} tx{txs.length !== 1 ? "s" : ""}</p>
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-border">
            {txs.slice(0, 10).map((tx, i) => (
              <div key={i} className="flex items-baseline justify-between gap-2 px-3 py-1.5">
                <div className="min-w-0">
                  <p className="text-xs text-foreground truncate">{tx.payee || "—"}</p>
                  <p className="text-[10px] text-faint">{fmtDate(tx.date)}</p>
                </div>
                <span className={`text-xs font-medium tabular-nums shrink-0 ${tx.amount >= 0 ? "text-pos" : "text-foreground"}`}>
                  {tx.amount >= 0 ? "+" : "−"}{fmtExact(tx.amount)}
                </span>
              </div>
            ))}
          </div>
          <div className="px-3 py-2 bg-surface border-t border-border flex justify-between">
            <span className="text-xs text-muted">Total</span>
            <span className="text-xs font-semibold tabular-nums">{fmt(row.chrisActual)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// Inline transaction list — the iOS-friendly, tap-to-reveal alternative to the
// desktop hover popover (which gets clipped on touch devices).
function InlineJointTxList({ txs, monthKey, category }: { txs: CategoryTx[]; monthKey: string; category: string }) {
  if (txs.length === 0) {
    return (
      <div className="px-4 py-3 text-xs text-faint bg-surface/60 border-t border-border">
        No transactions this month.
      </div>
    );
  }
  const allUrl = `/personal/transactions?month=${monthKey}&category=${encodeURIComponent(category)}`;
  return (
    <div className="bg-surface/60 border-t border-border divide-y divide-border">
      {txs.slice(0, 20).map((tx, i) => (
        <Link
          key={i}
          href={`/personal/transactions?txId=${tx.id}`}
          className="flex items-center justify-between gap-2 px-4 py-2 hover:bg-surface transition-colors"
        >
          <div className="min-w-0">
            <p className="text-xs text-foreground truncate">{tx.payee || "—"}</p>
            <p className="text-[10px] text-faint">{fmtDate(tx.date)}</p>
          </div>
          <span className={`text-xs font-medium tabular-nums shrink-0 ${tx.amount >= 0 ? "text-pos" : "text-foreground"}`}>
            {tx.amount >= 0 ? "+" : "−"}{fmtExact(tx.amount)}
          </span>
        </Link>
      ))}
      {txs.length > 20 && (
        <Link href={allUrl} className="block px-4 py-1.5 text-[10px] text-accent text-center hover:bg-surface transition-colors">
          +{txs.length - 20} more · view all →
        </Link>
      )}
    </div>
  );
}

function JointRow({
  row,
  txs,
  onSaved,
  monthKey,
  isExpanded,
  onToggle,
}: {
  row: JointBudgetRow;
  txs: CategoryTx[];
  onSaved: (category: string, scope: "chris" | "jamie", amount: number) => void;
  monthKey: string;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  const combinedActual = row.chrisActual + row.jamieActual;
  const combinedBudgeted = row.chrisBudgeted + row.jamieBudgeted;
  const combinedOver = combinedBudgeted > 0 && combinedActual > combinedBudgeted;
  const chrisOver = row.chrisBudgeted > 0 && Math.round(row.chrisActual * 100) > Math.round(row.chrisBudgeted * 100);

  return (
    <div
      className="cursor-pointer"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a, button, input, select")) return;
        onToggle();
      }}
    >
      {/* ───────── MOBILE LAYOUT (Option A) ─────────
          Combined budget is the primary number; spent/left is a small caption.
          Tap to expand per-person editors + transactions. */}
      <div className="sm:hidden px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-medium text-foreground truncate min-w-0">{row.category}</span>
          <div className="shrink-0 flex items-center gap-1.5">
            <span className="text-base font-semibold tabular-nums text-foreground">{combinedBudgeted > 0 ? fmt(combinedBudgeted) : "—"}</span>
            <svg className={`w-3.5 h-3.5 text-faint transition-transform ${isExpanded ? "rotate-180" : ""}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 4l4 4 4-4" />
            </svg>
          </div>
        </div>
        <div className="flex gap-1.5 mt-1.5">
          <div className="flex-1"><MiniBar actual={row.chrisActual} budgeted={row.chrisBudgeted} color="indigo" /></div>
          <div className="flex-1"><MiniBar actual={row.jamieActual} budgeted={row.jamieBudgeted} color="violet" /></div>
        </div>
        <p className="text-[11px] text-faint mt-1 tabular-nums truncate">
          {combinedActual > 0 ? `${fmt(combinedActual)} spent` : "Nothing spent"}
          {combinedBudgeted > 0 && (
            <span className={combinedOver ? "text-neg" : ""}>
              {" · "}{combinedOver ? `${fmt(combinedActual - combinedBudgeted)} over` : `${fmt(combinedBudgeted - combinedActual)} left`}
            </span>
          )}
        </p>

        {isExpanded && (
          <div className="mt-3 pt-3 border-t border-border space-y-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="w-12 shrink-0 text-[10px] font-bold uppercase tracking-wider text-accent">Chris</span>
              <span className="flex items-center gap-1">
                <span className="text-[10px] text-faint uppercase tracking-wider font-semibold">Bgt</span>
                <EditableBudgetCell value={row.chrisBudgeted} scope="chris" category={row.category} onSaved={onSaved} />
              </span>
              <span className="flex items-center gap-1 ml-auto">
                <span className="text-[10px] text-faint uppercase tracking-wider font-semibold">Spent</span>
                <span className={`tabular-nums font-medium ${chrisOver ? "text-neg" : "text-foreground"}`}>{fmt(row.chrisActual)}</span>
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="w-12 shrink-0 text-[10px] font-bold uppercase tracking-wider text-violet-700">Jamie</span>
              <span className="flex items-center gap-1">
                <span className="text-[10px] text-faint uppercase tracking-wider font-semibold">Bgt</span>
                <EditableBudgetCell value={row.jamieBudgeted} scope="jamie" category={row.category} onSaved={onSaved} />
              </span>
              <span className="flex items-center gap-1 ml-auto">
                <span className="text-[10px] text-faint uppercase tracking-wider font-semibold">Spent</span>
                <span className="tabular-nums font-medium text-muted">{row.jamieActual > 0 ? fmt(row.jamieActual) : "—"}</span>
              </span>
            </div>
          </div>
        )}
      </div>

      {/* ───────── DESKTOP LAYOUT ───────── */}
      <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto_auto_auto] items-center gap-3 px-4 py-2.5">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground truncate">{row.category}</p>
          <div className="flex gap-1.5 mt-0.5">
            <div className="flex-1">
              <MiniBar actual={row.chrisActual} budgeted={row.chrisBudgeted} color="indigo" />
            </div>
            <div className="flex-1">
              <MiniBar actual={row.jamieActual} budgeted={row.jamieBudgeted} color="violet" />
            </div>
          </div>
        </div>

        <EditableBudgetCell value={row.chrisBudgeted} scope="chris" category={row.category} onSaved={onSaved} />
        <ChrisActualCell row={row} txs={txs} />
        <EditableBudgetCell value={row.jamieBudgeted} scope="jamie" category={row.category} onSaved={onSaved} />

        <div className="text-right w-20">
          <span className="text-sm tabular-nums font-medium text-faint">
            {row.jamieActual > 0 ? fmt(row.jamieActual) : "—"}
          </span>
        </div>

        <div className="text-right w-20">
          <span className={`text-sm tabular-nums font-semibold ${combinedOver ? "text-neg" : "text-foreground"}`}>
            {combinedActual > 0 ? fmt(combinedActual) : "—"}
          </span>
        </div>
      </div>

      {isExpanded && <InlineJointTxList txs={txs} monthKey={monthKey} category={row.category} />}
    </div>
  );
}

export function JointBudgetClient({ rows: initialRows, allCategories, monthLabel, monthKey, categoryTxs }: Props) {
  const router = useRouter();
  const [rows, setRows] = useState<JointBudgetRow[]>(initialRows);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const { sortKey, changeSort } = useBudgetSort();
  const shownRows = sortBudgetRows(rows, sortKey, (r) => ({
    name: r.category,
    budgeted: r.chrisBudgeted + r.jamieBudgeted,
    actual: r.chrisActual + r.jamieActual,
  }));
  const [showAdd, setShowAdd] = useState(false);

  function toggleExpand(cat: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }

  const [addCat, setAddCat] = useState("");
  const [addAmount, setAddAmount] = useState("");
  const [addScope, setAddScope] = useState<"chris" | "jamie">("chris");
  const [adding, setAdding] = useState(false);

  const chrisTotal = rows.reduce((s, r) => s + r.chrisBudgeted, 0);
  const chrisActual = rows.reduce((s, r) => s + r.chrisActual, 0);
  const jamieTotal = rows.reduce((s, r) => s + r.jamieBudgeted, 0);
  const jamieActual = rows.reduce((s, r) => s + r.jamieActual, 0);

  function handleSaved(category: string, scope: "chris" | "jamie", amount: number) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.category !== category) return r;
        if (scope === "chris") return { ...r, chrisBudgeted: amount, chrisHasEntry: true };
        return { ...r, jamieBudgeted: amount, jamieHasEntry: true };
      })
    );
    router.refresh();
  }

  const unbudgetedForScope = allCategories.filter((c) => {
    const row = rows.find((r) => r.category === c);
    if (!row) return true;
    return addScope === "chris" ? !row.chrisHasEntry : !row.jamieHasEntry;
  });

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!addCat || !addAmount) return;
    const amount = parseFloat(addAmount);
    if (!Number.isFinite(amount) || amount < 0) return;
    setAdding(true);
    const res = await fetch("/api/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: addScope, category: addCat, monthly_amount: amount }),
    });
    setAdding(false);
    if (res.ok) {
      setRows((prev) => {
        const existing = prev.find((r) => r.category === addCat);
        if (existing) {
          return prev.map((r) => {
            if (r.category !== addCat) return r;
            if (addScope === "chris") return { ...r, chrisBudgeted: amount, chrisHasEntry: true };
            return { ...r, jamieBudgeted: amount, jamieHasEntry: true };
          });
        }
        return [
          ...prev,
          {
            category: addCat,
            chrisBudgeted: addScope === "chris" ? amount : 0,
            chrisActual: 0,
            jamieBudgeted: addScope === "jamie" ? amount : 0,
            jamieActual: 0,
            chrisHasEntry: addScope === "chris",
            jamieHasEntry: addScope === "jamie",
          },
        ].sort((a, b) => (b.chrisActual + b.jamieActual) - (a.chrisActual + a.jamieActual));
      });
      setAddCat("");
      setAddAmount("");
      setShowAdd(false);
      router.refresh();
    }
  }

  return (
    <div className="space-y-4">
      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-card rounded-xl border border-border shadow-sm p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-accent mb-2">Chris</p>
          <div className="flex gap-5">
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Budget</p>
              <p className="text-xl font-bold text-foreground tabular-nums">{fmt(chrisTotal)}</p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Spent</p>
              <p className={`text-xl font-bold tabular-nums ${chrisActual > chrisTotal && chrisTotal > 0 ? "text-neg" : "text-foreground"}`}>
                {fmt(chrisActual)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Left</p>
              <p className={`text-xl font-bold tabular-nums ${chrisTotal === 0 ? "text-faint" : chrisTotal - chrisActual < 0 ? "text-neg" : "text-pos"}`}>
                {chrisTotal === 0 ? "—" : fmt(chrisTotal - chrisActual)}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-card rounded-xl border border-border shadow-sm p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-violet-700 mb-2">Jamie</p>
          <div className="flex gap-5">
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Budget</p>
              <p className="text-xl font-bold text-foreground tabular-nums">{fmt(jamieTotal)}</p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Spent</p>
              <p className={`text-xl font-bold tabular-nums ${jamieActual > jamieTotal && jamieTotal > 0 ? "text-neg" : "text-foreground"}`}>
                {fmt(jamieActual)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Left</p>
              <p className={`text-xl font-bold tabular-nums ${jamieTotal === 0 ? "text-faint" : jamieTotal - jamieActual < 0 ? "text-neg" : "text-pos"}`}>
                {jamieTotal === 0 ? "—" : fmt(jamieTotal - jamieActual)}
              </p>
            </div>
          </div>
        </div>

        <div className="bg-card rounded-xl border border-border shadow-sm p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted mb-2">Combined</p>
          <div className="flex gap-5">
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Budget</p>
              <p className="text-xl font-bold text-foreground tabular-nums">{fmt(chrisTotal + jamieTotal)}</p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Spent</p>
              <p className={`text-xl font-bold tabular-nums ${chrisActual + jamieActual > chrisTotal + jamieTotal && chrisTotal + jamieTotal > 0 ? "text-neg" : "text-foreground"}`}>
                {fmt(chrisActual + jamieActual)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase text-faint">Left</p>
              <p className={`text-xl font-bold tabular-nums ${chrisTotal + jamieTotal === 0 ? "text-faint" : (chrisTotal + jamieTotal) - (chrisActual + jamieActual) < 0 ? "text-neg" : "text-pos"}`}>
                {chrisTotal + jamieTotal === 0 ? "—" : fmt((chrisTotal + jamieTotal) - (chrisActual + jamieActual))}
              </p>
            </div>
          </div>
        </div>
      </div>

      {rows.length > 0 && (
        <BudgetSortBar value={sortKey} onChange={changeSort} customLabel="Default" />
      )}

      {/* Category table */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-visible">
        <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto_auto_auto] gap-3 px-4 py-2.5 bg-surface border-b border-border rounded-t-2xl">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-faint">Category</p>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-accent text-right w-20">Chris ✎</p>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-accent text-right w-20">Actual</p>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-violet-700 text-right w-20">Jamie ✎</p>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-violet-700 text-right w-20">Actual</p>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted text-right w-20">Total</p>
        </div>

        {rows.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm text-muted">No budgets for {monthLabel}.</p>
            <p className="text-xs text-faint mt-1">Add a category below to get started.</p>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {shownRows.map((row) => (
              <JointRow
                key={row.category}
                row={row}
                txs={categoryTxs[row.category] ?? []}
                onSaved={handleSaved}
                monthKey={monthKey}
                isExpanded={expanded.has(row.category)}
                onToggle={() => toggleExpand(row.category)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Add budget */}
      <div>
        {showAdd ? (
          <form onSubmit={handleAdd} className="bg-card rounded-xl border border-border shadow-sm p-4 space-y-3">
            <p className="text-sm font-semibold text-foreground">Add budget category</p>
            <div className="flex gap-3 flex-wrap items-center">
              <div className="flex rounded-lg overflow-hidden border border-border">
                <button
                  type="button"
                  onClick={() => setAddScope("chris")}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors ${addScope === "chris" ? "bg-indigo-600 text-white" : "bg-card text-muted hover:bg-surface"}`}
                >
                  Chris
                </button>
                <button
                  type="button"
                  onClick={() => setAddScope("jamie")}
                  className={`px-3 py-1.5 text-sm font-medium transition-colors ${addScope === "jamie" ? "bg-violet-600 text-white" : "bg-card text-muted hover:bg-surface"}`}
                >
                  Jamie
                </button>
              </div>
              <select
                value={addCat}
                onChange={(e) => setAddCat(e.target.value)}
                className="flex-1 min-w-0 text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                required
              >
                <option value="">Select category…</option>
                {unbudgetedForScope.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint text-sm">$</span>
                <input
                  type="number"
                  min="0"
                  step="10"
                  value={addAmount}
                  onChange={(e) => setAddAmount(e.target.value)}
                  placeholder="0"
                  className="w-28 text-sm border border-border rounded-lg pl-7 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                  required
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={adding}
                className="px-4 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors disabled:opacity-50"
              >
                {adding ? "Saving…" : "Add"}
              </button>
              <button
                type="button"
                onClick={() => { setShowAdd(false); setAddCat(""); setAddAmount(""); }}
                className="px-4 py-2 text-sm font-medium text-muted hover:text-foreground transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            onClick={() => setShowAdd(true)}
            className="flex items-center gap-2 text-sm font-medium text-accent hover:text-accent transition-colors"
          >
            <span className="text-lg leading-none font-bold">+</span>
            Add budget category
          </button>
        )}
      </div>
    </div>
  );
}