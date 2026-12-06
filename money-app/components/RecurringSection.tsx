"use client";

import { useState, useEffect } from "react";
import { RecurringSortableTable } from "@/components/RecurringSortableTable";
import { type RecurringItem } from "@/lib/cashflow";

function fmtMoney(n: number) {
  const abs = Math.abs(n);
  return `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type Props = {
  title: string;
  items: RecurringItem[];
  subtotal: number;
  positive?: boolean;
  labels: Record<string, string>;
  groups: Record<string, string>;
  allGroups: string[];
  manualKeys: string[];
  manualPayeeKeys: Record<string, string>;
  usage: string;
  accountByItem: Record<string, string>;
  lastPaidByItem: Record<string, string>;
  allAccountNames: string[];
  /** Raw Plaid name -> friendly display name. Optional (Business omits it). */
  accountNameMap?: Record<string, string>;
  manualAccountByItem: Record<string, string>;
  manualProfileByItem: Record<string, string>;
  dueDateByItem: Record<string, string>;
  nextDateOverrideByItem: Record<string, string>;
  plannedDateOverrideByItem: Record<string, string>;
  /** Forecast breakdown (e.g. projected Stripe member charges) per item id. */
  forecastMembersByItem?: Record<string, { name: string; amount: number; date: string; chargeDate?: string }[]>;
  /** Renamed built-in section titles, keyed by section id ("credit-cards" → …). */
  sectionTitles?: Record<string, string>;
  defaultOpen?: boolean;
  /** When this changes, all sections snap open or closed. */
  externalOpen?: boolean;
  /** If provided, a rename (pencil) button appears on hover. */
  onRename?: (newName: string) => Promise<void>;
  /** If provided, a delete (trash) button appears on hover. */
  onDelete?: () => Promise<void>;
  /** Move this section one slot up. Disabled at the top. */
  onMoveUp?: () => void;
  /** Move this section one slot down. Disabled at the bottom. */
  onMoveDown?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  /** Render the card even with no items. Used for sections the user created by
      name, which would otherwise look like the "New section" button did
      nothing. Auto-routed buckets (Income/Expenses/…) stay hidden when empty. */
  allowEmpty?: boolean;
};

export function RecurringSection({
  title, items, subtotal, positive, labels, groups, allGroups, manualKeys, manualPayeeKeys, usage,
  accountByItem, lastPaidByItem, allAccountNames, accountNameMap = {}, manualAccountByItem, manualProfileByItem,
  dueDateByItem, nextDateOverrideByItem, plannedDateOverrideByItem, forecastMembersByItem,
  sectionTitles,
  defaultOpen = true,
  externalOpen,
  onRename, onDelete,
  onMoveUp, onMoveDown, canMoveUp = false, canMoveDown = false,
  allowEmpty = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    if (externalOpen !== undefined) setOpen(externalOpen);
  }, [externalOpen]);
  const [isEditing, setIsEditing] = useState(false);
  const [editValue, setEditValue] = useState(title);
  const [busy, setBusy] = useState(false);

  if (items.length === 0 && !allowEmpty) return null;

  async function handleSave() {
    if (!onRename || !editValue.trim()) return;
    setBusy(true);
    await onRename(editValue.trim());
    setBusy(false);
    setIsEditing(false);
  }

  async function handleDelete() {
    if (!onDelete) return;
    if (!confirm(`Delete group "${title}"? Items will return to their default section.`)) return;
    setBusy(true);
    await onDelete();
    setBusy(false);
  }

  const hasActions = !!(onRename || onDelete);

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      {/* Header */}
      <div className={`border-b border-border bg-accent/[0.08] border-l-[3px] border-l-accent/60 transition-colors${!isEditing ? " hover:bg-accent/[0.12] group" : ""}`}>
        {isEditing ? (
          /* ── Edit mode ── */
          <div className="px-4 py-3 flex items-center gap-2">
            <input
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSave();
                if (e.key === "Escape") setIsEditing(false);
              }}
              className="flex-1 text-sm font-bold border border-accent/30 rounded-md px-2 py-1 bg-card focus:outline-none focus:ring-2 focus:ring-indigo-200 uppercase tracking-wider"
              autoFocus
              disabled={busy}
            />
            <button
              type="button"
              onClick={handleSave}
              disabled={busy || !editValue.trim()}
              className="text-xs font-semibold text-pos hover:text-pos disabled:opacity-40 px-1"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              disabled={busy}
              className="text-xs text-muted hover:text-foreground px-1"
            >
              Cancel
            </button>
          </div>
        ) : (
          /* ── Normal mode ── */
          <div className="flex items-center">
            {/* Toggle button */}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="flex-1 px-4 py-3 flex items-start justify-between gap-3 text-left min-w-0"
              aria-expanded={open}
            >
              <div className="flex items-start gap-2 min-w-0">
                <svg
                  className={`w-3 h-3 mt-1 text-muted shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
                  viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                >
                  <polyline points="4,2 8,6 4,10" />
                </svg>
                <h2 className="text-sm font-bold uppercase tracking-wide text-foreground break-words leading-snug">{title}</h2>
              </div>
              <div className="flex items-baseline gap-2 text-xs tabular-nums shrink-0 mt-0.5">
                <span className={`min-w-[4.5rem] text-right ${positive ? "text-pos font-semibold" : "text-neg font-semibold"}`}>
                  {positive ? "+" : "−"}{fmtMoney(subtotal)}
                  <span className="font-normal text-faint">/mo</span>
                </span>
                <span className="text-faint">·</span>
                <span className="w-5 text-right text-faint">{items.length}</span>
              </div>
            </button>

            {/* Reorder arrows — always visible so sections can be moved up/down
                on any device. Fixed width keeps the totals column aligned. */}
            {(onMoveUp || onMoveDown) && (
              <div className="w-9 flex items-center justify-end gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={onMoveUp}
                  disabled={!canMoveUp}
                  className="p-1 text-faint hover:text-foreground rounded-md hover:bg-surface transition-colors disabled:opacity-25 disabled:cursor-default"
                  title="Move up"
                  aria-label="Move section up"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="2,7.5 6,3.5 10,7.5" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={onMoveDown}
                  disabled={!canMoveDown}
                  className="p-1 text-faint hover:text-foreground rounded-md hover:bg-surface transition-colors disabled:opacity-25 disabled:cursor-default"
                  title="Move down"
                  aria-label="Move section down"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="2,4.5 6,8.5 10,4.5" />
                  </svg>
                </button>
              </div>
            )}

            {/* Action slot — always reserve the same width (even when empty) so
                every section's total lines up in one column. Custom groups show
                edit/delete icons here on hover; standard sections leave it blank. */}
            <div className="w-16 flex items-center justify-end gap-0.5 pr-2 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
              {hasActions && (
                <>
                {onRename && (
                  <button
                    type="button"
                    onClick={() => { setEditValue(title); setIsEditing(true); }}
                    className="p-1.5 text-faint hover:text-foreground rounded-md hover:bg-surface transition-colors"
                    title="Rename group"
                  >
                    {/* Pencil */}
                    <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11.5 2.5a1.414 1.414 0 0 1 2 2L5 13H3v-2L11.5 2.5z" />
                    </svg>
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={busy}
                    className="p-1.5 text-faint hover:text-neg rounded-md hover:bg-neg/10 transition-colors disabled:opacity-40"
                    title="Delete group"
                  >
                    {/* Trash */}
                    <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2 4h12M5 4V2h6v2M6 7v5M10 7v5M3 4l1 9h8l1-9" />
                    </svg>
                  </button>
                )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {open && items.length === 0 && (
        <p className="px-4 py-4 text-xs text-faint">
          Nothing in this section yet. Open any recurring item&rsquo;s Edit ✎ and set its Section to &ldquo;{title}&rdquo;.
        </p>
      )}

      {open && items.length > 0 && (
        <RecurringSortableTable
          items={items} labels={labels} groups={groups} allGroups={allGroups}
          manualKeys={manualKeys} manualPayeeKeys={manualPayeeKeys} usage={usage}
          accountByItem={accountByItem} lastPaidByItem={lastPaidByItem}
          allAccountNames={allAccountNames} accountNameMap={accountNameMap} manualAccountByItem={manualAccountByItem}
          manualProfileByItem={manualProfileByItem} dueDateByItem={dueDateByItem}
          nextDateOverrideByItem={nextDateOverrideByItem}
          plannedDateOverrideByItem={plannedDateOverrideByItem}
          forecastMembersByItem={forecastMembersByItem}
          sectionTitles={sectionTitles}
        />
      )}
    </div>
  );
}