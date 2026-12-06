"use client";

import { useState, useRef, useEffect, useTransition } from "react";
import { useKeyboardOffset } from "@/lib/useKeyboardOffset";
import { SheetGrabber, SheetHeader, SheetSearchInput } from "@/components/CategorySheetParts";
import { createPortal } from "react-dom";
import { splitTransaction, addCustomCategory } from "./actions";
import { expandSearchTerms } from "@/lib/category-search";
import { NewPersonalCategoryForm } from "./NewPersonalCategoryForm";
import { NewCategoryRow, AddUnderButton } from "@/components/NewCategoryParts";
import {
  SPLIT_ERR_ALREADY_PARENT,
  SPLIT_ERR_ALREADY_CHILD,
} from "./split-errors";

export type SplitLine = { amount: string; category: string };

// One row in the editor. `offset` = this part runs the OTHER way from the
// transaction (a credit), so it's subtracted: e.g. on an $80 payment to a
// friend, "I owed Hector $100" minus "Hector owed me $20".
type EditLine = { amount: string; category: string; offset: boolean };

function splitCategory(c: string): [string, string | null] {
  const idx = c.indexOf(":");
  if (idx < 0) return [c, null];
  return [c.slice(0, idx).trim(), c.slice(idx + 1).trim() || null];
}

