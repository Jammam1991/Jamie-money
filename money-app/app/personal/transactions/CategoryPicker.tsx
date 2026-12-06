"use client";

import { useState, useRef, useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { updateTransaction } from "./actions";
import { SplitEditor } from "./SplitEditor";
import { rankCategorySearch } from "@/lib/category-search";

export function CategoryPicker({
  id,
  category,
  categories,
  accountNames = [],
  amount,
  account,
  hasTransferWarning = false,
  isSplit = false,
  isSplitParent = false,
}: {
  id: string;
  category: string;
  categories: string[];
  accountNames?: string[];
  amount?: number;
  account?: string;
  hasTransferWarning?: boolean;
  // Pre-warn the user before opening the split editor on a row that's
  // already part of a split family.
  isSplit?: boolean;
  isSplitParent?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [optimistic, setOptimistic] = useState(category);
  const [isPending, startTransition] = useTransition();
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
  const [transferWarning, setTransferWarning] = useState(hasTransferWarning);
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTransferWarning(hasTransferWarning);
  }, [id, hasTransferWarning]);

  const isUncategorized = optimistic === "Uncategorized";
  const accountNamesSet = new Set(accountNames);
  const isTransfer = accountNames.length > 0 && accountNamesSet.has(optimistic);

  // Transfer targets: all accounts except the transaction's own account
  const transferAccounts = accountNames.filter((a) => a !== account);

  function getAnchorStyle(): React.CSSProperties {
    if (!containerRef.current) return {};
    const rect = containerRef.current.getBoundingClientRect();
    return {
      position: "fixed",
      top: rect.bottom + 4,
      left: rect.left,
      minWidth: Math.max(rect.width, 208),
      zIndex: 9999,
    };
  }

  useEffect(() => {
    if (!open) return;
    if (containerRef.current) setDropdownStyle(getAnchorStyle());
    inputRef.current?.focus();
    const handler = (e: MouseEvent) => {
      const inContainer = containerRef.current?.contains(e.target as Node);
      const inDropdown = dropdownRef.current?.contains(e.target as Node);
      if (!inContainer && !inDropdown) {
        setOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const searchLower = search.toLowerCase();

  // Transfer accounts matching current search
  const transferFiltered = transferAccounts.filter(
    (a) =>
      !search ||
      a.toLowerCase().includes(searchLower) ||
      "transfer".startsWith(searchLower) ||
      searchLower.startsWith("transfer"),
  );

  // Regular categories — exclude account names (shown in Transfer section instead)
  // Ranked best match first so "rest" shows Restaurants before Interest.
  const regularFiltered = rankCategorySearch(
    categories.filter((c) => !accountNamesSet.has(c)),
    search,
    (c) => c,
  );

  function select(cat: string) {
    const display = cat.trim() || "Uncategorized";
    setOptimistic(display);
    setOpen(false);
    setSearch("");
    startTransition(async () => {
      await updateTransaction(id, { category: cat.trim() || null });
    });
  }

  function openSplit() {
    // Warn before opening — re-splitting an already-split row replaces the
    // existing split, and splitting a child accidentally turns it into a
    // sub-parent. Both are recoverable but easy to miss.
    if (isSplitParent) {
      if (!confirm("This transaction is already split. Replace the existing split?")) return;
    } else if (isSplit) {
      if (!confirm("This row is one portion of an existing split. Split it further anyway?")) return;
    }
    setOpen(false);
    setSearch("");
    setSplitOpen(true);
  }

  const showTransferSection = transferFiltered.length > 0;

  const dropdown = open ? (
    <div
      ref={dropdownRef}
      style={dropdownStyle}
      className="bg-card rounded-lg shadow-xl border border-border overflow-hidden"
    >
      <input
        ref={inputRef}
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            setSearch("");
          }
          if (e.key === "Enter") {
            if (transferFiltered.length > 0 && regularFiltered.length === 0) {
              select(transferFiltered[0]);
            } else if (regularFiltered.length > 0) {
              select(regularFiltered[0]);
            } else if (search.trim()) {
              select(search.trim());
            }
          }
        }}
        placeholder="Search categories…"
        className="w-full px-3 py-2 text-xs border-b border-border focus:outline-none"
      />
      <div className="max-h-52 overflow-y-auto">
        {/* Transfer section */}
        {showTransferSection && (
          <div className={regularFiltered.length > 0 ? "border-b border-border" : ""}>
            <div className="px-3 py-1 text-[10px] font-semibold text-accent uppercase tracking-wide">
              Transfer to…
            </div>
            {transferFiltered.map((a) => (
              <button
                key={a}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  select(a);
                }}
                className="w-full text-left px-3 py-1.5 text-xs text-accent hover:bg-accent/10 flex items-center gap-1.5"
              >
                <span className="inline-flex items-center px-1 py-0.5 rounded text-[10px] font-semibold bg-accent/10 text-accent leading-none shrink-0">
                  ⇄
                </span>
                {a}
              </button>
            ))}
          </div>
        )}

        {/* Regular categories */}
        {regularFiltered.map((c) => (
          <button
            key={c}
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              select(c);
            }}
            className="w-full text-left px-3 py-1.5 text-xs text-foreground hover:bg-pos/10 hover:text-pos truncate"
          >
            {c}
          </button>
        ))}

        {/* Create new when nothing matches */}
        {regularFiltered.length === 0 && !showTransferSection && search.trim() && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              select(search.trim());
            }}
            className="w-full text-left px-3 py-2 text-xs font-semibold text-pos hover:bg-pos/10 flex items-center gap-1.5 border-t border-border"
          >
            <svg
              className="w-3.5 h-3.5 shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 4v16m8-8H4"
              />
            </svg>
            Create &ldquo;{search.trim()}&rdquo;
          </button>
        )}
        {regularFiltered.length === 0 && !showTransferSection && !search.trim() && (
          <div className="px-3 py-2 text-xs text-faint">No categories</div>
        )}
      </div>
      {amount !== undefined && (
        <div className="border-t border-border">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              openSplit();
            }}
            className="w-full text-left px-3 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 flex items-center gap-1.5"
          >
            <svg
              className="w-3.5 h-3.5 shrink-0"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
              />
            </svg>
            Split…
          </button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <div ref={containerRef} className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
          setSearch("");
        }}
        className={`text-xs text-left w-full truncate transition-colors ${
          isTransfer
            ? "text-accent font-medium hover:text-accent"
            : isUncategorized
              ? "text-warn font-medium hover:text-warn"
              : "text-muted hover:text-pos"
        } ${isPending ? "opacity-50" : ""}`}
      >
        {isTransfer ? (
          <span className="inline-flex items-center gap-1 max-w-full">
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-accent/10 text-accent leading-none shrink-0">
              Transfer
            </span>
            <span className="text-[10px] text-accent font-medium truncate">{optimistic}</span>
            {transferWarning && (
              <span
                title="No matching transfer found on the other side — make sure both transactions are categorized as transfers to each other"
                className="inline-flex items-center shrink-0 text-warn"
              >
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.5}
                    d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
                  />
                </svg>
              </span>
            )}
          </span>
        ) : (
          optimistic
        )}
      </button>
      {typeof window !== "undefined" && dropdown && createPortal(dropdown, document.body)}
      {typeof window !== "undefined" && splitOpen && amount !== undefined && (
        <SplitEditor
          txId={id}
          totalAmount={amount}
          categories={categories}
          onSaved={() => {
            // Transition-wrapped so a route with a loading.tsx boundary keeps
            // the current list mounted during the refresh instead of
            // flashing its skeleton and clamping the <main> scroll container
            // back to the top (see the same fix in InfiniteScrollTrigger.tsx
            // and TransactionDetailModal.tsx).
            startTransition(() => {
              router.refresh();
            });
          }}
          onClose={() => setSplitOpen(false)}
        />
      )}
    </div>
  );
}