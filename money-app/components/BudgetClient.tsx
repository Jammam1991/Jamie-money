"use client";

import { useState, useRef, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { MobileBudgetEditor } from "./MobileBudgetEditor";
import { setExcluded } from "@/app/personal/transactions/actions";
import { groupRowsBySection, swapSectionOrder, type BudgetSectionRow } from "@/lib/budget-sections";
import { SectionPicker, SectionHeaderBar, AddSectionForm } from "./BudgetSectionControls";
import { BudgetSortBar, useBudgetSort } from "./BudgetSortBar";
import { sortBudgetRows } from "@/lib/budget-sort";

export type BudgetSection = "income" | "fixed" | "variable" | "debt";

export type BudgetRow = {
  category: string;
  budgeted: number;
  actual: number;
  hasEntry: boolean;
  section?: BudgetSection;
  // User-created custom section (folder) this category is grouped into —
  // purely visual, independent of the waterfall `section` above.
  sectionId?: string | null;
  // Present when a transaction with this category has been marked recurring.
  // Surfaces a "Confirm" CTA so the user can promote it into the budget in
  // one click using the rule's monthly-equivalent amount.
  recurringSuggestion?: { amount: number; payee: string; cadence: string };
};

export type CategoryTx = {
  id: string;
  date: string;
  payee: string | null;
  amount: number;
};

type Props = {
  rows: BudgetRow[];
  scope: string | null;
  allCategories: string[];
  monthLabel: string;
  isGlobal: boolean;
  monthKey: string;
  transactionsPath: string | null;
  transactionsUsage?: string;
  categoryTxs: Record<string, CategoryTx[]>;
  sortOrders?: Record<string, number>;
  suggestions?: Record<string, number>;
  showSections?: boolean;
  sections?: BudgetSectionRow[];
  /** Chris view only: whether the sidebar's red Budget badge was already cleared today. */
  badgeReviewedToday?: boolean;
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

// Quick "this will be refunded / it's an error" exclude. Excluding sets
// exclusion=true, which the budget query filters out (it only sums
// exclusion=false rows), so the transaction drops out of the actual/spent
// total immediately. router.refresh() re-runs the budget server component so
// the row's actual + the header tiles recompute; excludedIds hides the row in
// the meantime for snappy feedback. Reversible from the Transactions page.
function useTxExcluder() {
  const router = useRouter();
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);

  async function exclude(id: string) {
    if (busyId) return;
    setBusyId(id);
    const { error } = await setExcluded(id, true);
    setBusyId(null);
    if (error) {
      alert("Couldn't exclude this transaction. Please try again.");
      return;
    }
    setExcludedIds((prev) => new Set(prev).add(id));
    router.refresh();
  }

  return { excludedIds, busyId, exclude };
}

function ExcludeButton({
  id,
  busy,
  onExclude,
}: {
  id: string;
  busy: boolean;
  onExclude: (id: string) => void;
}) {
  return (
    <button
      type="button"
      aria-label="Exclude this transaction from the budget (e.g. a refund or error)"
      disabled={busy}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onExclude(id); }}
      className="shrink-0 text-faint hover:text-neg transition-colors disabled:opacity-40 p-0.5 -m-0.5"
    >
      {busy ? (
        <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M8 1.5a6.5 6.5 0 1 0 6.5 6.5" strokeLinecap="round" />
        </svg>
      ) : (
        <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" />
          <path d="M3.6 3.6l8.8 8.8" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
}

function ProgressBar({ actual, budgeted }: { actual: number; budgeted: number }) {
  if (budgeted <= 0) return <div className="w-full h-1 bg-surface rounded-full mt-1" />;
  const pct = Math.min((actual / budgeted) * 100, 100);
  const over = Math.round(actual * 100) > Math.round(budgeted * 100);
  return (
    <div className="w-full h-1 bg-surface rounded-full mt-1 overflow-hidden">
      <div
        className={`h-1 rounded-full transition-all ${over ? "bg-rose-500" : pct >= 100 ? "bg-amber-400" : "bg-emerald-500"}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function RecurringBadge() {
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[9px] sm:text-[10px] font-semibold uppercase tracking-wide text-accent bg-accent/10 border border-accent/30 rounded px-1 py-px shrink-0"
      title="A recurring transaction maps to this category"
    >
      <svg className="w-2 h-2" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
        <path d="M8 0a8 8 0 100 16A8 8 0 008 0zm.75 4v4.25L11 9.5l-.5.87-3-1.62V4h1.25z" />
      </svg>
      Recurring
    </span>
  );
}

function CategoryCell({ category, actual, budgeted, txUrl, recurring, sectionPicker }: { category: string; actual: number; budgeted: number; txUrl?: string | null; recurring?: boolean; sectionPicker?: ReactNode }) {
  const titleNode = txUrl ? (
    <Link
      href={txUrl}
      className="text-xs sm:text-lg font-medium text-foreground truncate hover:underline underline-offset-2"
      title={category}
    >
      {category}
    </Link>
  ) : (
    <span className="text-xs sm:text-lg font-medium text-foreground truncate" title={category}>
      {category}
    </span>
  );
  return (
    <div className="min-w-0 relative">
      <div className="flex items-center gap-1.5 min-w-0">
        {titleNode}
        {recurring && <RecurringBadge />}
        {sectionPicker}
      </div>
      <ProgressBar actual={actual} budgeted={budgeted} />
    </div>
  );
}

function TxPopover({
  category,
  txs,
  actual,
  txUrl,
  transactionsPath,
  onEnter,
  onLeave,
}: {
  category: string;
  txs: CategoryTx[];
  actual: number;
  txUrl: string | null;
  transactionsPath: string | null;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const { excludedIds, busyId, exclude } = useTxExcluder();
  const visible = txs.filter((t) => !excludedIds.has(t.id));
  return (
    <div
      className="absolute z-50 right-0 bottom-full mb-1 w-72 bg-card border border-border rounded-xl shadow-xl overflow-hidden"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
    >
      <div className="px-3 py-2 bg-surface border-b border-border flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-foreground truncate">{category}</p>
        <p className="text-[10px] text-faint shrink-0">
          {visible.length} transaction{visible.length !== 1 ? "s" : ""}
        </p>
      </div>

      <div className="max-h-52 overflow-y-auto divide-y divide-border">
        {visible.slice(0, 12).map((tx, i) => {
          const href = transactionsPath ? `${transactionsPath}?txId=${tx.id}` : null;
          const inner = (
            <>
              <div className="min-w-0">
                <p className="text-xs text-foreground truncate">{tx.payee || "—"}</p>
                <p className="text-[10px] text-faint">{fmtDate(tx.date)}</p>
              </div>
              <span className={`text-xs font-medium tabular-nums shrink-0 ${tx.amount >= 0 ? "text-pos" : "text-foreground"}`}>
                {tx.amount >= 0 ? "+" : "−"}{fmtExact(tx.amount)}
              </span>
            </>
          );
          return (
            <div key={i} className="flex items-center gap-2 px-3 py-1.5 hover:bg-surface transition-colors">
              {href ? (
                <Link href={href} className="flex items-baseline justify-between gap-2 min-w-0 flex-1">
                  {inner}
                </Link>
              ) : (
                <div className="flex items-baseline justify-between gap-2 min-w-0 flex-1">{inner}</div>
              )}
              <ExcludeButton id={tx.id} busy={busyId === tx.id} onExclude={exclude} />
            </div>
          );
        })}
        {visible.length > 12 && (
          <div className="px-3 py-1.5 text-[10px] text-faint text-center">
            +{visible.length - 12} more
          </div>
        )}
      </div>

      <div className="px-3 py-2 bg-surface border-t border-border flex items-center justify-between">
        <span className="text-xs text-muted font-medium">Total spent</span>
        <span className="text-xs font-semibold text-foreground tabular-nums">{fmt(actual)}</span>
      </div>

      {txUrl && (
        <Link
          href={txUrl}
          className="block px-3 py-2 text-center text-xs font-semibold text-accent hover:bg-accent/10 border-t border-border transition-colors"
        >
          View all transactions →
        </Link>
      )}
    </div>
  );
}

function InlineTxList({
  txs,
  transactionsPath,
}: {
  txs: CategoryTx[];
  transactionsPath: string | null;
}) {
  const { excludedIds, busyId, exclude } = useTxExcluder();
  const visible = txs.filter((t) => !excludedIds.has(t.id));
  if (visible.length === 0) {
    return (
      <div className="px-4 sm:px-6 py-3 text-xs text-faint bg-surface/60 border-t border-border">
        No transactions this month.
      </div>
    );
  }
  return (
    <div className="bg-surface/60 border-t border-border divide-y divide-border">
      {visible.map((tx, i) => {
        const href = transactionsPath ? `${transactionsPath}?txId=${tx.id}` : null;
        const inner = (
          <>
            <div className="min-w-0">
              <p className="text-xs text-foreground truncate">{tx.payee || "—"}</p>
              <p className="text-[10px] text-faint">{fmtDate(tx.date)}</p>
            </div>
            <span className={`text-xs font-medium tabular-nums shrink-0 ${tx.amount >= 0 ? "text-pos" : "text-foreground"}`}>
              {tx.amount >= 0 ? "+" : "−"}{fmtExact(tx.amount)}
            </span>
          </>
        );
        return (
          <div key={i} className="flex items-center gap-3 px-4 sm:px-6 py-2 hover:bg-surface transition-colors">
            {href ? (
              <Link href={href} className="flex items-center justify-between gap-2 min-w-0 flex-1">
                {inner}
              </Link>
            ) : (
              <div className="flex items-center justify-between gap-2 min-w-0 flex-1">{inner}</div>
            )}
            <ExcludeButton id={tx.id} busy={busyId === tx.id} onExclude={exclude} />
          </div>
        );
      })}
    </div>
  );
}

function ActualCell({
  row,
  txs,
  txUrl,
  transactionsPath,
  over,
  pct,
}: {
  row: BudgetRow;
  txs: CategoryTx[];
  txUrl: string | null;
  transactionsPath: string | null;
  over: boolean;
  pct: number | null;
}) {
  const [hovered, setHovered] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function onEnter() {
    if (timer.current) clearTimeout(timer.current);
    setHovered(true);
  }
  function onLeave() {
    timer.current = setTimeout(() => setHovered(false), 150);
  }

  const hasTxs = txs.length > 0;

  return (
    <div
      className="relative text-right"
      onMouseEnter={hasTxs ? onEnter : undefined}
      onMouseLeave={hasTxs ? onLeave : undefined}
    >
      {txUrl ? (
        <Link href={txUrl} className={`text-xs sm:text-xl tabular-nums font-medium hover:underline underline-offset-2 ${over ? "text-neg" : "text-foreground"}`}>
          {fmt(row.actual)}
        </Link>
      ) : (
        <span className={`text-xs sm:text-xl tabular-nums font-medium ${over ? "text-neg" : "text-foreground"}`}>
          {fmt(row.actual)}
        </span>
      )}
      {hovered && hasTxs && (
        <TxPopover
          category={row.category}
          txs={txs}
          actual={row.actual}
          txUrl={txUrl}
          transactionsPath={transactionsPath}
          onEnter={onEnter}
          onLeave={onLeave}
        />
      )}
    </div>
  );
}

// ─── Drag handle icon ──────────────────────────────────────────────────
function DragHandle() {
  return (
    <svg className="w-3 h-4 text-faint group-hover:text-faint transition-colors flex-shrink-0" viewBox="0 0 8 16" fill="currentColor">
      <circle cx="2" cy="4" r="1.2" />
      <circle cx="6" cy="4" r="1.2" />
      <circle cx="2" cy="8" r="1.2" />
      <circle cx="6" cy="8" r="1.2" />
      <circle cx="2" cy="12" r="1.2" />
      <circle cx="6" cy="12" r="1.2" />
    </svg>
  );
}

function BudgetEditRow({
  row,
  scope,
  txs,
  txUrl,
  transactionsPath,
  onSaved,
  onDeleted,
  suggestion,
  isExpanded = false,
  sections = [],
  onSectionAssigned,
}: {
  row: BudgetRow;
  scope: string;
  txs: CategoryTx[];
  txUrl: string | null;
  transactionsPath: string | null;
  onSaved: (category: string, amount: number) => void;
  onDeleted: (category: string) => void;
  suggestion?: number;
  isExpanded?: boolean;
  sections?: BudgetSectionRow[];
  onSectionAssigned?: (category: string, sectionId: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(row.budgeted));
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const remaining = Math.round((row.budgeted - row.actual) * 100) / 100;
  const over = row.budgeted > 0 && Math.round(row.actual * 100) > Math.round(row.budgeted * 100);
  const pct = row.budgeted > 0 ? Math.round((row.actual / row.budgeted) * 100) : null;
  const isIncomeRow = row.section === "income";

  async function save() {
    const amount = parseFloat(value.replace(/[^0-9.]/g, ""));
    if (!Number.isFinite(amount) || amount < 0) {
      setValue(String(row.budgeted));
      setEditing(false);
      return;
    }
    setSaving(true);
    const res = await fetch("/api/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category: row.category, monthly_amount: amount }),
    });
    setSaving(false);
    if (res.ok) {
      onSaved(row.category, amount);
    } else {
      setValue(String(row.budgeted)); // revert on error
      alert("Failed to save budget. Please try again.");
    }
    setEditing(false);
  }

  async function deleteBudget() {
    const res = await fetch("/api/budget", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category: row.category }),
    });
    if (res.ok) {
      onDeleted(row.category);
    } else {
      alert("Failed to delete budget. Please try again.");
    }
  }

  async function assignSection(sectionId: string | null) {
    const res = await fetch("/api/budget/assign-section", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category: row.category, section_id: sectionId }),
    });
    if (res.ok) onSectionAssigned?.(row.category, sectionId);
    else alert("Failed to move category. Please try again.");
  }

  async function applySuggestion(amount: number) {
    setSaving(true);
    const res = await fetch("/api/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category: row.category, monthly_amount: amount }),
    });
    setSaving(false);
    if (res.ok) {
      onSaved(row.category, amount);
    } else {
      alert("Failed to apply suggestion. Please try again.");
    }
  }

  return (
    <>
      {/* ───────── MOBILE LAYOUT (Option A) ─────────
          The budget amount is the primary number; spent/left is a small
          caption. Tap the row to expand the editor + inline transactions. */}
      <div className="sm:hidden px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0 flex items-center gap-1.5">
            {txUrl ? (
              <Link href={txUrl} onClick={(e) => e.stopPropagation()} className="text-sm font-medium text-foreground truncate hover:underline underline-offset-2">
                {row.category}
              </Link>
            ) : (
              <span className="text-sm font-medium text-foreground truncate">{row.category}</span>
            )}
            {row.recurringSuggestion && <RecurringBadge />}
          </div>
          <div className="shrink-0 flex items-center gap-1.5">
            <span className={`text-base font-semibold tabular-nums ${isIncomeRow ? "text-pos" : "text-foreground"}`}>
              {row.budgeted > 0 ? fmt(row.budgeted) : isIncomeRow ? fmt(row.actual) : "—"}
            </span>
            <svg className={`w-3.5 h-3.5 text-faint transition-transform ${isExpanded ? "rotate-180" : ""}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 4l4 4 4-4" />
            </svg>
          </div>
        </div>
        <ProgressBar actual={row.actual} budgeted={row.budgeted} />
        {isIncomeRow ? (
          <p className="text-[11px] text-faint mt-1 tabular-nums truncate">{fmt(row.actual)} received{row.budgeted > 0 ? ` of ${fmt(row.budgeted)} expected` : ""}</p>
        ) : (
          <p className="text-[11px] text-faint mt-1 tabular-nums truncate">
            {fmt(row.actual)} spent
            {row.budgeted > 0 && (
              <span className={over ? "text-neg" : ""}>
                {" · "}{over ? `${fmt(Math.abs(remaining))} over` : `${fmt(remaining)} left`}
              </span>
            )}
          </p>
        )}

        {isExpanded && (
          <div className="mt-3 pt-3 border-t border-border flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px]">
            <span className="flex items-center gap-1.5">
              <span className="text-faint uppercase tracking-wider font-semibold text-[10px]">Budget</span>
              {editing ? (
                <input
                  ref={inputRef}
                  type="number" min="0" step="10"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onBlur={save}
                  onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { setValue(String(row.budgeted)); setEditing(false); } }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-24 text-right tabular-nums border border-accent/30 rounded px-1.5 py-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                  autoFocus disabled={saving}
                />
              ) : (
                <button
                  onClick={(e) => { e.stopPropagation(); setEditing(true); setValue(String(row.budgeted || "")); }}
                  className={`tabular-nums font-medium underline decoration-dotted underline-offset-2 hover:text-accent ${row.budgeted > 0 ? "text-muted" : "text-accent"}`}
                  title="Tap to edit the monthly budget"
                >
                  {row.budgeted > 0 ? fmt(row.budgeted) : "Set"}
                </button>
              )}
            </span>

            <span className="flex items-center gap-1.5">
              <span className="text-faint uppercase tracking-wider font-semibold text-[10px]">Spent</span>
              <span className={`tabular-nums font-medium ${over ? "text-neg" : "text-foreground"}`}>{fmt(row.actual)}</span>
            </span>

            <span className="flex items-center gap-1.5">
              <span className="text-faint uppercase tracking-wider font-semibold text-[10px]">Left</span>
              <span className={`tabular-nums font-semibold ${row.budgeted === 0 ? "text-faint" : over ? "text-neg" : "text-pos"}`}>
                {row.budgeted === 0 ? "—" : (remaining >= 0 ? "+" : "") + fmt(remaining)}
              </span>
            </span>

            {!row.hasEntry && row.recurringSuggestion && row.recurringSuggestion.amount > 0 ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); applySuggestion(Math.round(row.recurringSuggestion!.amount)); }}
                disabled={saving}
                className="text-[11px] font-semibold text-pos bg-pos/10 border border-pos/30 rounded px-2 py-0.5 disabled:opacity-50"
              >
                Confirm {fmt(Math.round(row.recurringSuggestion.amount))}/mo
              </button>
            ) : !row.hasEntry && suggestion && suggestion > 0 ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); applySuggestion(suggestion); }}
                disabled={saving}
                className="text-[11px] font-semibold text-accent bg-accent/10 border border-accent/30 rounded px-2 py-0.5 disabled:opacity-50"
              >
                Use ~{fmt(suggestion)}/mo avg
              </button>
            ) : null}

            {row.hasEntry && sections.length > 0 && (
              <span className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                <span className="text-faint uppercase tracking-wider font-semibold text-[10px]">Section</span>
                <SectionPicker sectionId={row.sectionId} sections={sections} onAssign={assignSection} />
              </span>
            )}

            {row.hasEntry && (
              <button
                onClick={(e) => { e.stopPropagation(); deleteBudget(); }}
                className="ml-auto text-faint hover:text-neg transition-colors font-medium"
              >
                Remove
              </button>
            )}
          </div>
        )}
      </div>

      {/* ───────── DESKTOP LAYOUT ───────── */}
      <div className="hidden sm:grid sm:grid-cols-[1.5rem_1fr_8rem_7rem_1.5rem_7rem] items-center gap-3 pl-1 pr-4 py-3">
      {/* Drag handle */}
      <div className="flex items-center justify-center cursor-grab active:cursor-grabbing">
        <DragHandle />
      </div>

      <CategoryCell
        category={row.category}
        actual={row.actual}
        budgeted={row.budgeted}
        txUrl={txUrl}
        recurring={!!row.recurringSuggestion}
        sectionPicker={row.hasEntry ? <SectionPicker sectionId={row.sectionId} sections={sections} onAssign={assignSection} /> : undefined}
      />

      <div className="text-right">
        {editing ? (
          <input
            ref={inputRef}
            type="number"
            min="0"
            step="10"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") { setValue(String(row.budgeted)); setEditing(false); }
            }}
            className="w-full text-right text-xs sm:text-xl border border-accent/30 rounded px-1 py-0.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
            autoFocus
            disabled={saving}
          />
        ) : (
          <>
            <button
              onClick={() => { setEditing(true); setValue(String(row.budgeted || "")); }}
              className={`text-xs sm:text-xl font-medium hover:text-accent transition-colors tabular-nums w-full text-right cursor-pointer group/edit ${row.budgeted > 0 ? "text-muted" : "text-faint"}`}
              title="Click to edit"
            >
              {row.budgeted > 0 ? (
                <span className="inline-flex items-center justify-end gap-1">
                  {fmt(row.budgeted)}
                  <svg className="w-3 h-3 opacity-0 group-hover/edit:opacity-40 transition-opacity" viewBox="0 0 16 16" fill="currentColor"><path d="M12.146.146a.5.5 0 0 1 .708 0l3 3a.5.5 0 0 1 0 .708l-10 10a.5.5 0 0 1-.168.11l-5 2a.5.5 0 0 1-.65-.65l2-5a.5.5 0 0 1 .11-.168l10-10z"/></svg>
                </span>
              ) : "Set"}
            </button>
            {!row.hasEntry && row.recurringSuggestion && row.recurringSuggestion.amount > 0 ? (
              <button
                type="button"
                onClick={() => applySuggestion(Math.round(row.recurringSuggestion!.amount))}
                disabled={saving}
                className="inline-flex items-center justify-end gap-1 text-[10px] sm:text-[11px] font-semibold text-pos bg-pos/10 hover:bg-pos/10 border border-pos/30 rounded px-1.5 py-0.5 mt-0.5 w-auto float-right disabled:opacity-50"
                title={`Confirm ${fmt(Math.round(row.recurringSuggestion.amount))}/mo as this category's budget (recurring · ${row.recurringSuggestion.cadence})`}
              >
                Confirm {fmt(Math.round(row.recurringSuggestion.amount))}
              </button>
            ) : !row.hasEntry && suggestion && suggestion > 0 ? (
              <button
                type="button"
                onClick={() => applySuggestion(suggestion)}
                disabled={saving}
                className="hidden sm:block text-[10px] font-semibold text-accent hover:text-accent hover:underline mt-0.5 w-full text-right disabled:opacity-50"
                title="3-month average — click to apply"
              >
                ~{fmt(suggestion)}/mo avg
              </button>
            ) : null}
          </>
        )}
      </div>

      <ActualCell row={row} txs={txs} txUrl={txUrl} transactionsPath={transactionsPath} over={over} pct={pct} />

      <div className="flex items-center justify-center">
        {row.hasEntry && (
          <button
            onClick={deleteBudget}
            className="text-faint hover:text-neg transition-colors leading-none"
            title="Remove budget"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M2 4h12M5 4V2h6v2M6 7v5M10 7v5M3 4l1 9h8l1-9"/>
            </svg>
          </button>
        )}
      </div>

      <div className="text-right">
        <span className={`text-xs sm:text-xl tabular-nums font-semibold ${
          row.budgeted === 0 ? "text-faint" : over ? "text-neg" : "text-pos"
        }`}>
          {row.budgeted === 0 ? "—" : (remaining >= 0 ? "+" : "") + fmt(remaining)}
        </span>
      </div>
      </div>
    </>
  );
}

