"use client";

import { useTransition } from "react";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cfTypeLabel, type CfAcctProjection, type CfActions, type CfHiddenAccount } from "./types";
import { fmtMoney } from "./format";

/**
 * "Arrange" mode — the single place where the page's layout is changed.
 *
 * Before this, reordering was a hover-only grip that appeared on account
 * headers in one particular view, hiding was a bare × on each card, and
 * un-hiding was a separate dropdown in the header. Three unrelated affordances
 * for one job. Here the accounts become a short, obvious list: drag the grip to
 * reorder, tap Hide/Show to toggle, done.
 */
export function CfArrangePanel({
  accounts,
  order,
  onReorder,
  hidden,
  actions,
  onDone,
}: {
  accounts: CfAcctProjection[];
  /** Account paths in display order. */
  order: string[];
  onReorder: (next: string[]) => void;
  hidden: CfHiddenAccount[];
  actions: CfActions;
  onDone: () => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // iOS: the page itself scrolls, so a drag has to out-argue the scroller.
    // A 200ms hold reads as deliberate; a 5px tolerance means a finger that
    // starts sliding before then is a scroll, not a botched drag.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const byPath = new Map(accounts.map((a) => [a.path, a]));
  const ordered = order.map((p) => byPath.get(p)).filter(Boolean) as CfAcctProjection[];
  const hiddenAccounts = hidden.filter((h) => h.kind !== "item");
  const hiddenItems = hidden.filter((h) => h.kind === "item");

  function handleDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = order.indexOf(String(active.id));
    const to = order.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(order, from, to));
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border">
          <div>
            <p className="text-sm font-bold text-foreground">Your accounts</p>
            <p className="text-[11px] text-faint">Tap ↑ ↓ to move one · hold the grip to drag</p>
          </div>
          <button
            type="button"
            onClick={onDone}
            className="shrink-0 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition-opacity"
          >
            Done
          </button>
        </div>

        {ordered.length === 0 ? (
          <p className="px-4 py-6 text-sm text-faint text-center">Every account is hidden.</p>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={order} strategy={verticalListSortingStrategy}>
              <ul className="divide-y divide-border">
                {ordered.map((a, i) => (
                  <ArrangeRow
                    key={a.path}
                    acct={a}
                    actions={actions}
                    canUp={i > 0}
                    canDown={i < ordered.length - 1}
                    onMove={(dir) => {
                      const from = order.indexOf(a.path);
                      const to = from + dir;
                      if (from < 0 || to < 0 || to >= order.length) return;
                      onReorder(arrayMove(order, from, to));
                    }}
                  />
                ))}
              </ul>
            </SortableContext>
          </DndContext>
        )}
      </div>

      {hiddenAccounts.length > 0 && (
        <RestoreList
          title="Hidden accounts"
          rows={hiddenAccounts}
          onRestore={actions.restoreAccount}
        />
      )}

      {hiddenItems.length > 0 && (
        <RestoreList
          title="Hidden rows"
          subtitle="Single lines you removed from the forecast"
          rows={hiddenItems}
          onRestore={actions.restoreAccount}
        />
      )}
    </div>
  );
}

function ArrangeRow({
  acct,
  actions,
  canUp,
  canDown,
  onMove,
}: {
  acct: CfAcctProjection;
  actions: CfActions;
  canUp: boolean;
  canDown: boolean;
  /** −1 = up one place, +1 = down one place. */
  onMove: (dir: -1 | 1) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: acct.path });
  const [isPending, startTransition] = useTransition();

  return (
    <li
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : undefined,
      }}
      className={`flex items-center gap-1.5 sm:gap-3 px-2 sm:px-3 py-2 bg-card ${isDragging ? "relative z-10 shadow-lg" : ""}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Drag to reorder ${acct.name}`}
        // touch-none stops iOS Safari claiming the gesture as a page scroll.
        className="shrink-0 w-8 h-10 flex items-center justify-center rounded-lg text-faint hover:text-foreground hover:bg-surface cursor-grab active:cursor-grabbing touch-none select-none"
      >
        <svg width="14" height="16" viewBox="0 0 14 16" fill="currentColor" aria-hidden="true">
          <circle cx="4.5" cy="3" r="1.5" />
          <circle cx="4.5" cy="8" r="1.5" />
          <circle cx="4.5" cy="13" r="1.5" />
          <circle cx="9.5" cy="3" r="1.5" />
          <circle cx="9.5" cy="8" r="1.5" />
          <circle cx="9.5" cy="13" r="1.5" />
        </svg>
      </button>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground truncate">{acct.name}</p>
        <p className="text-[11px] text-faint tabular-nums">
          {cfTypeLabel(acct.type)} · {fmtMoney(acct.balance)}
        </p>
      </div>

      {/* Plain taps, because a press-and-hold drag is a coin flip against the
          page scroller on a phone. These always work. */}
      <div className="shrink-0 flex items-center gap-1">
        <MoveButton dir="up" disabled={!canUp} label={`Move ${acct.name} up`} onClick={() => onMove(-1)} />
        <MoveButton dir="down" disabled={!canDown} label={`Move ${acct.name} down`} onClick={() => onMove(1)} />
      </div>

      <button
        type="button"
        disabled={isPending}
        onClick={() => startTransition(() => actions.dismissEntry(`cf_acct|${acct.path}`))}
        className="shrink-0 rounded-lg border border-border px-2.5 py-2 text-xs font-medium text-muted hover:text-foreground hover:bg-surface transition-colors disabled:opacity-50"
      >
        {isPending ? "…" : "Hide"}
      </button>
    </li>
  );
}

function MoveButton({
  dir,
  disabled,
  label,
  onClick,
}: {
  dir: "up" | "down";
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="w-9 h-9 flex items-center justify-center rounded-lg border border-border text-muted hover:text-foreground hover:bg-surface active:bg-surface transition-colors disabled:opacity-25"
    >
      <svg viewBox="0 0 16 16" className={`w-3.5 h-3.5 ${dir === "down" ? "rotate-180" : ""}`} fill="none" aria-hidden="true">
        <path d="M8 13V3.5M8 3.5L3.5 8M8 3.5L12.5 8" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function RestoreList({
  title,
  subtitle,
  rows,
  onRestore,
}: {
  title: string;
  subtitle?: string;
  rows: CfHiddenAccount[];
  onRestore: (exclusionKey: string) => Promise<void>;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden">
      <div className="px-4 py-3 border-b border-border">
        <p className="text-sm font-bold text-foreground">{title}</p>
        {subtitle && <p className="text-[11px] text-faint">{subtitle}</p>}
      </div>
      <ul className="divide-y divide-border">
        {rows.map((h) => (
          <RestoreRow key={h.exclusionKey} row={h} onRestore={onRestore} />
        ))}
      </ul>
    </div>
  );
}

function RestoreRow({ row, onRestore }: { row: CfHiddenAccount; onRestore: (key: string) => Promise<void> }) {
  const [isPending, startTransition] = useTransition();
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-foreground truncate">{row.name}</p>
        {row.sub && <p className="text-[11px] text-faint truncate">{row.sub}</p>}
      </div>
      <button
        type="button"
        disabled={isPending}
        onClick={() => startTransition(() => onRestore(row.exclusionKey))}
        className="shrink-0 rounded-lg border border-accent/40 bg-accent/10 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/20 transition-colors disabled:opacity-50"
      >
        {isPending ? "…" : "Show"}
      </button>
    </li>
  );
}
