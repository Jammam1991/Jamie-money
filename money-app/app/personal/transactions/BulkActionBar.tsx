"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useBulkSelect } from "./BulkSelectContext";
import { useScrollAnchor } from "@/lib/use-scroll-anchor";
import { CATEGORY_CATALOG } from "@/lib/plaid-category";
import { rankCategorySearch } from "@/lib/category-search";
import {
  bulkUpdateCategoryWithUndo,
  bulkUpdateCategoryAndReviewedWithUndo,
  bulkDeleteTransactionsWithUndo,
  bulkSetExclusionWithUndo,
  bulkSetReviewedWithUndo,
  bulkSetConfidenceWithUndo,
  bulkSetBusinessRelatedWithUndo,
  bulkSendPersonalToBusiness,
  bulkUndoSendPersonalToBusiness,
  restoreTransactions,
  restoreTxFields,
  type BusinessCategoryOpt,
} from "./actions";
import { useUndo, throwIfFailed } from "@/lib/undo-context";
import {
  BulkMenu,
  BulkMenuBack,
  BulkMenuChip,
  BulkMenuChipRow,
  BulkMenuDivider,
  BulkMenuItem,
  BulkMenuSection,
} from "@/components/BulkMenu";

const BIZ_CLASS_LABELS: Record<string, string> = {
  income: "Income",
  other_income: "Other Income",
  cogs: "Cost of Goods Sold",
  expense: "Expense",
  other_expense: "Other Expense",
  asset: "Bank & Credit Cards",
  liability: "Liabilities",
  equity: "Equity",
};
const BIZ_CLASS_ORDER = ["income", "other_income", "cogs", "expense", "other_expense", "asset", "liability", "equity"];
const leafOf = (path: string) => (path.includes(":") ? path.split(":").pop()!.trim() : path);

type ConfidenceLevel = "high" | "medium" | "low";

// Recategorizing is undoable, so a handful of rows fires straight away and stays
// fast for normal triage. Past this many rows it stages a confirmation showing
// the count instead: on 08/12/2026 a single click dropped one category onto 379
// rows spanning 14 merchants, and nothing on screen said so until the books were
// read weeks later. The provider now also prunes a selection when the filter
// changes; this is the second line of defence for a selection that is genuinely
// that large but not what the user meant.
const CONFIRM_CATEGORY_ABOVE = 25;

