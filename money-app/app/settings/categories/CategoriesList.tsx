"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  renameCategory,
  deleteCategory,
  addCustomCategory,
  deleteCustomCategory,
  saveCategoryBucketOrder,
  setIncomeCategory,
} from "@/app/personal/transactions/actions";

const INCOME_PATTERNS = [
  /\bincome\b/i,
  /paycheck|payroll/i,
  /\bsalary\b/i,
  /\bwages?\b/i,
  /\bgifts?\b/i,
  /dividend/i,
  /\bbonus\b/i,
  /social\s+security/i,
  /tax\s+refund/i,
  /rental\s+income/i,
];

function looksLikeIncome(cat: string): boolean {
  return INCOME_PATTERNS.some((p) => p.test(cat));
}

export type CategoryEntry = {
  name: string;
  count: number;
  isCustom?: boolean;
};

// ── Drag handle icon ──────────────────────────────────────────────────────────
function GripIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="text-faint group-hover:text-muted transition-colors">
      <circle cx="4" cy="3" r="1.2" fill="currentColor" />
      <circle cx="10" cy="3" r="1.2" fill="currentColor" />
      <circle cx="4" cy="7" r="1.2" fill="currentColor" />
      <circle cx="10" cy="7" r="1.2" fill="currentColor" />
      <circle cx="4" cy="11" r="1.2" fill="currentColor" />
      <circle cx="10" cy="11" r="1.2" fill="currentColor" />
    </svg>
  );
}