function ReadOnlyRow({
  row,
  txs,
  txUrl,
  transactionsPath,
  isExpanded = false,
}: {
  row: BudgetRow;
  txs: CategoryTx[];
  txUrl: string | null;
  transactionsPath: string | null;
  isExpanded?: boolean;
}) {
  const remaining = Math.round((row.budgeted - row.actual) * 100) / 100;
  const over = row.budgeted > 0 && Math.round(row.actual * 100) > Math.round(row.budgeted * 100);
  const pct = row.budgeted > 0 ? Math.round((row.actual / row.budgeted) * 100) : null;
  const isIncomeRow = row.section === "income";

  return (
    <>
      {/* ───────── MOBILE LAYOUT (Option A) ───────── */}
      <div className="sm:hidden px-3 py-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0 flex items-center gap-1.5">
            {txUrl ? (
              <Link href={txUrl} onClick={(e) => e.stopPropagation()} className="text-sm font-medium text-foreground truncate hover:underline underline-offset-2">
                {row.category}
              </Link>
            ) : (
              <span className="text-sm font-medium text-foreground truncate">{row.category}</span>
            )}
            {row.recurringSuggestion && <RecurringBadge />}
          </div>
          <div className="shrink-0 flex items-center gap-1.5">
            <span className={`text-base font-semibold tabular-nums ${isIncomeRow ? "text-pos" : "text-foreground"}`}>
              {row.budgeted > 0 ? fmt(row.budgeted) : isIncomeRow ? fmt(row.actual) : "—"}
            </span>
            <svg className={`w-3.5 h-3.5 text-faint transition-transform ${isExpanded ? "rotate-180" : ""}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 4l4 4 4-4" />
            </svg>
          </div>
        </div>
        <ProgressBar actual={row.actual} budgeted={row.budgeted} />
        {isIncomeRow ? (
          <p className="text-[11px] text-faint mt-1 tabular-nums truncate">{fmt(row.actual)} received{row.budgeted > 0 ? ` of ${fmt(row.budgeted)} expected` : ""}</p>
        ) : (
          <p className="text-[11px] text-faint mt-1 tabular-nums truncate">
            {fmt(row.actual)} spent
            {row.budgeted > 0 && (
              <span className={over ? "text-neg" : ""}>
                {" · "}{over ? `${fmt(Math.abs(remaining))} over` : `${fmt(remaining)} left`}
              </span>
            )}
          </p>
        )}
      </div>

      {/* ───────── DESKTOP LAYOUT ───────── */}
      <div className="hidden sm:grid sm:grid-cols-[1fr_8rem_7rem_1.5rem_7rem] items-center gap-3 px-4 py-3">
        <CategoryCell category={row.category} actual={row.actual} budgeted={row.budgeted} txUrl={txUrl} recurring={!!row.recurringSuggestion} />
        <div className="text-right text-xl font-medium text-muted tabular-nums">
          {row.budgeted > 0 ? fmt(row.budgeted) : <span className="text-faint">—</span>}
        </div>
        <ActualCell row={row} txs={txs} txUrl={txUrl} transactionsPath={transactionsPath} over={over} pct={pct} />
        <div />
        <div className={`text-right text-xl tabular-nums font-semibold ${
          row.budgeted === 0 ? "text-faint" : over ? "text-neg" : "text-pos"
        }`}>
          {row.budgeted === 0 ? "—" : (remaining >= 0 ? "+" : "") + fmt(remaining)}
        </div>
      </div>
    </>
  );
}

const SECTION_ORDER: BudgetSection[] = ["income", "fixed", "variable", "debt"];
const SECTION_LABELS: Record<BudgetSection, string> = {
  income: "Income",
  fixed: "Fixed Expenses",
  variable: "Variable Expenses",
  debt: "Loans & Credit Cards",
};
// Income adds to the running total; every expense section subtracts.
const SECTION_SIGN: Record<BudgetSection, 1 | -1> = { income: 1, fixed: -1, variable: -1, debt: -1 };
const SUBTOTAL_LABELS: Record<BudgetSection, string> = {
  income: "Income",
  fixed: "After fixed",
  variable: "After variable",
  debt: "Net (after loans & cards)",
};

export function BudgetClient({
  rows: initialRows,
  scope,
  allCategories,
  monthLabel,
  isGlobal,
  monthKey,
  transactionsPath,
  transactionsUsage,
  categoryTxs,
  sortOrders: initialSortOrders = {},
  suggestions,
  showSections = false,
  sections: initialSections = [],
  badgeReviewedToday = false,
}: Props) {
  const router = useRouter();
  const [addCat, setAddCat] = useState("");
  const [addAmount, setAddAmount] = useState("");
  const [adding, setAdding] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [sortOrders, setSortOrders] = useState<Record<string, number>>(initialSortOrders);
  const [rows, setRows] = useState<BudgetRow[]>(() => sortedRows(initialRows, initialSortOrders, showSections));
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set());
  const [editMode, setEditMode] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Set<BudgetSection>>(new Set());
  const [sections, setSections] = useState<BudgetSectionRow[]>(initialSections);
  // View-only sort (Name / Amount / Over / Under). Dragging only makes sense
  // in "My order", so it is switched off while another sort is showing.
  const { sortKey, changeSort } = useBudgetSort();
  const canDrag = sortKey === "custom";
  const [reviewedToday, setReviewedToday] = useState(badgeReviewedToday);
  const [reviewing, setReviewing] = useState(false);

  // Clears the sidebar's red Budget badge for the rest of today. A category
  // that goes over later today still brings it back.
  async function markReviewed() {
    setReviewing(true);
    try {
      const res = await fetch("/api/money-alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ badge: "budget" }),
      });
      if (!res.ok) throw new Error(await res.text());
      setReviewedToday(true);
      window.dispatchEvent(new Event("money-alerts:refresh"));
    } catch {
      alert("Couldn't save that. Please try again.");
    } finally {
      setReviewing(false);
    }
  }

  async function addSection(name: string) {
    if (!scope) return;
    const res = await fetch("/api/budget/sections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, name }),
    });
    if (res.ok) {
      const { section } = await res.json();
      setSections((prev) => [...prev, { id: section.id, name: section.name, sortOrder: section.sort_order }]);
    } else {
      alert("Failed to add section. Please try again.");
    }
  }

  async function renameSection(id: string, name: string) {
    if (!scope) return;
    const res = await fetch("/api/budget/sections", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, id, name }),
    });
    if (res.ok) setSections((prev) => prev.map((s) => s.id === id ? { ...s, name } : s));
    else alert("Failed to rename section. Please try again.");
  }

  async function moveSection(id: string, dir: -1 | 1) {
    if (!scope) return;
    const swap = swapSectionOrder(sections, id, dir);
    if (!swap) return;
    setSections((prev) => {
      const bySort = new Map(swap.map((s) => [s.id, s.sort_order]));
      return prev.map((s) => bySort.has(s.id) ? { ...s, sortOrder: bySort.get(s.id)! } : s);
    });
    fetch("/api/budget/sections", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, orders: swap }),
    });
  }

  async function deleteSection(id: string) {
    if (!scope) return;
    const res = await fetch("/api/budget/sections", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, id }),
    });
    if (res.ok) {
      setSections((prev) => prev.filter((s) => s.id !== id));
      setRows((prev) => prev.map((r) => r.sectionId === id ? { ...r, sectionId: null } : r));
    } else {
      alert("Failed to remove section. Please try again.");
    }
  }

  function onSectionAssigned(category: string, sectionId: string | null) {
    setRows((prev) => prev.map((r) => r.category === category ? { ...r, sectionId } : r));
  }

  function toggleExpand(cat: string) {
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }

  function toggleSection(section: BudgetSection) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });
  }

  // "+" toggles all sections at once: if any are open, collapse everything;
  // otherwise expand everything.
  const anySectionOpen = SECTION_ORDER.some((s) => !collapsedSections.has(s));
  function toggleAllSections() {
    setCollapsedSections(anySectionOpen ? new Set(SECTION_ORDER) : new Set());
  }

  function sortedRows(rowList: BudgetRow[], orders: Record<string, number>, withSections = false): BudgetRow[] {
    const hasCustomOrder = Object.keys(orders).length > 0;
    if (withSections) {
      return [...rowList].sort((a, b) => {
        const aS = SECTION_ORDER.indexOf(a.section ?? "variable");
        const bS = SECTION_ORDER.indexOf(b.section ?? "variable");
        if (aS !== bS) return aS - bS;
        if (hasCustomOrder) {
          const aO = orders[a.category];
          const bO = orders[b.category];
          if (aO !== undefined && bO !== undefined) return aO - bO;
          if (aO !== undefined) return -1;
          if (bO !== undefined) return 1;
        }
        const aOver = a.budgeted > 0 && a.actual > a.budgeted;
        const bOver = b.budgeted > 0 && b.actual > b.budgeted;
        if (aOver !== bOver) return bOver ? 1 : -1;
        return b.actual - a.actual;
      });
    }
    if (hasCustomOrder) {
      return [...rowList].sort((a, b) => {
        const aO = orders[a.category];
        const bO = orders[b.category];
        if (aO !== undefined && bO !== undefined) return aO - bO;
        if (aO !== undefined) return -1;
        if (bO !== undefined) return 1;
        return b.actual - a.actual;
      });
    }
    return [...rowList].sort((a, b) => {
      const aOver = a.budgeted > 0 && a.actual > a.budgeted;
      const bOver = b.budgeted > 0 && b.actual > b.budgeted;
      if (aOver !== bOver) return bOver ? 1 : -1;
      return b.actual - a.actual;
    });
  }

  async function handleDrop(draggedCat: string, targetCat: string) {
    const cats = rows.map((r) => r.category);
    const fromIdx = cats.indexOf(draggedCat);
    const toIdx = cats.indexOf(targetCat);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

    const newOrder = [...cats];
    newOrder.splice(fromIdx, 1);
    newOrder.splice(toIdx, 0, draggedCat);

    const orders = newOrder.map((cat, i) => ({ category: cat, sort_order: i }));
    const newSortOrders: Record<string, number> = {};
    for (const { category, sort_order } of orders) newSortOrders[category] = sort_order;

    setSortOrders(newSortOrders);
    setRows((prev) => sortedRows(prev, newSortOrders, showSections));

    if (scope) {
      fetch("/api/budget", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope, orders }),
      });
    }
  }

  // The Budgeted / Spent / Remaining cards are about spending. An income row's
  // `actual` is money RECEIVED (the page sets it to the category's net inflow),
  // so leave income rows out. Before, November 2026's $67,249 severance and
  // other deposits showed as $68,797 of "Spent" on top of $8,946 real spending.
  // Bringing in more than an income target isn't "over budget" either.
  const spendRows = rows.filter((r) => r.section !== "income");
  const totalBudgeted = spendRows.reduce((s, r) => s + r.budgeted, 0);
  const totalActual = spendRows.reduce((s, r) => s + r.actual, 0);
  const totalRemaining = totalBudgeted - totalActual;
  const budgetedCount = spendRows.filter((r) => r.budgeted > 0).length;
  const overCount = spendRows.filter((r) => r.budgeted > 0 && r.actual > r.budgeted).length;

  function buildTxUrl(cat?: string) {
    if (!transactionsPath) return null;
    const params = new URLSearchParams({ month: monthKey });
    if (cat) params.set("category", cat);
    if (transactionsUsage) params.set("usage", transactionsUsage);
    return `${transactionsPath}?${params.toString()}`;
  }

  const allTxUrl = buildTxUrl();

  function handleSaved(category: string, amount: number) {
    setRows((prev) =>
      prev.map((r) => r.category === category ? { ...r, budgeted: amount, hasEntry: true } : r)
    );
    router.refresh();
  }

  function handleDeleted(category: string) {
    setRows((prev) =>
      prev.map((r) => r.category === category ? { ...r, budgeted: 0, hasEntry: false } : r)
    );
    router.refresh();
  }

  // ── Edit-mode handlers (mobile "Edit" button → MobileBudgetEditor) ──────
  async function editorSaveAmount(category: string, amount: number) {
    const res = await fetch("/api/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category, monthly_amount: amount }),
    });
    if (res.ok) handleSaved(category, amount);
    else alert("Failed to save budget. Please try again.");
  }

  async function editorRemove(category: string) {
    const res = await fetch("/api/budget", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category }),
    });
    if (res.ok) handleDeleted(category);
    else alert("Failed to remove budget. Please try again.");
  }

  async function editorRename(oldName: string, newName: string) {
    const res = await fetch("/api/budget/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, oldName, newName }),
    });
    if (res.ok) {
      setRows((prev) => prev.map((r) => r.category === oldName ? { ...r, category: newName } : r));
      setSortOrders((prev) => {
        if (prev[oldName] === undefined) return prev;
        const next = { ...prev };
        next[newName] = next[oldName]!;
        delete next[oldName];
        return next;
      });
      router.refresh();
    } else {
      const j = await res.json().catch(() => ({}));
      alert(j.error || "Failed to rename category. Please try again.");
    }
  }

  function editorReorder(orderedCategories: string[]) {
    const orders = orderedCategories.map((cat, i) => ({ category: cat, sort_order: i }));
    const newSortOrders: Record<string, number> = {};
    for (const { category, sort_order } of orders) newSortOrders[category] = sort_order;
    setSortOrders(newSortOrders);
    // Reflect the exact dragged order immediately (flat, ignoring sections).
    setRows((prev) => {
      const byCat = new Map(prev.map((r) => [r.category, r]));
      return orderedCategories.map((c) => byCat.get(c)!).filter(Boolean);
    });
    if (scope) {
      fetch("/api/budget", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope, orders }),
      });
    }
  }

  async function editorAdd(category: string, amount: number) {
    if (!scope) return;
    const res = await fetch("/api/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category, monthly_amount: amount }),
    });
    if (res.ok) {
      setRows((prev) => {
        const existing = prev.find((r) => r.category === category);
        if (existing) return prev.map((r) => r.category === category ? { ...r, budgeted: amount, hasEntry: true } : r);
        return sortedRows([...prev, { category, budgeted: amount, actual: 0, hasEntry: true }], sortOrders, showSections);
      });
      router.refresh();
    } else {
      alert("Failed to add budget. Please try again.");
    }
  }

  async function editorAssignSection(category: string, sectionId: string | null) {
    if (!scope) return;
    const res = await fetch("/api/budget/assign-section", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category, section_id: sectionId }),
    });
    if (res.ok) onSectionAssigned(category, sectionId);
    else alert("Failed to move category. Please try again.");
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!addCat || !addAmount || !scope) return;
    const amount = parseFloat(addAmount);
    if (!Number.isFinite(amount) || amount < 0) return;
    setAdding(true);
    const res = await fetch("/api/budget", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope, category: addCat, monthly_amount: amount }),
    });
    setAdding(false);
    if (res.ok) {
      setRows((prev) => {
        const existing = prev.find((r) => r.category === addCat);
        if (existing) {
          return prev.map((r) => r.category === addCat ? { ...r, budgeted: amount, hasEntry: true } : r);
        }
        const newRow: BudgetRow = { category: addCat, budgeted: amount, actual: 0, hasEntry: true };
        return sortedRows([...prev, newRow], sortOrders, showSections);
      });
      setAddCat("");
      setAddAmount("");
      setShowAdd(false);
      router.refresh();
    }
  }

  async function handleAutoFill() {
    if (!scope || !suggestions) return;
    const toFill = rows.filter((r) => !r.hasEntry && (suggestions[r.category] ?? 0) > 0);
    if (toFill.length === 0) return;
    await Promise.all(
      toFill.map((r) =>
        fetch("/api/budget", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope, category: r.category, monthly_amount: suggestions[r.category] }),
        })
      )
    );
    setRows((prev) =>
      prev.map((r) =>
        !r.hasEntry && (suggestions?.[r.category] ?? 0) > 0
          ? { ...r, budgeted: suggestions[r.category]!, hasEntry: true }
          : r
      )
    );
    router.refresh();
  }

  const autoFillCount = !isGlobal && scope && suggestions
    ? rows.filter((r) => !r.hasEntry && (suggestions[r.category] ?? 0) > 0).length
    : 0;

  const unbudgeted = allCategories.filter((c) => !rows.find((r) => r.category === c && r.hasEntry));

  const orderedSections = [...sections].sort((a, b) => a.sortOrder - b.sortOrder);

  function renderRow(row: BudgetRow) {
    const txs = categoryTxs[row.category] ?? [];
    const txUrl = buildTxUrl(row.category);
    const isExpanded = expandedCats.has(row.category);
    return (
      <div
        key={row.category}
        className="border-b border-border last:border-b-0 cursor-pointer"
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a, button, input, select")) return;
          toggleExpand(row.category);
        }}
      >
        {isGlobal || !scope ? (
          <ReadOnlyRow row={row} txs={txs} txUrl={txUrl} transactionsPath={transactionsPath} isExpanded={isExpanded} />
        ) : (
          <div
            draggable={canDrag}
            className={`group transition-colors ${dragging === row.category ? "opacity-30 bg-surface" : ""} ${dragOver === row.category && dragging !== row.category ? "bg-accent/10" : ""}`}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", row.category); setDragging(row.category); }}
            onDragEnd={() => { setDragging(null); setDragOver(null); }}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dragging && dragging !== row.category) setDragOver(row.category); }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(e) => { e.preventDefault(); if (dragging && dragging !== row.category) handleDrop(dragging, row.category); setDragOver(null); setDragging(null); }}
          >
            <BudgetEditRow
              row={row}
              scope={scope}
              txs={txs}
              txUrl={txUrl}
              transactionsPath={transactionsPath}
              onSaved={handleSaved}
              onDeleted={handleDeleted}
              suggestion={suggestions?.[row.category]}
              isExpanded={isExpanded}
              sections={sections}
              onSectionAssigned={onSectionAssigned}
            />
          </div>
        )}
        {isExpanded && <InlineTxList txs={txs} transactionsPath={transactionsPath} />}
      </div>
    );
  }

  function renderSectionClusters(rowSet: BudgetRow[]) {
    const sorted = sortBudgetRows(rowSet, sortKey, (r) => ({ name: r.category, budgeted: r.budgeted, actual: r.actual }));
    return groupRowsBySection(sorted, sections).map((cluster) => {
      if (!cluster.section) {
        return <div key="ungrouped">{cluster.rows.map(renderRow)}</div>;
      }
      const idx = orderedSections.findIndex((s) => s.id === cluster.section!.id);
      const subtotal = cluster.rows.reduce((s, r) => s + r.budgeted, 0);
      return (
        <div key={cluster.section.id}>
          {!isGlobal && scope && (
            <SectionHeaderBar
              section={cluster.section}
              subtotalLabel={fmt(subtotal)}
              canMoveUp={idx > 0}
              canMoveDown={idx >= 0 && idx < orderedSections.length - 1}
              onRename={(name) => renameSection(cluster.section!.id, name)}
              onMove={(dir) => moveSection(cluster.section!.id, dir)}
              onDelete={() => deleteSection(cluster.section!.id)}
            />
          )}
          {cluster.rows.map(renderRow)}
        </div>
      );
    });
  }

  return (
    <div className="space-y-4">
      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <div className="bg-card rounded-xl border border-border shadow-sm p-3 sm:p-4">
          <p className="text-[9px] sm:text-[11px] font-semibold uppercase tracking-wide text-faint">Budgeted</p>
          <p className="text-lg sm:text-2xl font-bold text-foreground tabular-nums mt-1 whitespace-nowrap overflow-hidden">{fmt(totalBudgeted)}</p>
          <p className="text-[9px] sm:text-xs text-faint mt-0.5">{budgetedCount} {budgetedCount === 1 ? "cat." : "cats."}</p>
        </div>

        <div className="bg-card rounded-xl border border-border shadow-sm p-3 sm:p-4">
          <p className="text-[9px] sm:text-[11px] font-semibold uppercase tracking-wide text-faint">Spent</p>
          {allTxUrl ? (
            <Link href={allTxUrl} className="block hover:opacity-75 transition-opacity">
              <p className={`text-lg sm:text-2xl font-bold tabular-nums mt-1 whitespace-nowrap overflow-hidden ${totalActual > totalBudgeted && totalBudgeted > 0 ? "text-neg" : "text-foreground"}`}>
                {fmt(totalActual)}
              </p>
            </Link>
          ) : (
            <p className={`text-lg sm:text-2xl font-bold tabular-nums mt-1 whitespace-nowrap overflow-hidden ${totalActual > totalBudgeted && totalBudgeted > 0 ? "text-neg" : "text-foreground"}`}>
              {fmt(totalActual)}
            </p>
          )}
          <p className="text-[9px] sm:text-xs text-faint mt-0.5">{monthLabel}</p>
        </div>

        <div className="bg-card rounded-xl border border-border shadow-sm p-3 sm:p-4">
          <p className="text-[9px] sm:text-[11px] font-semibold uppercase tracking-wide text-faint">Remaining</p>
          <p className={`text-lg sm:text-2xl font-bold tabular-nums mt-1 whitespace-nowrap overflow-hidden ${
            totalBudgeted === 0 ? "text-faint" : totalRemaining < 0 ? "text-neg" : "text-pos"
          }`}>
            {totalBudgeted === 0 ? "—" : (totalRemaining >= 0 ? "+" : "") + fmt(totalRemaining)}
          </p>
          {overCount > 0 && (
            <p className="text-[9px] sm:text-xs text-neg font-semibold mt-0.5">{overCount} over budget</p>
          )}
          {overCount > 0 && !isGlobal && (
            reviewedToday ? (
              <p className="text-[9px] sm:text-xs text-faint mt-0.5">Reviewed today</p>
            ) : (
              <button
                type="button"
                onClick={markReviewed}
                disabled={reviewing}
                title="Hide the red Budget badge until tomorrow"
                className="text-[9px] sm:text-xs font-semibold text-accent hover:underline mt-0.5 disabled:opacity-50"
              >
                {reviewing ? "Saving…" : "Mark reviewed"}
              </button>
            )
          )}
        </div>
      </div>

      {/* Edit toggle — mobile only; desktop grid edits inline already */}
      {!isGlobal && scope && (
        <div className="sm:hidden flex items-center justify-between -mb-1">
          <span className="text-xs text-faint">{editMode ? "Drag to reorder · tap to rename or edit" : ""}</span>
          <button
            onClick={() => setEditMode((v) => !v)}
            className={`text-sm font-semibold px-3 py-1 rounded-lg border transition-colors ${editMode ? "bg-indigo-600 text-white border-indigo-600" : "text-accent border-border"}`}
          >
            {editMode ? "Done" : "Edit"}
          </button>
        </div>
      )}

      {/* Expand / collapse all sections */}
      {showSections && (
        <div className="flex items-center justify-end -mb-1">
          <button
            onClick={toggleAllSections}
            className="flex items-center gap-1.5 text-sm font-semibold text-accent px-3 py-1 rounded-lg border border-border hover:bg-surface transition-colors"
          >
            <span className="text-base leading-none font-bold w-3 text-center">{anySectionOpen ? "–" : "+"}</span>
            {anySectionOpen ? "Collapse all" : "Expand all"}
          </button>
        </div>
      )}

      {/* Add / manage custom sections */}
      {!isGlobal && scope && (
        <div className="flex items-center justify-end -mb-1">
          <AddSectionForm onAdd={addSection} />
        </div>
      )}

      {rows.length > 0 && (
        <div className={editMode ? "hidden sm:block" : undefined}>
          <BudgetSortBar value={sortKey} onChange={changeSort} customLabel={!isGlobal && scope ? undefined : "Default"} />
        </div>
      )}

      {/* Category table */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-visible">
        {/* Header — desktop only; mobile cards are self-labeling */}
        <div className={`hidden sm:grid ${isGlobal || !scope ? "sm:grid-cols-[1fr_8rem_7rem_1.5rem_7rem] px-4" : "sm:grid-cols-[1.5rem_1fr_8rem_7rem_1.5rem_7rem] pl-1 pr-4"} gap-3 py-2 bg-surface border-b border-border rounded-t-2xl sticky top-0 z-10`}>
          {!isGlobal && scope && <div />}
          <p className="text-xs font-semibold uppercase tracking-wider text-faint">Category</p>
          <p className="text-xs font-semibold uppercase tracking-wider text-faint text-right">{isGlobal ? "Budget" : "Budget ✎"}</p>
          <p className="text-xs font-semibold uppercase tracking-wider text-faint text-right">Actual</p>
          <div />
          <p className="text-xs font-semibold uppercase tracking-wider text-faint text-right">Variance</p>
        </div>

        {rows.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm text-muted">No spending or budgets for {monthLabel}.</p>
            {!isGlobal && scope && (
              <p className="text-xs text-faint mt-1">Add a category below to get started.</p>
            )}
          </div>
        ) : (
          <div className={editMode ? "hidden sm:block" : undefined}>
            {showSections ? (
              (() => {
                let running = 0;
                return SECTION_ORDER.map((sectionKey) => {
                const sectionRows = rows.filter((r) => (r.section ?? "variable") === sectionKey);
                if (sectionRows.length === 0) return null;
                const sectionActual = sectionRows.reduce((s, r) => s + r.actual, 0);
                const sectionBudgeted = sectionRows.reduce((s, r) => s + r.budgeted, 0);
                const isIncomeSection = sectionKey === "income";
                // Income uses the expected (budgeted) amount when set — so the
                // running total is meaningful before the paycheck lands — and
                // falls back to what's actually arrived.
                const sectionValue = isIncomeSection ? (sectionBudgeted > 0 ? sectionBudgeted : sectionActual) : sectionBudgeted;
                running += SECTION_SIGN[sectionKey] * sectionValue;
                const runningNow = running;
                const isCollapsed = collapsedSections.has(sectionKey);
                return (
                  <div key={sectionKey}>
                    <button
                      type="button"
                      onClick={() => toggleSection(sectionKey)}
                      className="w-full flex items-center justify-between gap-3 px-3 sm:px-4 py-2.5 bg-surface border-b border-border text-left hover:bg-surface/70 transition-colors"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <svg className={`w-4 h-4 text-faint shrink-0 transition-transform ${isCollapsed ? "-rotate-90" : ""}`} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="M2 4l4 4 4-4" />
                        </svg>
                        <span className="text-sm sm:text-base font-bold uppercase tracking-wide text-foreground truncate">
                          {SECTION_LABELS[sectionKey]}
                        </span>
                      </span>
                      <span className="tabular-nums text-right shrink-0">
                        {isIncomeSection ? (
                          sectionBudgeted > 0 ? (
                            <>
                              <span className="text-base sm:text-lg font-bold text-pos">{fmt(sectionBudgeted)}</span>
                              <span className="block text-[10px] text-faint font-medium leading-tight">expected · {fmt(sectionActual)} received</span>
                            </>
                          ) : (
                            <>
                              <span className="text-base sm:text-lg font-bold text-pos">{fmt(sectionActual)}</span>
                              <span className="block text-[10px] text-faint font-medium leading-tight">received so far</span>
                            </>
                          )
                        ) : (
                          <>
                            <span className="text-base sm:text-lg font-bold text-foreground">{fmt(sectionBudgeted)}</span>
                            <span className="block text-[10px] text-faint font-medium leading-tight">budgeted · {fmt(sectionActual)} spent</span>
                          </>
                        )}
                      </span>
                    </button>
                    {!isCollapsed && renderSectionClusters(sectionRows)}
                    <div className="flex items-center justify-between px-3 sm:px-4 py-2 bg-card border-b-2 border-border">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">{SUBTOTAL_LABELS[sectionKey]}</span>
                      <span className={`text-sm font-bold tabular-nums ${sectionKey === "debt" ? (runningNow >= 0 ? "text-pos" : "text-neg") : "text-foreground"}`}>
                        {fmt(runningNow)}
                      </span>
                    </div>
                  </div>
                );
                });
              })()
            ) : (
              renderSectionClusters(rows)
            )}
          </div>
        )}

        {editMode && !isGlobal && scope && (
          <MobileBudgetEditor
            rows={rows.map((r) => ({ category: r.category, budgeted: r.budgeted, hasEntry: r.hasEntry, sectionId: r.sectionId }))}
            allCategories={allCategories}
            sections={sections}
            onAmount={editorSaveAmount}
            onDelete={editorRemove}
            onRename={editorRename}
            onReorder={editorReorder}
            onAdd={editorAdd}
            onAssignSection={editorAssignSection}
            onRenameSection={renameSection}
            onMoveSection={moveSection}
            onDeleteSection={deleteSection}
          />
        )}
      </div>

      {/* Add budget */}
      {!isGlobal && scope && (
        <div className="space-y-2">
          {showAdd ? (
            <form onSubmit={handleAdd} className="bg-card rounded-xl border border-border shadow-sm p-4 space-y-3">
              <p className="text-sm font-semibold text-foreground">Add budget category</p>
              <div className="flex gap-3 flex-wrap">
                <select
                  value={addCat}
                  onChange={(e) => setAddCat(e.target.value)}
                  className="flex-1 min-w-0 text-sm border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                  required
                >
                  <option value="">Select category…</option>
                  {unbudgeted.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <div className="relative w-48 shrink-0">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-faint text-sm">$</span>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={addAmount}
                    onChange={(e) => setAddAmount(e.target.value)}
                    placeholder="0"
                    className="w-full text-sm border border-border rounded-lg pl-7 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-400"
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
          {!showAdd && autoFillCount > 0 && (
            <button
              onClick={handleAutoFill}
              className="flex items-center gap-2 text-sm font-medium text-faint hover:text-accent transition-colors"
            >
              <span className="text-base leading-none font-bold">↗</span>
              Auto-fill {autoFillCount} {autoFillCount === 1 ? "category" : "categories"} from 3-month average
            </button>
          )}
        </div>
      )}

      {isGlobal && (
        <p className="text-xs text-faint text-center">
          Global view combines all sections. Switch to Personal or Business to edit budgets.
        </p>
      )}
    </div>
  );
}