// Same colors as the per-row ConfidencePicker, so a level reads the same
// everywhere on both the Personal and Business sides.
const CONFIDENCE_LEVELS: { value: ConfidenceLevel; label: string; cls: string }[] = [
  { value: "high", label: "High", cls: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 hover:bg-emerald-500/20" },
  { value: "medium", label: "Med", cls: "bg-amber-500/10 text-amber-800 border-amber-500/30 hover:bg-amber-500/20" },
  { value: "low", label: "Low", cls: "bg-rose-500/10 text-rose-700 border-rose-500/30 hover:bg-rose-500/20" },
];

// Same little indigo square as the per-row "B" button, so the bulk action reads
// as the same tag rather than a new concept.
function BTag({ muted }: { muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={`shrink-0 w-4 h-4 rounded-[3px] border text-[9px] font-bold leading-none flex items-center justify-center ${
        muted
          ? "border-border text-faint"
          : "bg-indigo-500/25 border-indigo-400/50 text-indigo-700"
      }`}
    >
      B
    </span>
  );
}

/**
 * Reserves scroll space at the bottom of the list while the floating
 * BulkActionBar is visible, so the last rows aren't hidden behind it.
 * Renders nothing when not selecting (no permanent gap).
 */
export function BulkActionBarSpacer() {
  const { isSelecting, selectedIds } = useBulkSelect();
  if (!isSelecting || selectedIds.size === 0) return null;
  return <div aria-hidden className="h-32" />;
}

export function BulkActionBar({
  categories,
  businessCategories = [],
  topCategories = [],
}: {
  categories: string[];
  businessCategories?: BusinessCategoryOpt[];
  topCategories?: string[];
}) {
  const { isSelecting, selectedIds, stopSelecting, selectAll, clearAll } = useBulkSelect();
  const { reserveUndo, settleUndo, cancelUndo } = useUndo();
  const router = useRouter();
  // Only one drop-down is open at a time; the Actions menu drills down into the
  // Send-to-Business panels instead of opening a second popover.
  const [menu, setMenu] = useState<null | "category" | "actions">(null);
  const [actionsView, setActionsView] = useState<"root" | "biz">("root");
  const [catSearch, setCatSearch] = useState("");
  const [markReviewedWithCat, setMarkReviewedWithCat] = useState(false);
  const [bizSearch, setBizSearch] = useState("");
  const [markReviewedWithBiz, setMarkReviewedWithBiz] = useState(false);
  // Picking a business category no longer fires immediately — it stages a
  // confirmation showing how many rows are about to be booked to the business
  // P&L. Sending to Business is tedious to reverse, and a stale/"select all"
  // selection could otherwise silently push far more rows than the user meant
  // (e.g. selecting 5 but sending 51). Surfacing the count here is the guard.
  const [pendingBiz, setPendingBiz] = useState<{ id: string; leaf: string } | null>(null);
  // Staged category pick, awaiting confirmation — see CONFIRM_CATEGORY_ABOVE.
  const [pendingCat, setPendingCat] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Bulk actions call revalidatePath, which re-renders the list from a fresh
  // query — rows the active filter now drops disappear and layout shifts. Anchor
  // on a surviving row so the list stays where the user left it.
  const snapshotScroll = useScrollAnchor(isPending, selectedIds);

  if (!isSelecting || selectedIds.size === 0) return null;

  const count = selectedIds.size;
  const ids = Array.from(selectedIds);
  const plural = count !== 1 ? "s" : "";
  // Always include CATEGORY_CATALOG entries so built-in categories like
  // "Dining & Drinks:Restaurants" appear even if they're absent from the
  // categories prop (e.g. when the account-specific view passes a short list).
  const allCategories = [...new Set([...CATEGORY_CATALOG, ...categories])].sort();
  const topFiltered = rankCategorySearch(topCategories, catSearch, (c) => c);
  const topSet = new Set(topFiltered);
  const filtered = rankCategorySearch(
    allCategories.filter((c) => !topSet.has(c)),
    catSearch,
    (c) => c,
  );
  const bizLower = bizSearch.trim().toLowerCase();
  const bizFiltered = bizLower
    ? rankCategorySearch(businessCategories, bizSearch, (a) => [a.path, leafOf(a.path)])
    : businessCategories;

  function closeMenus() {
    setMenu(null);
    setActionsView("root");
    setPendingBiz(null);
    setPendingCat(null);
  }

  // Small selections apply straight away; large ones stage a confirmation.
  function pickCategory(cat: string) {
    if (count > CONFIRM_CATEGORY_ABOVE) setPendingCat(cat);
    else handleMoveToCategory(cat);
  }

  // Each handler claims its undo slot synchronously (in click order) before the
  // awaited server call, then settles or cancels it once the result is known —
  // otherwise concurrent in-flight actions land on the undo stack in
  // server-response order and undo could revert an older action.
  function handleSendToBiz(catId: string, leaf: string) {
    const alsoReviewed = markReviewedWithBiz;
    const undoId = reserveUndo(`Sent ${count} transaction${plural} to Business (${leaf})`);
    snapshotScroll();
    startTransition(async () => {
      const res = await bulkSendPersonalToBusiness(ids, catId);
      closeMenus();
      setBizSearch("");
      setMarkReviewedWithBiz(false);
      if (res.error) {
        cancelUndo(undoId);
        alert(res.error);
        return;
      }
      if (res.sent > 0) {
        // Only the rows actually sent this time: skipped rows keep their
        // earlier business booking, so neither the reviewed-mark nor the
        // undo may touch them.
        const sentIds = res.sentIds;
        if (alsoReviewed) {
          await bulkSetReviewedWithUndo(sentIds, true);
        }
        stopSelecting();
        const suffix = alsoReviewed ? " and marked reviewed" : "";
        const dupes = res.duplicatesSkipped ?? 0;
        // Split the skip reason: already-sent rows are routine, but rows the
        // business books already hold from another importer mean a near-miss
        // double-credit to Due to Chris — name those explicitly.
        const alreadySent = res.alreadySentSkipped ?? Math.max(0, res.skipped - dupes);
        const other = Math.max(0, res.skipped - dupes - alreadySent);
        const parts: string[] = [];
        if (alreadySent > 0) parts.push(`${alreadySent} already sent`);
        if (dupes > 0) parts.push(`${dupes} already in the business books`);
        if (other > 0) parts.push(`${other} skipped`);
        const skippedNote = parts.length ? ` (skipped ${parts.join(", ")})` : "";
        settleUndo(
          undoId,
          async () => {
            throwIfFailed(await bulkUndoSendPersonalToBusiness(sentIds));
            router.refresh();
          },
          `Sent ${res.sent} transaction${res.sent !== 1 ? "s" : ""} to Business (${leaf})${suffix}${skippedNote}`,
        );
      } else if (res.skipped > 0) {
        cancelUndo(undoId);
        const dupes = res.duplicatesSkipped ?? 0;
        const already = res.alreadySentSkipped ?? Math.max(0, res.skipped - dupes);
        // Two very different reasons, and conflating them is what made rows look
        // "already sent" while showing no → B badge: `already` means this exact
        // row has its own mirror (badge shows), `dupes` means a same-date,
        // same-amount entry exists from somewhere else — often a mirror left
        // behind by a personal row that a duplicate cleanup deleted.
        const lines: string[] = ["Nothing sent."];
        if (already > 0) {
          lines.push(
            `${already} transaction${already !== 1 ? "s were" : " was"} already sent to Business (they show the → B badge).`,
          );
        }
        if (dupes > 0) {
          lines.push(
            `${dupes} transaction${dupes !== 1 ? "s" : ""} match an entry already on the business books by date and amount — booked from another source, not from ${dupes !== 1 ? "these rows" : "this row"}, so ${dupes !== 1 ? "they show" : "it shows"} no → B badge. Sending would credit Due to Chris twice.`,
          );
        }
        alert(lines.join("\n\n"));
      } else {
        cancelUndo(undoId);
      }
    });
  }

  // No undo is registered here: the per-row business categories are deleted by
  // the undo itself and no existing action returns them, so a faithful re-send
  // isn't possible. Better no button than a dead one.
  function handleUndoSend() {
    closeMenus();
    snapshotScroll();
    startTransition(async () => {
      await bulkUndoSendPersonalToBusiness(ids);
      stopSelecting();
      router.refresh();
    });
  }

  function handleMoveToCategory(cat: string) {
    const suffix = markReviewedWithCat ? ` and marked reviewed` : "";
    const undoId = reserveUndo(`Moved ${count} transaction${plural} to ${cat}${suffix}`);
    snapshotScroll();
    startTransition(async () => {
      const res = markReviewedWithCat
        ? await bulkUpdateCategoryAndReviewedWithUndo(ids, cat, true)
        : await bulkUpdateCategoryWithUndo(ids, cat);
      closeMenus();
      setCatSearch("");
      setMarkReviewedWithCat(false);
      // A refused move (e.g. some rows are on the very account picked as the
      // transfer target) used to leave the rows unchanged with no word why.
      if (res.error) alert(res.error);
      if (!res.error && res.prior?.length) {
        const prior = res.prior;
        settleUndo(undoId, async () => {
          throwIfFailed(await restoreTxFields(prior));
          router.refresh();
        });
      } else {
        cancelUndo(undoId);
      }
    });
  }

  function handleDelete() {
    closeMenus();
    if (!confirm(`Delete ${count} transaction${plural}?`)) return;
    const undoId = reserveUndo(`Deleted ${count} transaction${plural}`);
    snapshotScroll();
    startTransition(async () => {
      const res = await bulkDeleteTransactionsWithUndo(ids);
      stopSelecting();
      // Without this a refused delete (e.g. a split leg) just left the rows in
      // place with no explanation.
      if (res.error) alert(res.error);
      if (!res.error && res.snapshots?.length) {
        const snapshots = res.snapshots;
        settleUndo(undoId, async () => {
          throwIfFailed(await restoreTransactions(snapshots));
          router.refresh();
        });
      } else {
        cancelUndo(undoId);
      }
    });
  }

  function handleSetReviewed(reviewed: boolean) {
    closeMenus();
    const undoId = reserveUndo(
      reviewed ? `Marked ${count} transaction${plural} reviewed` : `Marked ${count} transaction${plural} unreviewed`,
    );
    snapshotScroll();
    startTransition(async () => {
      const res = await bulkSetReviewedWithUndo(ids, reviewed);
      if (!res.error && res.prior?.length) {
        const prior = res.prior;
        settleUndo(undoId, async () => {
          throwIfFailed(await restoreTxFields(prior));
          router.refresh();
        });
      } else {
        cancelUndo(undoId);
      }
    });
  }

  function handleSetConfidence(level: ConfidenceLevel | null) {
    closeMenus();
    const undoId = reserveUndo(
      level
        ? `Set ${count} transaction${plural} to ${level} confidence`
        : `Cleared confidence on ${count} transaction${plural}`,
    );
    snapshotScroll();
    startTransition(async () => {
      const res = await bulkSetConfidenceWithUndo(ids, level);
      if (res.error) {
        cancelUndo(undoId);
        alert(res.error);
        return;
      }
      if (res.prior?.length) {
        const prior = res.prior;
        settleUndo(undoId, async () => {
          throwIfFailed(await restoreTxFields(prior));
          router.refresh();
        });
      } else {
        cancelUndo(undoId);
      }
    });
  }

  // Bulk twin of the per-row "B" button — a triage bookmark only, nothing is
  // booked to the business.
  function handleSetBusinessRelated(next: boolean) {
    closeMenus();
    const undoId = reserveUndo(
      next
        ? `Tagged ${count} transaction${plural} business related`
        : `Removed the business-related tag from ${count} transaction${plural}`,
    );
    snapshotScroll();
    startTransition(async () => {
      const res = await bulkSetBusinessRelatedWithUndo(ids, next);
      if (res.error) {
        cancelUndo(undoId);
        alert(res.error);
        return;
      }
      if (res.prior?.length) {
        const prior = res.prior;
        const n = prior.length;
        const p = n !== 1 ? "s" : "";
        settleUndo(
          undoId,
          async () => {
            throwIfFailed(await restoreTxFields(prior));
            router.refresh();
          },
          next
            ? `Tagged ${n} transaction${p} business related`
            : `Removed the business-related tag from ${n} transaction${p}`,
        );
      } else {
        cancelUndo(undoId);
      }
    });
  }

  function handleSetExclusion(exclusion: boolean) {
    closeMenus();
    const undoId = reserveUndo(
      exclusion ? `Excluded ${count} transaction${plural}` : `Included ${count} transaction${plural}`,
    );
    snapshotScroll();
    startTransition(async () => {
      const res = await bulkSetExclusionWithUndo(ids, exclusion);
      if (!res.error && res.prior?.length) {
        const prior = res.prior;
        settleUndo(undoId, async () => {
          throwIfFailed(await restoreTxFields(prior));
          router.refresh();
        });
      } else {
        cancelUndo(undoId);
      }
    });
  }

  const catConfirmPanel = pendingCat && (
    <div className="p-3 space-y-2">
      <p className="text-[12px] text-foreground font-semibold">
        Recategorize {count} transaction{count !== 1 ? "s" : ""}?
      </p>
      <p className="text-[11px] text-muted leading-snug">
        Moves all {count} to <span className="font-medium text-accent">{pendingCat}</span>.
        <span className="text-warn"> That&apos;s a lot — check the selection is what you meant.</span>
      </p>
      <div className="flex gap-1.5 pt-0.5">
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleMoveToCategory(pendingCat)}
          className="flex-1 px-2 py-1.5 rounded-md bg-accent/15 text-accent border border-accent/40 hover:bg-accent/25 text-[11px] font-semibold disabled:opacity-50"
        >
          Move {count}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => setPendingCat(null)}
          className="px-2 py-1.5 rounded-md bg-card text-muted border border-border hover:bg-surface text-[11px] font-medium disabled:opacity-50"
        >
          Back
        </button>
      </div>
    </div>
  );

  const bizConfirmPanel = pendingBiz && (
    <div className="p-3 space-y-2">
      <p className="text-[12px] text-foreground font-semibold">
        Send {count} transaction{count !== 1 ? "s" : ""} to Business?
      </p>
      <p className="text-[11px] text-muted leading-snug">
        Books {count === 1 ? "it" : "them all"} to <span className="font-medium text-blue-700">{pendingBiz.leaf}</span>{" "}
        on the business P&amp;L (offset to Due to Chris).
        {count > 10 && <span className="text-warn"> That&apos;s a lot — double-check nothing extra is selected.</span>}
      </p>
      <div className="flex gap-1.5 pt-0.5">
        <button
          type="button"
          disabled={isPending}
          onClick={() => handleSendToBiz(pendingBiz.id, pendingBiz.leaf)}
          className="flex-1 px-2 py-1.5 rounded-md bg-blue-500/15 text-blue-700 border border-blue-500/40 hover:bg-blue-500/25 text-[11px] font-semibold disabled:opacity-50"
        >
          Send {count}
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => setPendingBiz(null)}
          className="px-2 py-1.5 rounded-md bg-card text-muted border border-border hover:bg-surface text-[11px] font-medium disabled:opacity-50"
        >
          Back
        </button>
      </div>
    </div>
  );

  const bizPickerPanel = (
    <>
      <BulkMenuBack label="Send to Business" onBack={() => setActionsView("root")} />
      <div className="p-1.5 border-b border-border shrink-0 space-y-1.5">
        <p className="text-[10px] text-faint px-1">Pick one business category for all {count}:</p>
        <input
          autoFocus
          type="text"
          placeholder="Search categories…"
          value={bizSearch}
          onChange={(e) => setBizSearch(e.target.value)}
          className="w-full text-[11px] px-2 py-1 border border-border rounded outline-none focus:border-blue-400"
        />
        <label className="flex items-center gap-1.5 px-1 py-1 cursor-pointer hover:bg-surface rounded">
          <input
            type="checkbox"
            checked={markReviewedWithBiz}
            onChange={(e) => setMarkReviewedWithBiz(e.target.checked)}
            className="w-3 h-3 rounded cursor-pointer"
          />
          <span className="text-[11px] text-foreground">Also mark reviewed</span>
        </label>
      </div>
      <div className="overflow-y-auto">
        {BIZ_CLASS_ORDER.flatMap((cls) => {
          const group = bizFiltered.filter((a) => a.classification === cls);
          if (!group.length) return [];
          return [
            <div key={`hdr-${cls}`} className="px-2 pt-1.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wide text-faint bg-surface sticky top-0">
              {BIZ_CLASS_LABELS[cls] ?? cls}
            </div>,
            ...group.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setPendingBiz({ id: a.id, leaf: leafOf(a.path) })}
                className="w-full text-left px-2.5 py-1.5 text-[11px] hover:bg-blue-500/10 text-foreground hover:text-blue-700"
              >
                {leafOf(a.path)}
              </button>
            )),
          ];
        })}
        {bizFiltered.length === 0 && <p className="text-[11px] text-faint px-2 py-2">No matches</p>}
      </div>
    </>
  );

  return (
    <div data-bulk-action-bar className="fixed bottom-0 left-0 right-0 z-50 bg-card border-t border-border shadow-2xl px-3 py-2 flex items-center gap-2 text-xs flex-wrap sm:bottom-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:max-w-[calc(100vw-1.5rem)] sm:rounded-xl sm:border">
      <span className="font-semibold text-foreground shrink-0">{count} selected</span>

      {/* Select all visible on this page / clear the selection. Phone widths
          can't fit these and both drop-downs on one line, so there they move
          into the Actions menu instead. */}
      <div className="hidden sm:flex items-center gap-2">
        <button
          type="button"
          disabled={isPending}
          onClick={selectAll}
          className="px-1.5 py-1 rounded-md text-muted hover:text-foreground hover:bg-surface font-medium disabled:opacity-50 shrink-0"
        >
          All
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={() => { closeMenus(); clearAll(); }}
          className="px-1.5 py-1 rounded-md text-muted hover:text-foreground hover:bg-surface font-medium disabled:opacity-50 shrink-0"
        >
          None
        </button>
      </div>

      <div className="hidden sm:block h-4 w-px bg-border shrink-0" />

      {/* Primary action — everything else lives under Actions */}
      <BulkMenu
        label="Category"
        tone="accent"
        disabled={isPending}
        open={menu === "category"}
        onOpenChange={(o) => { setMenu(o ? "category" : null); setActionsView("root"); setPendingBiz(null); setPendingCat(null); }}
      >
        {() => pendingCat ? catConfirmPanel : (
          <>
            <div className="p-1.5 border-b border-border shrink-0 space-y-1.5">
              <input
                autoFocus
                type="text"
                placeholder="Search categories…"
                value={catSearch}
                onChange={(e) => setCatSearch(e.target.value)}
                className="w-full text-[11px] px-2 py-1 border border-border rounded outline-none focus:border-blue-400"
              />
              <label className="flex items-center gap-1.5 px-1 py-1 cursor-pointer hover:bg-surface rounded">
                <input
                  type="checkbox"
                  checked={markReviewedWithCat}
                  onChange={(e) => setMarkReviewedWithCat(e.target.checked)}
                  className="w-3 h-3 rounded cursor-pointer"
                />
                <span className="text-[11px] text-foreground">Also mark reviewed</span>
              </label>
            </div>
            <div className="overflow-y-auto">
              {topFiltered.length > 0 && (
                <>
                  <div className="px-2 pt-1.5 pb-0.5 text-[9px] font-semibold uppercase tracking-wide text-faint bg-surface sticky top-0">
                    Frequently Used
                  </div>
                  {topFiltered.map((c) => (
                    <button
                      key={`sug-${c}`}
                      type="button"
                      onClick={() => pickCategory(c)}
                      className="w-full text-left px-2.5 py-1.5 text-[11px] hover:bg-accent/10 text-foreground hover:text-accent"
                    >
                      {c}
                    </button>
                  ))}
                  {filtered.length > 0 && <div className="h-px bg-border mx-2 my-1" />}
                </>
              )}
              {filtered.length === 0 && topFiltered.length === 0 ? (
                <p className="text-[11px] text-faint px-2 py-2">No matches</p>
              ) : (
                filtered.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => pickCategory(c)}
                    className="w-full text-left px-2.5 py-1.5 text-[11px] hover:bg-accent/10 text-foreground hover:text-accent"
                  >
                    {c}
                  </button>
                ))
              )}
            </div>
          </>
        )}
      </BulkMenu>

      <BulkMenu
        label="Actions"
        disabled={isPending}
        align="right"
        open={menu === "actions"}
        onOpenChange={(o) => { setMenu(o ? "actions" : null); setActionsView("root"); setPendingBiz(null); }}
      >
        {() => {
          if (actionsView === "biz") return pendingBiz ? bizConfirmPanel : bizPickerPanel;
          return (
            <div className="overflow-y-auto py-1">
              <div className="sm:hidden">
                <BulkMenuSection label="Selection" />
                <BulkMenuItem onClick={() => { closeMenus(); selectAll(); }} disabled={isPending}>
                  Select all on this page
                </BulkMenuItem>
                <BulkMenuItem onClick={() => { closeMenus(); clearAll(); }} disabled={isPending}>
                  Clear selection
                </BulkMenuItem>
                <BulkMenuDivider />
              </div>

              <BulkMenuSection label="Review" />
              <BulkMenuItem onClick={() => handleSetReviewed(true)} disabled={isPending}>
                Mark reviewed
              </BulkMenuItem>
              <BulkMenuItem onClick={() => handleSetReviewed(false)} disabled={isPending}>
                Mark unreviewed
              </BulkMenuItem>

              <BulkMenuDivider />
              <BulkMenuSection label="Confidence" />
              <BulkMenuChipRow>
                {CONFIDENCE_LEVELS.map(({ value, label, cls }) => (
                  <BulkMenuChip
                    key={value}
                    disabled={isPending}
                    onClick={() => handleSetConfidence(value)}
                    className={cls}
                  >
                    {label}
                  </BulkMenuChip>
                ))}
                <BulkMenuChip
                  disabled={isPending}
                  onClick={() => handleSetConfidence(null)}
                  className="bg-card text-muted border-border hover:bg-surface"
                >
                  Clear
                </BulkMenuChip>
              </BulkMenuChipRow>

              <BulkMenuDivider />
              <BulkMenuSection label="Budget" />
              <BulkMenuItem onClick={() => handleSetExclusion(false)} disabled={isPending}>
                Include in budget
              </BulkMenuItem>
              <BulkMenuItem onClick={() => handleSetExclusion(true)} disabled={isPending}>
                Exclude from budget
              </BulkMenuItem>

              <BulkMenuDivider />
              <BulkMenuItem danger onClick={handleDelete} disabled={isPending}>
                Delete {count} transaction{plural}
              </BulkMenuItem>
            </div>
          );
        }}
      </BulkMenu>

      <div className="hidden sm:block h-4 w-px bg-border shrink-0" />

      <button
        type="button"
        disabled={isPending}
        onClick={() => { closeMenus(); stopSelecting(); }}
        className="ml-auto px-1.5 py-1 text-muted hover:text-foreground font-medium disabled:opacity-50 shrink-0"
        aria-label="Done selecting"
      >
        Done
      </button>

      {isPending && (
        <div className="w-3.5 h-3.5 rounded-full border-2 border-ring border-t-blue-600 animate-spin shrink-0" />
      )}
    </div>
  );
}