// ── Mobile overflow menu (•••) for row actions ───────────────────────────────
function RowActionMenu({
  categoryName,
  currentBucket,
  allBuckets,
  onAddSub,
  onRename,
  onDelete,
  onNestUnder,
  disabled,
}: {
  categoryName: string;
  currentBucket: string;
  allBuckets: string[];
  onAddSub: () => void;
  onRename: () => void;
  onDelete: () => void;
  onNestUnder: (bucket: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [nestOpen, setNestOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function close(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setNestOpen(false);
      }
    }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const nestTargets = allBuckets.filter((b) => b !== currentBucket);

  return (
    <div ref={wrapRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => { setOpen((v) => !v); setNestOpen(false); }}
        aria-label="More actions"
        title="More actions"
        disabled={disabled}
        className="h-8 w-8 inline-flex items-center justify-center text-muted hover:text-foreground hover:bg-surface rounded-md transition-colors"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01" />
        </svg>
      </button>
      {open && (
        <div
          className="absolute right-0 mt-1 z-30 min-w-[160px] bg-card border border-border rounded-lg shadow-lg overflow-hidden"
          role="menu"
        >
          <button
            type="button"
            onClick={() => { setOpen(false); onAddSub(); }}
            className="w-full text-left text-sm text-foreground hover:bg-surface px-3 py-2 transition-colors"
            role="menuitem"
          >
            Add sub-category
          </button>
          <button
            type="button"
            onClick={() => setNestOpen((v) => !v)}
            disabled={nestTargets.length === 0}
            className="w-full text-left text-sm text-foreground hover:bg-surface disabled:opacity-40 px-3 py-2 transition-colors flex items-center justify-between"
            role="menuitem"
          >
            <span>Nest under…</span>
            <svg className="w-3.5 h-3.5 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
          {nestOpen && nestTargets.length > 0 && (
            <div className="border-t border-border bg-surface max-h-48 overflow-y-auto">
              {nestTargets.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => { setOpen(false); setNestOpen(false); onNestUnder(b); }}
                  className="w-full text-left text-xs text-accent hover:bg-accent/10 px-4 py-2 transition-colors"
                  role="menuitem"
                >
                  {b}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => { setOpen(false); onRename(); }}
            className="w-full text-left text-sm text-foreground hover:bg-surface px-3 py-2 transition-colors border-t border-border"
            role="menuitem"
          >
            Rename
          </button>
          <button
            type="button"
            onClick={() => { setOpen(false); onDelete(); }}
            disabled={disabled}
            className="w-full text-left text-sm text-neg hover:bg-neg/10 disabled:opacity-50 px-3 py-2 transition-colors"
            role="menuitem"
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

// ── Sortable bucket group ─────────────────────────────────────────────────────
function SortableBucket({
  bucket,
  entries,
  editingName,
  editValue,
  addingMode,
  addValue,
  isPending,
  incomeSet,
  onStartEdit,
  onCancelEdit,
  onEditValueChange,
  onRename,
  onDelete,
  onStartAdd,
  onCancelAdd,
  onAddValueChange,
  onAdd,
  onToggleIncome,
  allBuckets,
  onNestUnder,
}: {
  bucket: string;
  entries: CategoryEntry[];
  editingName: string | null;
  editValue: string;
  addingMode: string | null;
  addValue: string;
  isPending: boolean;
  incomeSet: Set<string>;
  onStartEdit: (name: string) => void;
  onCancelEdit: () => void;
  onEditValueChange: (v: string) => void;
  onRename: (oldName: string) => void;
  onDelete: (cat: CategoryEntry) => void;
  onStartAdd: (mode: string, prefill: string) => void;
  onCancelAdd: () => void;
  onAddValueChange: (v: string) => void;
  onAdd: () => void;
  onToggleIncome: (name: string, currentlyIncome: boolean) => void;
  allBuckets: string[];
  onNestUnder: (catName: string, targetBucket: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: bucket });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const isAddingSubHere = addingMode === `sub:${bucket}`;

  return (
    <div ref={setNodeRef} style={style} className="bg-card rounded-xl border border-border overflow-hidden">
      {/* Bucket header */}
      <div className="flex items-center gap-2 px-4 py-3 bg-surface border-b border-border">
        {/* Drag handle */}
        <button
          type="button"
          className="group cursor-grab active:cursor-grabbing touch-none flex-shrink-0"
          {...attributes}
          {...listeners}
        >
          <GripIcon />
        </button>
        <h3 className="flex-1 text-sm font-semibold text-foreground">{bucket}</h3>
        {!isAddingSubHere && (
          <button
            type="button"
            onClick={() => onStartAdd(`sub:${bucket}`, `${bucket}:`)}
            className="text-xs text-accent hover:text-accent font-medium"
          >
            + subcategory
          </button>
        )}
      </div>

      {/* Inline subcategory input */}
      {isAddingSubHere && (
        <div className="flex items-center gap-2 px-5 py-3 border-b border-border bg-accent/10">
          <input
            type="text"
            value={addValue}
            onChange={(e) => onAddValueChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onAdd();
              if (e.key === "Escape") onCancelAdd();
            }}
            placeholder={`${bucket}:SubcategoryName`}
            autoFocus
            className="flex-1 text-sm border border-indigo-400 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            onClick={onAdd}
            disabled={isPending}
            className="text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-3 py-1.5 rounded-lg"
          >
            Add
          </button>
          <button
            type="button"
            onClick={onCancelAdd}
            className="text-xs text-muted hover:text-foreground px-2 py-1.5"
          >
            Cancel
          </button>
        </div>
      )}

      <ul className="divide-y divide-border">
        {entries.sort((a, b) => a.name.localeCompare(b.name)).flatMap((cat) => {
          const isAddingSubsub = addingMode === `subsub:${cat.name}`;
          // The bucket name is already visible in the section header above,
          // so strip the redundant "Bucket:" prefix from the row label.
          // Anything past the first colon is still shown verbatim so 3-level
          // categories like "Business Income:Royalties Received:2024" still
          // read as "Royalties Received:2024" in the row.
          const displayName = cat.name.startsWith(`${bucket}:`)
            ? cat.name.slice(bucket.length + 1)
            : cat.name;
          const row = (
            <li key={cat.name} className="flex items-center gap-2 px-4 py-3 sm:gap-3 sm:px-5">
              {editingName === cat.name ? (
                <>
                  <input
                    type="text"
                    value={editValue}
                    onChange={(e) => onEditValueChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") onRename(cat.name);
                      if (e.key === "Escape") onCancelEdit();
                    }}
                    autoFocus
                    className="flex-1 text-sm border border-indigo-400 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => onRename(cat.name)}
                    disabled={isPending}
                    className="text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-3 py-1.5 rounded-lg"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="text-xs text-muted hover:text-foreground px-2 py-1.5"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-foreground break-words leading-snug">{displayName}</p>
                    <p className="text-xs text-faint mt-0.5">
                      {cat.count === 0 ? (
                        <span className="text-accent">custom · no transactions yet</span>
                      ) : (
                        `${cat.count} transaction${cat.count !== 1 ? "s" : ""}`
                      )}
                    </p>
                  </div>
                  {/* $ income toggle stays inline at every breakpoint — it's a
                      one-tap state pill, fits the row, and conveys state at
                      a glance. The other three actions collapse to a "⋯"
                      menu on mobile so the category name gets the full row. */}
                  {(() => {
                    const isIncome = incomeSet.has(cat.name);
                    return (
                      <button
                        type="button"
                        title={isIncome ? "Marked as income — click to remove" : "Mark as income source"}
                        aria-label={isIncome ? "Unmark as income" : "Mark as income"}
                        onClick={() => onToggleIncome(cat.name, isIncome)}
                        disabled={isPending}
                        className={`shrink-0 text-xs h-8 w-8 sm:w-auto sm:px-2 inline-flex items-center justify-center rounded-md font-medium transition-colors disabled:opacity-50 ${
                          isIncome
                            ? "bg-pos/10 text-pos hover:bg-pos/10"
                            : "text-faint hover:text-pos"
                        }`}
                      >
                        <span className="sm:hidden">$</span>
                        <span className="hidden sm:inline">{isIncome ? "$ Income" : "$"}</span>
                      </button>
                    );
                  })()}
                  {/* Mobile: overflow menu */}
                  <div className="sm:hidden">
                    <RowActionMenu
                      categoryName={cat.name}
                      currentBucket={bucket}
                      allBuckets={allBuckets}
                      disabled={isPending}
                      onAddSub={() => onStartAdd(`subsub:${cat.name}`, `${cat.name}:`)}
                      onRename={() => onStartEdit(cat.name)}
                      onDelete={() => onDelete(cat)}
                      onNestUnder={(b) => onNestUnder(cat.name, b)}
                    />
                  </div>
                  {/* Desktop: original inline text buttons */}
                  {!isAddingSubsub && (
                    <button
                      type="button"
                      onClick={() => onStartAdd(`subsub:${cat.name}`, `${cat.name}:`)}
                      className="hidden sm:inline text-xs text-accent hover:text-accent px-2 py-1"
                    >
                      + sub
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onStartEdit(cat.name)}
                    className="hidden sm:inline text-xs text-muted hover:text-accent px-2 py-1"
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(cat)}
                    disabled={isPending}
                    className="hidden sm:inline text-xs text-neg hover:text-neg disabled:opacity-50 px-2 py-1"
                  >
                    Delete
                  </button>
                </>
              )}
            </li>
          );

          if (!isAddingSubsub) return [row];

          const inputRow = (
            <li key={`add-${cat.name}`} className="flex items-center gap-2 pl-10 pr-5 py-3 bg-accent/10 border-t border-border">
              <input
                type="text"
                value={addValue}
                onChange={(e) => onAddValueChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onAdd();
                  if (e.key === "Escape") onCancelAdd();
                }}
                placeholder={`${cat.name}:SubcategoryName`}
                autoFocus
                className="flex-1 text-sm border border-indigo-400 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="button"
                onClick={onAdd}
                disabled={isPending}
                className="text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-3 py-1.5 rounded-lg"
              >
                Add
              </button>
              <button
                type="button"
                onClick={onCancelAdd}
                className="text-xs text-muted hover:text-foreground px-2 py-1.5"
              >
                Cancel
              </button>
            </li>
          );

          return [row, inputRow];
        })}
      </ul>
    </div>
  );
}

// ── Main list ─────────────────────────────────────────────────────────────────
export function CategoriesList({
  categories,
  savedBucketOrder = [],
  incomeCategoryNames = new Set(),
}: {
  categories: CategoryEntry[];
  savedBucketOrder?: string[];
  incomeCategoryNames?: Set<string>;
}) {
  const [items, setItems] = useState(categories);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [addingMode, setAddingMode] = useState<string | null>(null);
  const [addValue, setAddValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [searchQuery, setSearchQuery] = useState("");

  // Effective income set: explicit DB entries + pattern-matched categories
  const [incomeSet, setIncomeSet] = useState<Set<string>>(() => {
    const s = new Set<string>(incomeCategoryNames);
    for (const c of categories) {
      if (!s.has(c.name) && looksLikeIncome(c.name)) s.add(c.name);
    }
    return s;
  });

  // Group by top-level bucket
  const grouped = new Map<string, CategoryEntry[]>();
  for (const c of items) {
    const [bucket] = c.name.split(":");
    if (!grouped.has(bucket)) grouped.set(bucket, []);
    grouped.get(bucket)!.push(c);
  }
  const allBuckets = [...grouped.keys()];

  // Apply saved order: saved buckets first (in order), then remaining alphabetically
  const savedSet = new Set(savedBucketOrder);
  const ordered = [
    ...savedBucketOrder.filter((b) => grouped.has(b)),
    ...allBuckets.filter((b) => !savedSet.has(b)).sort(),
  ];
  const [buckets, setBuckets] = useState<string[]>(ordered);

  // Keep buckets in sync when items change (new category added / deleted)
  const latestAllBuckets = [...grouped.keys()];
  const currentBucketSet = new Set(buckets);
  const newBuckets = latestAllBuckets.filter((b) => !currentBucketSet.has(b));
  if (newBuckets.length > 0) {
    setBuckets((prev) => [...prev, ...newBuckets.sort()]);
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = buckets.indexOf(active.id as string);
    const newIndex = buckets.indexOf(over.id as string);
    const next = arrayMove(buckets, oldIndex, newIndex);
    setBuckets(next);
    startTransition(async () => {
      await saveCategoryBucketOrder(next);
    });
  }

  function startEdit(name: string) {
    setEditingName(name);
    setEditValue(name);
    setAddingMode(null);
    setError(null);
  }

  function cancelEdit() {
    setEditingName(null);
    setEditValue("");
    setError(null);
  }

  function startAdd(mode: string, prefill: string) {
    setAddingMode(mode);
    setAddValue(prefill);
    setEditingName(null);
    setError(null);
  }

  function cancelAdd() {
    setAddingMode(null);
    setAddValue("");
    setError(null);
  }

  function handleRename(oldName: string) {
    const newName = editValue.trim();
    if (!newName || newName === oldName) { cancelEdit(); return; }
    // Same guard as Add and Nest under: renaming onto a name that's already
    // here would quietly merge the two, with no undo.
    if (items.some((c) => c.name !== oldName && c.name.toLowerCase() === newName.toLowerCase())) {
      setError(`Category "${newName}" already exists. Pick another name.`);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await renameCategory(oldName, newName);
      if (result.error) { setError(result.error); } else {
        setItems((prev) => prev.map((c) => c.name === oldName ? { ...c, name: newName } : c));
        setIncomeSet((prev) => {
          if (!prev.has(oldName)) return prev;
          const next = new Set(prev);
          next.delete(oldName);
          next.add(newName);
          return next;
        });
        setEditingName(null);
      }
    });
  }

  function handleDelete(cat: CategoryEntry) {
    // deleteCategory clears the category off every transaction that used it —
    // there is no undo, so say how many are about to be stripped. Guarding here
    // covers both the desktop buttons and the mobile ⋯ menu.
    const msg = cat.count === 0
      ? `Delete "${cat.name}"? No transactions use it.`
      : `Delete "${cat.name}"? ${cat.count} transaction${cat.count !== 1 ? "s" : ""} will lose their category. This can't be undone.`;
    if (!confirm(msg)) return;
    startTransition(async () => {
      const result = cat.isCustom && cat.count === 0
        ? await deleteCustomCategory(cat.name)
        : await deleteCategory(cat.name);
      // "Category deleted, but …" means it's gone and only a clean-up failed.
      const gone = !result.error || result.error.startsWith("Category deleted");
      if (result.error) setError(result.error);
      if (gone) setItems((prev) => prev.filter((c) => c.name !== cat.name));
    });
  }

  function handleToggleIncome(name: string, currentlyIncome: boolean) {
    const next = new Set(incomeSet);
    if (currentlyIncome) next.delete(name);
    else next.add(name);
    setIncomeSet(next);
    startTransition(async () => {
      await setIncomeCategory(name, !currentlyIncome);
    });
  }

  function handleNestUnder(catName: string, targetBucket: string) {
    const [firstPart, ...rest] = catName.split(":");
    const shortName = rest.length > 0 ? rest.join(":") : firstPart;
    const newName = `${targetBucket}:${shortName}`;
    if (items.some((c) => c.name.toLowerCase() === newName.toLowerCase())) {
      setError(`Category "${newName}" already exists.`);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await renameCategory(catName, newName);
      if (result.error) { setError(result.error); }
      else { setItems((prev) => prev.map((c) => c.name === catName ? { ...c, name: newName } : c)); }
    });
  }

  function handleAdd() {
    const name = addValue.trim();
    if (!name) { cancelAdd(); return; }
    if (items.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      setError("Category already exists.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await addCustomCategory(name);
      if (result.error) { setError(result.error); } else {
        setItems((prev) => [...prev, { name, count: 0, isCustom: true }].sort((a, b) => a.name.localeCompare(b.name)));
        cancelAdd();
      }
    });
  }

  // Filtered view for search
  const filteredItems = searchQuery.trim()
    ? items.filter((c) => c.name.toLowerCase().includes(searchQuery.toLowerCase()))
    : items;
  const filteredGrouped = new Map<string, CategoryEntry[]>();
  for (const c of filteredItems) {
    const [bucket] = c.name.split(":");
    if (!filteredGrouped.has(bucket)) filteredGrouped.set(bucket, []);
    filteredGrouped.get(bucket)!.push(c);
  }

  // Filter out buckets that no longer have any entries
  const visibleBuckets = buckets.filter((b) => filteredGrouped.has(b));

  return (
    <div className="space-y-4">
      {error && (
        <p className="text-sm text-neg bg-neg/10 border border-neg/30 px-4 py-2 rounded-lg">{error}</p>
      )}

      {/* Search */}
      <div className="relative">
        <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-faint pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
        </svg>
        <input
          type="text"
          placeholder="Search categories…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full text-sm border border-border rounded-lg py-2 pl-9 pr-8 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
        />
        {searchQuery && (
          <button type="button" onClick={() => setSearchQuery("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-faint hover:text-muted text-lg leading-none">×</button>
        )}
      </div>

      {/* Add new top-level category */}
      {addingMode === "new" ? (
        <div className="flex items-center gap-2 bg-card border border-accent/30 rounded-xl px-5 py-3">
          <input
            type="text"
            value={addValue}
            onChange={(e) => setAddValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); if (e.key === "Escape") cancelAdd(); }}
            placeholder="e.g. Insurance or Insurance:Health"
            autoFocus
            className="flex-1 text-sm border border-indigo-400 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button type="button" onClick={handleAdd} disabled={isPending}
            className="text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 px-3 py-1.5 rounded-lg">
            Add
          </button>
          <button type="button" onClick={cancelAdd}
            className="text-xs text-muted hover:text-foreground px-2 py-1.5">
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => startAdd("new", "")}
          className="flex items-center gap-1.5 text-sm font-medium text-accent hover:text-accent bg-accent/10 hover:bg-accent/10 border border-accent/30 rounded-xl px-4 py-2.5 transition-colors">
          <span className="text-lg leading-none">+</span> New category
        </button>
      )}

      {visibleBuckets.length === 0 && addingMode !== "new" && (
        searchQuery ? (
          <p className="text-sm text-faint text-center py-8">No categories match &ldquo;{searchQuery}&rdquo;</p>
        ) : (
          <div className="text-center py-12 text-faint text-sm">
            No categories yet. Add one above or upload a CSV to populate them.
          </div>
        )
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={visibleBuckets} strategy={verticalListSortingStrategy}>
          <div className="space-y-3">
            {visibleBuckets.map((bucket) => (
              <SortableBucket
                key={bucket}
                bucket={bucket}
                entries={filteredGrouped.get(bucket)!}
                editingName={editingName}
                editValue={editValue}
                addingMode={addingMode}
                addValue={addValue}
                isPending={isPending}
                incomeSet={incomeSet}
                onStartEdit={startEdit}
                onCancelEdit={cancelEdit}
                onEditValueChange={setEditValue}
                onRename={handleRename}
                onDelete={handleDelete}
                onStartAdd={startAdd}
                onCancelAdd={cancelAdd}
                onAddValueChange={setAddValue}
                onAdd={handleAdd}
                onToggleIncome={handleToggleIncome}
                allBuckets={allBuckets}
                onNestUnder={handleNestUnder}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </div>
  );
}