function parseAmt(s: string): number {
  const n = parseFloat(s.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function money(n: number): string {
  return Math.abs(n).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

const blank = (offset = false): EditLine => ({ amount: "", category: "", offset });

export function SplitEditor({
  txId,
  totalAmount,
  categories,
  currentCategory,
  payee,
  onClose,
  onSaved,
  initialLines,
}: {
  txId: string;
  totalAmount: number;
  categories: string[];
  // The transaction's own current category. Seeded into the picker list so a
  // category that lives on the transaction but isn't in the shared catalog
  // (e.g. a one-off custom name that isn't in CATEGORY_CATALOG) is still pickable
  // when splitting — otherwise the picker dead-ends at "No matches".
  currentCategory?: string;
  payee?: string | null;
  // Kept for older callers; the editor is now a sheet and ignores it.
  style?: React.CSSProperties;
  onClose: () => void;
  // Called after the split is successfully saved (before onClose) so the
  // parent can refresh and immediately reflect the new split.
  onSaved?: () => void;
  // When provided, the editor opens pre-filled — used by the half-split
  // shortcut so the user lands with two equal amounts already in place.
  initialLines?: SplitLine[];
}) {
  // Merge the transaction's current category into the pickable list (deduped,
  // and skipping the "Uncategorized" placeholder the picker adds itself).
  const pickerCategories =
    currentCategory && currentCategory.trim() && !categories.includes(currentCategory)
      ? [currentCategory, ...categories]
      : categories;
  const abs = Math.abs(totalAmount);
  const isNegative = totalAmount < 0;
  const keyboardOffset = useKeyboardOffset();

  const [mode, setMode] = useState<"category" | "friend">("category");
  const [friend, setFriend] = useState("");
  const [lines, setLines] = useState<EditLine[]>(
    initialLines?.map((l) => {
      const n = parseAmt(l.amount);
      return { amount: n < 0 ? String(-n) : l.amount, category: l.category, offset: n < 0 };
    }) ?? [blank(), blank()],
  );
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [pickerFor, setPickerFor] = useState<number | null>(null);

  // Parts are summed with their sign so a credit part is honored: e.g. Food
  // 100 − Fast Food 20 = 80, letting the books show the full $100 of food even
  // though only $80 actually left the account. save() keeps credits too, so
  // the booked children still sum back to the parent.
  const signed = (l: EditLine) => (l.offset ? -1 : 1) * parseAmt(l.amount);
  const net = Math.round(lines.reduce((s, l) => s + signed(l), 0) * 100) / 100;
  const remainder = Math.round((abs - net) * 100) / 100;
  const balanced = Math.abs(remainder) < 0.005;
  const plusTotal = lines.filter((l) => !l.offset).reduce((s, l) => s + parseAmt(l.amount), 0);
  const minusTotal = lines.filter((l) => l.offset).reduce((s, l) => s + parseAmt(l.amount), 0);

  // The amount that would balance the first empty line, if one exists.
  const fill = (() => {
    // Only once something's typed — filling the whole amount into the first
    // of two blank lines isn't a split.
    const i = lines.findIndex((l) => !l.amount.trim());
    if (i < 0 || balanced || !lines.some((l) => l.amount.trim())) return null;
    const need = lines[i].offset ? -remainder : remainder;
    return need > 0 ? { i, need: Math.round(need * 100) / 100 } : null;
  })();

  // Words for the two directions. Money out: the normal side is what I owed
  // them; the credit side is what they owed me. Money in: the reverse.
  const who = friend.trim() || "them";
  const Who = friend.trim() || "They";
  const sideLabel = (offset: boolean) =>
    (isNegative !== offset) ? `I owed ${who}` : `${Who} owed me`;

  function updateLine(i: number, patch: Partial<EditLine>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function removeLine(i: number) {
    setLines((prev) => prev.filter((_, idx) => idx !== i));
  }

  function switchMode(next: "category" | "friend") {
    setMode(next);
    setError(null);
    // Going to "with a friend" with nothing typed yet: start with one line on
    // each side, which is the common case (I owed X, they owed me Y).
    if (next === "friend" && lines.every((l) => !l.amount.trim() && !l.category) && !lines.some((l) => l.offset)) {
      setLines([blank(false), blank(true)]);
    }
  }

  function save() {
    if (!balanced) {
      setError(`Parts must net to ${money(abs)} — ${money(remainder)} ${remainder > 0 ? "still to place" : "too much"}.`);
      return;
    }
    // Drop blank/zero lines so we never insert a $0.00 child, but keep
    // credits — the sign is applied relative to the parent's direction.
    const splits = lines
      .map((l) => ({ raw: signed(l), category: l.category || null, offset: l.offset }))
      .filter((l) => l.raw !== 0)
      .map((l) => ({
        amount: isNegative ? -l.raw : l.raw,
        category: l.category,
        note: mode === "friend" ? sideLabel(l.offset) : null,
      }));
    if (splits.length < 2) {
      setError("Add at least two parts with an amount.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await splitTransaction(txId, splits);
      if (
        res.error === SPLIT_ERR_ALREADY_PARENT ||
        res.error === SPLIT_ERR_ALREADY_CHILD
      ) {
        // UI pre-check should already have warned, but the server is the
        // authoritative gate. Confirm one more time, then retry with
        // allowReSplit so the action proceeds.
        const msg =
          res.error === SPLIT_ERR_ALREADY_PARENT
            ? "This transaction is already split. Replace the existing split with this new one?"
            : "This row is one portion of an existing split. Split it further anyway?";
        if (!confirm(msg)) return;
        const retry = await splitTransaction(txId, splits, { allowReSplit: true });
        if (retry.error) { setError(retry.error); return; }
        onSaved?.();
        onClose();
        return;
      }
      if (res.error) { setError(res.error); return; }
      onSaved?.();
      onClose();
    });
  }

  function lineRow(line: EditLine, i: number, showSign: boolean) {
    return (
      <div key={i} className="flex items-center gap-2">
        {showSign && (
          <button
            type="button"
            onClick={() => updateLine(i, { offset: !line.offset })}
            title={line.offset ? "Credit — subtracts. Tap to make it add." : "Adds. Tap to make it a credit."}
            aria-label={line.offset ? "Subtracts" : "Adds"}
            className={`shrink-0 w-7 h-7 rounded-full text-sm font-bold flex items-center justify-center transition-colors ${
              line.offset ? "bg-neg/10 text-neg" : "bg-surface text-muted"
            }`}
          >
            {line.offset ? "−" : "+"}
          </button>
        )}
        <label className="shrink-0 w-[6.5rem] h-11 flex items-center gap-1 rounded-xl bg-surface px-3 border border-transparent focus-within:bg-card focus-within:border-ring focus-within:ring-4 focus-within:ring-[var(--accent-soft)] transition-colors">
          <span className="text-faint text-[15px]">$</span>
          <input
            type="text"
            inputMode="decimal"
            value={line.amount}
            onChange={(e) => updateLine(i, { amount: e.target.value })}
            placeholder={fill?.i === i ? fill.need.toFixed(2) : "0.00"}
            className="w-full min-w-0 bg-transparent text-[15px] font-semibold tabular-nums text-foreground placeholder:text-faint placeholder:font-normal focus:outline-none"
          />
        </label>
        <button
          type="button"
          onClick={() => setPickerFor(i)}
          className="flex-1 min-w-0 h-11 rounded-xl border border-border bg-card px-3 text-left text-[14px] hover:bg-surface/60 flex items-center gap-1.5 transition-colors"
          title={line.category || "Pick a category"}
        >
          <span className="min-w-0 flex-1 truncate">
            {line.category ? (
              (() => {
                const [parent, sub] = splitCategory(line.category);
                return sub ? (
                  <><span className="text-faint">{parent} › </span><span className="font-medium text-foreground">{sub}</span></>
                ) : (
                  <span className="font-medium text-foreground">{parent}</span>
                );
              })()
            ) : (
              <span className="text-faint">Category</span>
            )}
          </span>
          <svg className="w-4 h-4 shrink-0 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>
        {lines.length > 2 && (
          <button
            type="button"
            onClick={() => removeLine(i)}
            aria-label="Remove part"
            className="shrink-0 w-7 h-7 rounded-full text-faint hover:text-neg hover:bg-neg/10 flex items-center justify-center"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    );
  }

  function addButton(offset: boolean, label = "Add part") {
    return (
      <button
        type="button"
        onClick={() => setLines((prev) => [...prev, blank(offset)])}
        className="inline-flex items-center gap-1 text-[13px] font-semibold text-accent hover:text-accent-hover"
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
        </svg>
        {label}
      </button>
    );
  }

  // In friend mode the "normal" side (same direction as the transaction)
  // comes first, then the credits.
  const sides: boolean[] = [false, true];

  const panel = (
    <>
      <div
        className="fixed inset-0 z-[9998] bg-black/30 backdrop-blur-[2px]"
        onClick={() => { if (pickerFor == null) onClose(); }}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-label="Split transaction"
        style={{
          marginBottom: keyboardOffset,
          maxHeight: `calc(100dvh - ${keyboardOffset}px - max(24px, env(safe-area-inset-top)))`,
        }}
        className="fixed z-[9999] inset-x-0 bottom-0 bg-card rounded-t-[1.75rem] shadow-2xl flex flex-col overflow-hidden sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:w-[30rem] sm:rounded-3xl"
      >
        <SheetGrabber />
        <SheetHeader
          title={`Split ${money(abs)}`}
          subtitle={payee || undefined}
          onClose={onClose}
        />

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-3">
          {/* Mode switch */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-surface mb-4" role="tablist">
            {([
              ["category", "By category"],
              ["friend", "With a friend"],
            ] as const).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={`h-9 rounded-lg text-[14px] font-semibold transition-all ${
                  mode === m ? "bg-card text-foreground shadow-sm" : "text-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "category" ? (
            <div className="space-y-2">
              {lines.map((line, i) => lineRow(line, i, lines.some((l) => l.offset)))}
              <div className="pt-1">{addButton(false)}</div>
            </div>
          ) : (
            <div className="space-y-4">
              <label className="block">
                <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-faint mb-1.5">Who</span>
                <input
                  type="text"
                  value={friend}
                  onChange={(e) => setFriend(e.target.value)}
                  placeholder="e.g. Hector"
                  autoCapitalize="words"
                  className="w-full h-11 rounded-xl bg-surface px-3.5 text-base text-foreground placeholder:text-faint border border-transparent focus:outline-none focus:bg-card focus:border-ring focus:ring-4 focus:ring-[var(--accent-soft)] transition-colors"
                />
              </label>
              {sides.map((offset) => {
                const idxs = lines.map((l, i) => (l.offset === offset ? i : -1)).filter((i) => i >= 0);
                const total = offset ? minusTotal : plusTotal;
                return (
                  <div key={String(offset)} className={`rounded-2xl border p-3 ${offset ? "border-neg/20 bg-neg/[0.03]" : "border-border"}`}>
                    <div className="flex items-baseline justify-between mb-2">
                      <span className="text-[13px] font-semibold text-foreground">{sideLabel(offset)}</span>
                      <span className={`text-[13px] font-semibold tabular-nums ${offset ? "text-neg" : "text-muted"}`}>
                        {offset ? "−" : ""}{money(total)}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {idxs.map((i) => lineRow(lines[i], i, false))}
                    </div>
                    <div className="pt-2">{addButton(offset, idxs.length ? "Add another" : "Add")}</div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Running total */}
          <div className={`mt-4 rounded-2xl px-4 py-3 flex items-center gap-3 ${balanced ? "bg-pos/10" : "bg-surface"}`}>
            <div className="min-w-0 flex-1 text-[13px] tabular-nums text-muted truncate">
              {minusTotal > 0 ? (
                <>
                  {money(plusTotal)} <span className="text-neg">− {money(minusTotal)}</span> ={" "}
                  <span className="font-semibold text-foreground">{money(net)}</span>
                </>
              ) : (
                <>
                  <span className="font-semibold text-foreground">{money(net)}</span> of {money(abs)}
                </>
              )}
            </div>
            {balanced ? (
              <span className="shrink-0 inline-flex items-center gap-1 text-[13px] font-semibold text-pos">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                </svg>
                Matches
              </span>
            ) : fill ? (
              <button
                type="button"
                onClick={() => updateLine(fill.i, { amount: fill.need.toFixed(2) })}
                className="shrink-0 h-8 px-3 rounded-full bg-card border border-border text-[13px] font-semibold text-accent shadow-sm"
              >
                Fill {money(fill.need)}
              </button>
            ) : (
              <span className="shrink-0 text-[13px] font-semibold text-warn tabular-nums">
                {money(remainder)} {remainder > 0 ? "left" : "over"}
              </span>
            )}
          </div>

          {error && <p className="mt-2 text-[13px] text-neg">{error}</p>}
        </div>

        <div className="shrink-0 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-border bg-card">
          <button
            type="button"
            onClick={save}
            disabled={isPending}
            className="w-full h-12 rounded-xl bg-accent text-white text-[15px] font-semibold hover:bg-accent-hover disabled:opacity-50 transition-colors"
          >
            {isPending ? "Saving…" : "Save split"}
          </button>
        </div>
      </div>
    </>
  );

  return typeof window !== "undefined" ? (
    <>
      {createPortal(panel, document.body)}
      {pickerFor != null && createPortal(
        <SplitCategoryPicker
          categories={pickerCategories}
          current={lines[pickerFor]?.category ?? ""}
          onPick={(c) => {
            if (pickerFor != null) updateLine(pickerFor, { category: c });
            setPickerFor(null);
          }}
          onClose={() => setPickerFor(null)}
        />,
        document.body,
      )}
    </>
  ) : null;
}

function SplitCategoryPicker({
  categories,
  current,
  onPick,
  onClose,
}: {
  categories: string[];
  current: string;
  onPick: (c: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  // null while the list is showing; otherwise the "New category" form is open
  // and this is what it goes under ("" = a main category).
  const [draftParent, setDraftParent] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function createAndPick(name: string) {
    onPick(name);
    // Persist so it becomes a normal pickable category next time.
    void addCustomCategory(name);
  }

  const trimmed = search.trim();
  const lower = trimmed.toLowerCase();
  // True when the typed text already names an existing category (case-insensitive),
  // so we don't offer a redundant "+ Use" row for something already in the list.
  const hasExactMatch = !!trimmed && categories.some((c) => c.toLowerCase() === lower);
  // Same hierarchical matching as the main category picker: a hit on the
  // subcategory part ranks above a hit on the parent. Synonym-aware, so
  // "hotel" and "plane" find the right buckets.
  const terms = expandSearchTerms(search);
  const anyTerm = (s: string) => terms.some((t) => s.includes(t));
  const filtered = (() => {
    if (!lower) return categories;
    type Hit = { c: string; rank: number };
    const hits: Hit[] = [];
    for (const c of categories) {
      const [parent, sub] = splitCategory(c);
      const inSub = !!sub && anyTerm(sub.toLowerCase());
      const inParent = anyTerm(parent.toLowerCase());
      const inFull = anyTerm(c.toLowerCase());
      if (!inSub && !inParent && !inFull) continue;
      hits.push({ c, rank: inSub ? 0 : inParent ? 1 : 2 });
    }
    hits.sort((a, b) => a.rank - b.rank || a.c.localeCompare(b.c));
    return hits.map((h) => h.c);
  })();

  return (
    <>
      <div className="fixed inset-0 z-[10000] bg-black/30" onClick={onClose} aria-hidden="true" />
      <div className="fixed left-3 right-3 top-1/2 -translate-y-1/2 z-[10001] mx-auto max-w-md bg-card rounded-3xl shadow-2xl flex flex-col max-h-[75vh] overflow-hidden">
        <div className="pt-3">
          <SheetHeader
            title="Pick a category"
            subtitle={current ? <>Now: <span className="text-muted">{(() => {
              const [parent, sub] = splitCategory(current);
              return sub ? <>{parent} › {sub}</> : parent;
            })()}</span></> : undefined}
            onClose={onClose}
          />
        </div>
        <div className="px-4 pb-3 border-b border-border">
          <SheetSearchInput
            ref={inputRef}
            value={search}
            onChange={(v) => { setSearch(v); setDraftParent(null); }}
          />
        </div>
        <div className="flex-1 overflow-y-auto py-1">
          {draftParent !== null ? (
            <NewPersonalCategoryForm
              categories={categories}
              initialParent={draftParent}
              onCreate={createAndPick}
              onCancel={() => setDraftParent(null)}
            />
          ) : (<>
          <button
            type="button"
            onClick={() => onPick("")}
            className={`w-full text-left px-4 py-2.5 text-[15px] hover:bg-surface/70 ${
              current === "" ? "text-accent font-semibold bg-[var(--accent-soft)]" : "text-muted"
            }`}
          >
            Uncategorized
          </button>
          {trimmed && !hasExactMatch && (
            <button
              type="button"
              onClick={() => createAndPick(trimmed)}
              className="w-full text-left px-4 py-2.5 text-[15px] text-accent hover:bg-surface/70 font-semibold"
            >
              + Use “{trimmed}”
            </button>
          )}
          {filtered.length === 0 ? (
            !trimmed && <p className="text-xs text-faint px-3 py-3 italic">No matches</p>
          ) : (
            filtered.map((c) => {
              const [parent, sub] = splitCategory(c);
              const active = c === current;
              return (
                <div
                  key={c}
                  className={`group flex items-center pr-3 ${
                    active ? "text-accent font-semibold bg-[var(--accent-soft)]" : "text-foreground hover:bg-surface/70"
                  }`}
                >
                <button
                  type="button"
                  onClick={() => onPick(c)}
                  className="flex-1 min-w-0 text-left px-4 py-2.5 text-[15px]"
                >
                  {sub ? (
                    <span className="flex items-baseline gap-1.5">
                      <span className="text-faint">{parent}</span>
                      <svg className="w-3 h-3 inline shrink-0 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                      <span className="font-medium truncate">{sub}</span>
                    </span>
                  ) : (
                    parent
                  )}
                </button>
                <AddUnderButton parentPath={c} onStart={() => setDraftParent(c)} />
                </div>
              );
            })
          )}
          {/* Always-there way in when the typed "+ Use" line above isn't showing. */}
          {!(trimmed && !hasExactMatch) && (
            <NewCategoryRow onStart={() => setDraftParent("")} />
          )}
          </>)}
        </div>
      </div>
    </>
  );
}