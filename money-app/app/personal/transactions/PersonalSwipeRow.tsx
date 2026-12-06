"use client";

import { startTransition, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { SwipeableTxRow } from "@/components/SwipeableTxRow";
import { useKeyboardOffset } from "@/lib/useKeyboardOffset";
import { payeeInitials, cleanPayeeDisplay } from "@/lib/cashflow";
import { ReviewedToggle } from "./ReviewedToggle";
import { FlagButton } from "@/components/FlagButton";
import { TxSummaryHover } from "@/components/TxSummaryHover";
import { HoverTip } from "@/components/HoverTip";
import { CategorySourceDot, categorySourceLabel } from "./CategorySourceDot";
import { TxTitleFilter } from "@/components/TxTitleFilter";
import { SideFlowBadge } from "@/components/SideFlowBadge";
import { MintBadge } from "@/components/MintBadge";
import { setReviewedAt, updateTransaction, setFlagged, setConfidence, setBusinessRelated, sendPersonalToBusiness, undoSendPersonalToBusiness, addCustomCategory, type BusinessCategoryOpt } from "./actions";
import { NewPersonalCategoryForm } from "./NewPersonalCategoryForm";
import { NewCategoryRow, AddUnderButton, PlusIcon } from "@/components/NewCategoryParts";
import { SheetGrabber, SheetHeader, SheetSearchInput, SheetSectionLabel, CategoryChip, ChipRow, CheckIcon, CategoryPathText, splitCategoryPath } from "@/components/CategorySheetParts";
import { TX_DETAIL_EVENT, type TxDetailPayload } from "./TransactionDetailShim";
import { TX_ROW_PATCH_EVENT, type TxRowPatch, type TxRowPatchDetail } from "./tx-row-patch";
import { fmtLocalDate } from "@/lib/date-utils";
import { useBulkSelect } from "./BulkSelectContext";
import { useUndo, throwIfFailed } from "@/lib/undo-context";
import { actionErrorMessage } from "@/lib/action-error";
import { useHiddenRow, useDelayedHide } from "@/components/TxVisibility";
import { REVIEWED_UNDO_KIND } from "@/components/UndoReviewedButton";
import { isTransferToOwnAccount } from "@/lib/account-classify";

type Props = {
  txId: string;
  dateLabel: string;
  payee: string | null;
  amount: number;
  accountLabel: string;
  // Full (un-abbreviated) account name, used only in the hover-detail popup.
  accountFullLabel?: string;
  // Every spelling of the row's own account (display label + raw Plaid name).
  // A transfer can't name it, so it's left out of the chips and suggestions.
  ownAccountNames?: (string | null | undefined)[];
  category: string | null;
  // Provenance of the category — drives the small human/computer dot next to it.
  categorySource?: string | null;
  notes?: string | null;
  status: string | null;
  reviewed: boolean | null;
  reviewedAt: string | null;
  // True when this transaction is locked into a COMPLETED reconciliation
  // (reconciliation_id is set). Drives the green lock icon next to the payee.
  reconciled?: boolean;
  // True when the row came from the Mint backup (`created_via='mint-import'`)
  // rather than a bank feed / statement / hand entry. Drives the green "M".
  fromMint?: boolean;
  flagged: boolean;
  isSplit: boolean;
  isExcluded: boolean;
  // Quick triage bookmark set by the "B" swipe button — "look at this later,
  // it might belong to the business". Nothing is booked; see `sentToBusiness`
  // for the row that actually was.
  businessRelated: boolean;
  movedFromBusiness: boolean;
  sentToBusiness: boolean;
  // When the row was sent to Business, the category it was given on the business
  // side (leaf only). Displayed instead of the personal category so the row
  // reflects where the money actually landed.
  businessCategory?: string | null;
  isIncomeCategory: boolean;
  categories: string[];
  // Business chart-of-accounts options for the "Send to Business" picker.
  businessCategories: BusinessCategoryOpt[];
  // Most-likely business category for this payee, from prior "Send to Business"
  // history (normalized-payee match). Pre-highlighted at the top of the picker.
  businessSuggestion?: { id: string; path: string } | null;
  suggestions: string[];
  topCategories?: string[];
  detailHref: string;
  tags?: string[];
  confidence?: "high" | "medium" | "low" | null;
  // Active reviewed filter from the URL: "false" = "Not Rev" filter is on,
  // "true" = "Reviewed only" filter is on, undefined = no filter. Used to
  // decide whether to hide the row optimistically after a swipe-toggle.
  reviewedFilter?: "true" | "false";
  // Active confidence filter from the URL. Used to hide rows optimistically.
  confidenceFilter?: string;
  // True when the "Business related" filter is on, so un-tagging a row can
  // hide it immediately instead of leaving a stale row in a filtered list.
  businessRelatedFilter?: boolean;
};

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Green padlock shown next to the payee when a transaction is locked into a
// completed reconciliation. Uses a CSS hover tooltip (native `title` tooltips
// are unreliable in Chrome). Mirrors the lock business reconcile uses.
function ReconciledLock() {
  return (
    <span className="relative group shrink-0 inline-flex align-middle ml-1" aria-label="Reconciled">
      <svg className="w-3 h-3 text-pos" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
      </svg>
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 rounded-lg bg-inverted px-2 py-1 text-[11px] leading-snug text-white shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-150 z-50 whitespace-nowrap">
        Reconciled
      </span>
    </span>
  );
}

export function PersonalSwipeRow({
  txId,
  dateLabel: dateLabelProp,
  payee: payeeProp,
  amount: amountProp,
  accountLabel,
  accountFullLabel,
  ownAccountNames,
  category,
  categorySource,
  notes: notesProp,
  status: statusProp,
  reviewed,
  reviewedAt,
  reconciled,
  fromMint,
  flagged,
  isSplit,
  isExcluded: isExcludedProp,
  businessRelated,
  movedFromBusiness,
  sentToBusiness,
  businessCategory,
  isIncomeCategory,
  categories: categoriesProp,
  businessCategories,
  businessSuggestion,
  suggestions: suggestionsProp,
  topCategories: topCategoriesProp = [],
  detailHref,
  tags,
  confidence: confidenceProp,
  reviewedFilter,
  confidenceFilter,
  businessRelatedFilter,
}: Props) {
  const router = useRouter();
  // Never offer the row's own account as a transfer target: "Transfer:BOA
  // Personal 5788" is a top category (every card payment carries it), so it
  // showed up as a chip on BOA 5788's own rows and got picked there.
  const own = ownAccountNames ?? [accountFullLabel];
  const notOwn = (c: string) => !isTransferToOwnAccount(c, own);
  const suggestions = suggestionsProp.filter(notOwn);
  const topCategories = topCategoriesProp.filter(notOwn);
  const { isSelecting, selectedIds, toggleId, beginRowDrag, rangeToId, consumeDragClick } = useBulkSelect();
  const { recordUndo } = useUndo();
  const isSelected = selectedIds.has(txId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confPickerOpen, setConfPickerOpen] = useState(false);
  const [sendToBusinessOpen, setSendToBusinessOpen] = useState(false);
  // Row-local hide flag that also feeds the header's "N txns" badge, so the
  // count drops in step with the row vanishing from a filtered list.
  const [hidden, setHidden] = useHiddenRow(txId);
  // Marking reviewed under "Not Rev" keeps the row (checked) on screen for a
  // beat before it leaves, so you see the tick land.
  const { hideSoon, cancelHide, fadeClass } = useDelayedHide(setHidden);
  const [optimisticConfidence, setOptimisticConfidence] = useState<"high" | "medium" | "low" | null>(confidenceProp ?? null);
  const [prevConfidenceProp, setPrevConfidenceProp] = useState(confidenceProp);
  if (prevConfidenceProp !== confidenceProp) {
    setPrevConfidenceProp(confidenceProp);
    setOptimisticConfidence(confidenceProp ?? null);
  }
  // Optimistic category state — when the user picks a category via swipe,
  // we update this immediately and skip router.refresh() so the row stays
  // exactly in place. The server update happens in the background. When
  // the server data eventually catches up via the next render, sync.
  // Using the "adjust state on prop change" render-phase pattern so we
  // don't trip the no-setState-in-effect lint rule.
  const [optimisticCategory, setOptimisticCategory] = useState<string | null>(category);
  const [prevCategory, setPrevCategory] = useState<string | null>(category);
  if (prevCategory !== category) {
    setPrevCategory(category);
    setOptimisticCategory(category);
  }

  // Lifted "reviewed" state — shared by the row tint (SwipeableTxRow) and the
  // checkmark badge (ReviewedToggle), which live as siblings below. Without a
  // shared source of truth, tapping the checkmark updated only its own local
  // state and left the tint stale until the next full page refetch.
  const [optimisticReviewed, setOptimisticReviewed] = useState<boolean>(reviewed ?? false);
  const [prevReviewed, setPrevReviewed] = useState<boolean | null>(reviewed);
  if (prevReviewed !== reviewed) {
    setPrevReviewed(reviewed);
    setOptimisticReviewed(reviewed ?? false);
  }

  // Lifted "flagged" state — shared by the swipe flag action (SwipeableTxRow)
  // and the click-icon (FlagButton), which live as siblings below. Without one
  // source of truth each kept its own optimistic copy; since setFlagged does
  // not revalidate, flagging with one control left the other stale, so trying
  // to unflag with the other just re-applied the flag ("can't unflag" bug).
  const [optimisticFlagged, setOptimisticFlagged] = useState<boolean>(flagged);
  const [prevFlagged, setPrevFlagged] = useState<boolean>(flagged);
  if (prevFlagged !== flagged) {
    setPrevFlagged(flagged);
    setOptimisticFlagged(flagged);
  }

  // "Business related?" triage bookmark. Same optimistic pattern as the flag,
  // so the row's badge and the swipe button never disagree.
  const [optimisticBizRelated, setOptimisticBizRelated] = useState<boolean>(businessRelated);
  const [prevBizRelated, setPrevBizRelated] = useState<boolean>(businessRelated);
  if (prevBizRelated !== businessRelated) {
    setPrevBizRelated(businessRelated);
    setOptimisticBizRelated(businessRelated);
  }

  // Values the detail popup just saved, shown until the server render that
  // follows brings the same values down as props (which clears the override).
  // Same "adjust state on prop change" pattern as the optimistic fields above.
  const [override, setOverride] = useState<TxRowPatch | null>(null);
  const propSignature = [payeeProp, notesProp, amountProp, dateLabelProp, statusProp, isExcludedProp].join("\u0000");
  const [prevPropSignature, setPrevPropSignature] = useState(propSignature);
  if (prevPropSignature !== propSignature) {
    setPrevPropSignature(propSignature);
    setOverride(null);
  }
  useEffect(() => {
    function onPatch(e: Event) {
      const { txId: id, patch } = (e as CustomEvent<TxRowPatchDetail>).detail;
      if (id !== txId) return;
      if (patch.category !== undefined) setOptimisticCategory(patch.category);
      if (patch.flagged !== undefined) setOptimisticFlagged(patch.flagged);
      if (patch.confidence !== undefined) setOptimisticConfidence(patch.confidence);
      if (patch.reviewed !== undefined) {
        setOptimisticReviewed(patch.reviewed);
        // Same rule as the inline toggle: a row the active filter would now
        // exclude leaves the list (and the count) immediately.
        setHidden(
          (patch.reviewed && reviewedFilter === "false") ||
            (!patch.reviewed && reviewedFilter === "true"),
        );
      }
      setOverride((prev) => ({ ...prev, ...patch }));
    }
    window.addEventListener(TX_ROW_PATCH_EVENT, onPatch);
    return () => window.removeEventListener(TX_ROW_PATCH_EVENT, onPatch);
  }, [txId, reviewedFilter, setHidden]);
  const payee = override?.payee !== undefined ? override.payee : payeeProp;
  const notes = override?.notes !== undefined ? override.notes : notesProp;
  const status = override?.status !== undefined ? override.status : statusProp;
  const amount = override?.amount ?? amountProp;
  const isExcluded = override?.isExcluded ?? isExcludedProp;
  const dateLabel = override?.date
    ? fmtLocalDate(override.date, { month: "short", day: "numeric", year: "numeric" })
    : dateLabelProp;

  async function handleToggleReviewed(next: boolean) {
    // Only hide optimistically when the active filter would now exclude
    // this row. "Not Rev" (reviewedFilter === "false") hides newly-reviewed
    // rows; a Reviewed-only filter would hide newly-unreviewed rows. With
    // no filter (Included/All), the row stays visible — just tinted.
    const didHide =
      (next && reviewedFilter === "false") || (!next && reviewedFilter === "true");
    if (didHide) hideSoon();
    else cancelHide(); // toggled back before the row left
    setOptimisticReviewed(next);

    // Accept-the-suggestion: swiping an uncategorized row that's showing a
    // suggestion to "reviewed" books that category in the same gesture.
    const accepting = next && suggestionActive ? (topSuggestion as string) : null;
    const prevCat = optimisticCategory;
    if (accepting) {
      setOptimisticCategory(accepting);
      const catRes = await updateTransaction(txId, { category: accepting }).catch((e: unknown) => {
        setOptimisticCategory(prevCat);
        setOptimisticReviewed(!next);
        if (didHide) cancelHide();
        alert(actionErrorMessage(e));
        throw e;
      });
      if (catRes?.error) {
        setOptimisticCategory(prevCat);
        setOptimisticReviewed(!next);
        if (didHide) cancelHide();
        alert(`Couldn't save — change reverted.\n${catRes.error}`);
        throw new Error(catRes.error);
      }
    }

    // Same shape as the returned-error branch below, but for an action
    // that *throws* (stale page after a redeploy, dropped request). Without
    // this the row keeps the reviewed tint with nothing saved and nothing
    // said, which reads as "I tapped it and nothing happened".
    const res = await setReviewedAt(txId, next).catch((e: unknown) => {
      setOptimisticReviewed(!next);
      if (didHide) cancelHide();
      // If `accepting` ran, the category write already landed — say so
      // rather than claiming nothing changed.
      alert(
        accepting
          ? `The category saved, but the reviewed mark didn't.\n${actionErrorMessage(e)}`
          : actionErrorMessage(e),
      );
      throw e; // let SwipeableTxRow revert its optimistic tint too
    });
    if (res?.error) {
      if (accepting) {
        setOptimisticCategory(prevCat);
        await updateTransaction(txId, { category: prevCat && prevCat !== "NA" ? prevCat : null });
      }
      setOptimisticReviewed(!next);
      if (didHide) cancelHide();
      alert(`Couldn't save — change reverted.\n${res.error}`);
      throw new Error(res.error); // let SwipeableTxRow revert its optimistic tint
    }
    recordUndo(
      accepting ? `Accepted “${accepting}” & reviewed` : next ? "Marked as reviewed" : "Marked as unreviewed",
      async () => {
        setOptimisticReviewed(!next);
        if (didHide) cancelHide();
        // A refused undo puts the row back as it was and says so (it used to
        // look undone until the next refresh brought the change back).
        const undoRes = await setReviewedAt(txId, !next);
        if (undoRes?.error) {
          setOptimisticReviewed(next);
          throw new Error(undoRes.error);
        }
        if (accepting) {
          setOptimisticCategory(prevCat);
          const catRes = await updateTransaction(txId, { category: prevCat && prevCat !== "NA" ? prevCat : null });
          throwIfFailed(catRes);
        }
        // Wrapped so React keeps the already-rendered list mounted
        // during the refresh instead of flashing the route's
        // loading.tsx skeleton, which collapses the <main> scroll
        // container and clamps its scrollTop to 0.
        startTransition(() => router.refresh());
      },
      next ? REVIEWED_UNDO_KIND : undefined,
    );
  }

  async function handleBusinessRelatedToggle(next: boolean) {
    const prev = optimisticBizRelated;
    setOptimisticBizRelated(next);
    // Un-tagging while the "Business related" filter is on drops the row out
    // of the current list — hide it so the count and the list stay honest.
    const didHide = !next && !!businessRelatedFilter;
    if (didHide) setHidden(true);
    const res = await setBusinessRelated(txId, next);
    if (res?.error) {
      setOptimisticBizRelated(prev);
      if (didHide) setHidden(false);
      alert(`Couldn't save — change reverted.\n${res.error}`);
      throw new Error(res.error); // let SwipeableTxRow revert its button state
    }
    recordUndo(next ? "Tagged business related" : "Business-related tag removed", async () => {
      setOptimisticBizRelated(prev);
      if (didHide) setHidden(false);
      await setBusinessRelated(txId, prev);
    });
  }

  // Single flag toggle used by BOTH the swipe action and the click-icon.
  async function handleFlagToggle(next: boolean) {
    const prev = optimisticFlagged;
    setOptimisticFlagged(next);
    const res = await setFlagged(txId, next);
    if (res?.error) {
      setOptimisticFlagged(prev);
      alert(`Couldn't save — change reverted.\n${res.error}`);
      throw new Error(res.error); // let SwipeableTxRow revert its swipe animation
    }
    recordUndo(next ? "Transaction flagged" : "Flag removed", async () => {
      setOptimisticFlagged(prev);
      await setFlagged(txId, prev);
    });
  }

  // Category-tag detection: the "Send to Business" action re-tags the category
  // as "Boxing RX:<leaf>". We strip that prefix for display.
  const isTaggedSentToBusiness = /^Boxing\s?RX:/i.test(optimisticCategory ?? "");
  // The authoritative signal is the server-computed `sentToBusiness` prop (a real
  // mirror row exists on the business side). Use it for the visual marker so the
  // indicator survives the row being recategorized away from the "Boxing RX:" tag.
  const isSentToBusiness = isTaggedSentToBusiness || (sentToBusiness ?? false);
  // Only a real mirror row means the money actually landed on the business side.
  // A `Boxing RX:` category alone is a tag — it books nothing. Both used to draw
  // the same solid badge, so a tagged-but-never-sent row looked sent while being
  // absent from business expenses. Render those dashed instead of claiming it.
  const bizMirrorExists = sentToBusiness ?? false;
  const bizSendPending = isSentToBusiness && !bizMirrorExists;
  // Auto-suggest: when the row has no real category yet but past transactions
  // with this payee point to one, surface that top suggestion inline (styled as
  // "Suggested" — it is NOT written to the DB yet). Swiping the row to reviewed
  // accepts it: one gesture books the category and marks it reviewed, so the
  // user never has to open the picker for the common case.
  const hasRealCategory =
    isTaggedSentToBusiness || (!!optimisticCategory && optimisticCategory !== "NA");
  const topSuggestion = suggestions.find((s) => s && s !== optimisticCategory) ?? null;
  const suggestionActive = !hasRealCategory && !!topSuggestion;
  const displayCategory =
    // Sent to Business: show the category assigned on the business side (that's
    // where the money landed), not the stale personal-side category.
    isSentToBusiness && businessCategory
    ? businessCategory
    : isTaggedSentToBusiness
    ? (optimisticCategory as string).replace(/^Boxing\s?RX:/i, "")
    : optimisticCategory && optimisticCategory !== "NA"
    ? optimisticCategory
    : suggestionActive
    ? (topSuggestion as string)
    : "Uncategorized";
  const isIncome = amount > 0;
  const isPending = status?.toLowerCase() === "pending";

  // Summary shown in the hover popup over the amount — the same facts visible
  // in the full transaction detail view, condensed for a quick glance.
  const setByLabel = hasRealCategory ? categorySourceLabel(categorySource) : null;
  const summaryRows = [
    { label: "Date", value: dateLabel },
    { label: "Category", value: displayCategory },
    ...(setByLabel ? [{ label: "Set by", value: setByLabel }] : []),
    ...(accountFullLabel || accountLabel ? [{ label: "Account", value: accountFullLabel || accountLabel }] : []),
    ...(notes ? [{ label: "Notes", value: notes }] : []),
    ...(tags && tags.length > 0 ? [{ label: "Tags", value: tags.join(", ") }] : []),
  ];
  const summaryBadges = [
    isPending ? "Pending" : optimisticReviewed ? "Reviewed" : "Not Reviewed",
    ...(reconciled ? ["Reconciled"] : []),
    ...(fromMint ? ["From Mint"] : []),
    ...(optimisticFlagged ? ["Flagged"] : []),
    ...(isSplit ? ["Split"] : []),
    ...(isExcluded ? ["Excluded"] : []),
    ...(optimisticBizRelated ? ["Business related?"] : []),
    ...(isSentToBusiness ? ["Sent to Business"] : []),
    ...(movedFromBusiness ? ["From Business"] : []),
  ];

  if (hidden) return null;

  if (isSelecting) {
    return (
      <button
        type="button"
        data-txid={txId}
        onClick={(e) => {
          if (consumeDragClick()) return; // a drag just handled this row
          if (e.shiftKey) rangeToId(txId);
          else toggleId(txId);
        }}
        aria-pressed={isSelected}
        className={`pers-tx-row relative w-full text-left border-b border-border transition-colors bg-card hover:bg-surface select-none ${
          isSelected ? "ring-1 ring-inset ring-blue-500" : ""
        }`}
      >
        {optimisticReviewed && (
          <div className="absolute inset-0 pointer-events-none bg-[#22c55e]/20" aria-hidden="true" />
        )}
        <div className="relative px-4 py-2.5 flex items-start gap-3">
          <div
            style={{ touchAction: "none" }}
            onPointerDown={(e) => {
              // Start a drag-to-select sweep from the checkbox area only.
              // Touch action is disabled only here, so the rest of the row scrolls normally.
              if (e.button === 0 && !e.shiftKey) {
                e.preventDefault();
                beginRowDrag(txId, e.clientX, e.clientY);
              }
            }}
            className="flex items-center justify-center -mx-4 px-4 py-2.5"
          >
            <span
              aria-hidden="true"
              className={`mt-1 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                isSelected
                  ? "bg-blue-600 border-blue-600 text-white"
                  : "border-ring bg-card"
              }`}
            >
              {isSelected && (
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
          </div>
          <span
            aria-hidden="true"
            className="mt-0.5 w-8 h-8 rounded-xl shrink-0 grid place-items-center text-[10px] font-extrabold bg-surface text-muted"
          >
            {payeeInitials(cleanPayeeDisplay(payee))}
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-3">
              <p className="font-semibold text-[14px] text-foreground truncate leading-snug">
                {cleanPayeeDisplay(payee)}
                {isPending && (
                  <span className="relative group/pending inline-block align-middle">
                    <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-amber-400 cursor-help" />
                    <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-44 rounded-lg bg-inverted px-2 py-1 text-[11px] leading-snug normal-case text-white text-left shadow-lg opacity-0 group-hover/pending:opacity-100 pointer-events-none transition-opacity duration-150 z-50">
                      Pending — the bank hasn&apos;t fully posted this yet, so the amount or date may still change.
                    </span>
                  </span>
                )}
                {reconciled && <ReconciledLock />}
              </p>
              <span
                className={`font-extrabold text-[15px] tabular-nums shrink-0 ${
                  isIncome ? "text-pos" : "text-foreground"
                }`}
              >
                {isIncome ? "+" : amount < 0 ? "-" : ""}${fmt(Math.abs(amount))}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 mt-0.5">
              <span className="text-[12px] text-faint shrink-0">{dateLabel}</span>
              <div className="flex items-center gap-1 min-w-0 text-[12px] text-faint justify-end">
                {suggestionActive && (
                  <span className="shrink-0 text-[9px] font-bold px-1 py-0.5 rounded bg-warn/15 text-warn border border-warn/30 uppercase tracking-wide leading-none">
                    Suggested
                  </span>
                )}
                <span className={`truncate ${suggestionActive ? "italic text-muted" : ""}`}>{displayCategory}</span>
                {hasRealCategory && <CategorySourceDot source={categorySource} />}
                {accountLabel && (
                  <span className="text-faint shrink-0">· {accountLabel}</span>
                )}
                {fromMint && <MintBadge />}
                {optimisticBizRelated && (
                  <span className="shrink-0 text-[9px] font-bold px-1 py-0.5 rounded bg-indigo-500/20 text-indigo-700 border border-indigo-500/30 uppercase tracking-wide leading-none">
                    B
                  </span>
                )}
                {isSentToBusiness && <SideFlowBadge side="business" direction="to" pending={bizSendPending} />}
                {movedFromBusiness && <SideFlowBadge side="business" direction="from" />}
                {isSplit && (
                  <span className="shrink-0 text-[9px] font-bold px-1 py-0.5 rounded bg-violet-500/20 text-violet-700 border border-violet-500/30 uppercase tracking-wide leading-none">
                    S
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </button>
    );
  }

  return (
    // data-txid also tags the selecting-mode row above. Keeping it here means a
    // bulk action that exits selection mode can still find its scroll anchor.
    <div data-txid={txId} className={fadeClass}>
      <SwipeableTxRow
        reviewed={optimisticReviewed}
        flagged={optimisticFlagged}
        confidence={optimisticConfidence}
        // No tapHref: the popup opens in place on the CURRENT page rather than
        // routing to `detailHref`. On /global/transactions — where this list
        // renders as a section — detailHref points at /personal/transactions,
        // so tapping a row used to throw the user off the combined page.
        //
        // The URL is left alone. The popup gives itself a history entry so
        // Back closes it (lib/popup-history.ts); stamping ?txId= onto the URL
        // with a raw pushState is what made the list jump to the top after an
        // edit.
        onTap={() => {
          window.dispatchEvent(
            new CustomEvent(TX_DETAIL_EVENT, {
              detail: {
                txId,
                payee,
                amount,
                accountLabel,
                href: detailHref,
                fromListRow: true,
              } satisfies TxDetailPayload,
            }),
          );
        }}
        onToggleReviewed={handleToggleReviewed}
        onToggleFlag={handleFlagToggle}
        onCategorize={() => setPickerOpen(true)}
        onSetConfidence={() => setConfPickerOpen(true)}
        className="pers-tx-row border-b border-border transition-colors hover:bg-pos/10"
      >
        <div className="px-4 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1 min-w-0">
            <p className="font-semibold text-[14px] text-foreground truncate leading-snug">
              <TxTitleFilter
                payee={payee}
                title={cleanPayeeDisplay(payee) || "Transaction"}
                rows={summaryRows}
                badges={summaryBadges}
                align="left"
                detailHref={detailHref}
              >
                {cleanPayeeDisplay(payee)}
              </TxTitleFilter>
              {isPending && (
                <span className="relative group/pending inline-block align-middle">
                  <span className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-amber-400 cursor-help" />
                  <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-44 rounded-lg bg-inverted px-2 py-1 text-[11px] leading-snug normal-case text-white text-left shadow-lg opacity-0 group-hover/pending:opacity-100 pointer-events-none transition-opacity duration-150 z-50">
                    Pending — the bank hasn&apos;t fully posted this yet, so the amount or date may still change.
                  </span>
                </span>
              )}
              {reconciled && <ReconciledLock />}
            </p>
            </div>
            <div
              className="flex items-center gap-1 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <TxSummaryHover
                title={cleanPayeeDisplay(payee) || "Transaction"}
                rows={summaryRows}
                badges={summaryBadges}
                align="right"
                className="inline-flex cursor-pointer"
              >
                <span
                  className={`font-bold text-[14px] tabular-nums ${
                    isIncome ? "text-pos" : "text-foreground"
                  }`}
                >
                  {isIncome ? "+" : amount < 0 ? "-" : ""}${fmt(Math.abs(amount))}
                </span>
              </TxSummaryHover>
              <ReviewedToggle
                id={txId}
                reviewed={optimisticReviewed}
                acceptCategory={suggestionActive ? (topSuggestion as string) : null}
                currentCategory={optimisticCategory}
                onAccepted={(cat) => setOptimisticCategory(cat)}
                onToggle={handleToggleReviewed}
              />
              <FlagButton flagged={optimisticFlagged} onToggle={handleFlagToggle} />
            </div>
          </div>
          <div className="flex items-center justify-between gap-2 mt-0.5">
            <span className="text-[12px] text-faint shrink-0">{dateLabel}</span>
            <div className="flex items-center gap-1 min-w-0 text-[12px] text-faint justify-end">
              {suggestionActive ? (
                <span className="inline-flex items-center gap-1 min-w-0">
                  <span className="shrink-0 text-[9px] font-bold px-1 py-0.5 rounded bg-warn/15 text-warn border border-warn/30 uppercase tracking-wide leading-none">
                    Suggested
                  </span>
                  <span className="truncate italic text-muted">{displayCategory}</span>
                </span>
              ) : (
                <span className="truncate">{displayCategory}</span>
              )}
              {hasRealCategory && <CategorySourceDot source={categorySource} />}
              {accountLabel && (
                <span className="text-faint shrink-0">· {accountLabel}</span>
              )}
              {fromMint && <MintBadge />}
              {isSentToBusiness && !movedFromBusiness && (
                <SideFlowBadge
                  side="business"
                  direction="to"
                  pending={bizSendPending}
                  tip={
                    bizSendPending
                      ? "Tagged Boxing RX: but never sent — no business entry exists for this row, so it is NOT in business expenses. Use → B to book it."
                      : "Personal-card purchase you sent to the business — it now counts as a business expense too."
                  }
                />
              )}
              {movedFromBusiness && (
                <SideFlowBadge
                  side="business"
                  direction="from"
                  tip="Personal purchase made on a business card — moved here from the business side."
                />
              )}
              {isSplit && (
                <HoverTip
                  text="Part of a split transaction."
                  className="inline-flex shrink-0 cursor-help"
                >
                  <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-violet-500/20 text-violet-700 border border-violet-500/30 uppercase tracking-wide leading-none">
                    S
                  </span>
                </HoverTip>
              )}
            </div>
          </div>
        </div>
      </SwipeableTxRow>
      {pickerOpen && (
        <QuickCategoryPicker
          txId={txId}
          currentCategory={optimisticCategory}
          // Filtered only while the picker is open: the full list is long and
          // this row component renders once per transaction.
          categories={categoriesProp.filter(notOwn)}
          suggestions={suggestions}
          topCategories={topCategories}
          onClose={() => setPickerOpen(false)}
          onPicked={(next) => setOptimisticCategory(next)}
          onOpenFullDetail={() => {
            setPickerOpen(false);
            router.push(detailHref, { scroll: false });
          }}
        />
      )}
      {confPickerOpen && (
        <ConfidencePicker
          txId={txId}
          current={optimisticConfidence}
          confidenceFilter={confidenceFilter}
          onClose={() => setConfPickerOpen(false)}
          onPicked={(next) => {
            setOptimisticConfidence(next);
            if (confidenceFilter && next !== confidenceFilter) setHidden(true);
          }}
        />
      )}
      {sendToBusinessOpen && (
        <SendToBusinessPicker
          txId={txId}
          amount={amount}
          categories={businessCategories}
          suggestion={businessSuggestion ?? null}
          onClose={() => setSendToBusinessOpen(false)}
          onSent={() => startTransition(() => router.refresh())}
        />
      )}
    </div>
  );
}

function QuickCategoryPicker({
  txId,
  currentCategory,
  categories,
  suggestions,
  topCategories = [],
  onClose,
  onPicked,
  onOpenFullDetail,
}: {
  txId: string;
  currentCategory: string | null;
  categories: string[];
  suggestions: string[];
  topCategories?: string[];
  onClose: () => void;
  onPicked: (category: string) => void;
  onOpenFullDetail: () => void;
}) {
  const [search, setSearch] = useState("");
  // null while the list is showing; otherwise the "New category" form is open
  // and this is what it goes under ("" = a main category).
  const [draftParent, setDraftParent] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardOffset = useKeyboardOffset();
  const { recordUndo } = useUndo();

  // Deliberately NOT auto-focusing the search input. On iOS, focusing on
  // mount fires the keyboard immediately and covers the category list
  // before the user can see what's in it. The list is visible by default;
  // tapping the input is how the user opts in to typing + keyboard.
  // (Ref is kept for potential future use.)
  void inputRef;

  // Reset scroll to top whenever the search query changes so filtered
  // results are always visible at the top (not hidden below the fold).
  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [search]);

  const lower = search.trim().toLowerCase();
  const filtered = lower
    ? categories
        .filter((c) => c.toLowerCase().includes(lower))
        .sort((a, b) => {
          const aL = a.toLowerCase();
          const bL = b.toLowerCase();
          // Exact match first, then starts-with, then contains
          if (aL === lower && bL !== lower) return -1;
          if (bL === lower && aL !== lower) return 1;
          const aStarts = aL.startsWith(lower);
          const bStarts = bL.startsWith(lower);
          if (aStarts !== bStarts) return aStarts ? -1 : 1;
          return a.localeCompare(b);
        })
    : categories;

  // Only show suggestions that aren't the current category (no point re-suggesting what's set)
  const visibleSuggestions = suggestions.filter((s) => s !== currentCategory);
  // Top categories deduped against current category and payee suggestions
  const suggestionSet = new Set(visibleSuggestions);
  const visibleTopCategories = topCategories.filter(
    (c) => c !== currentCategory && !suggestionSet.has(c),
  );

  function pick(category: string) {
    // Optimistic local update — show the new category instantly and close
    // the picker so the user can keep working. The server update runs in
    // the background and we deliberately skip router.refresh() so the list
    // doesn't re-render (which was causing the row to visually jump).
    const prev = currentCategory;
    onPicked(category);
    onClose();
    startTransition(async () => {
      const res = await updateTransaction(txId, { category });
      if (res?.error) { onPicked(prev ?? ""); alert(`Couldn't save — change reverted.\n${res.error}`); return; }
    });
    recordUndo(`Categorized as ${category}`, async () => {
      onPicked(prev ?? "");
      await updateTransaction(txId, { category: prev && prev !== "NA" ? prev : null });
    });
  }

  // Bottom sheet pinned just above the iOS keyboard. Earlier attempts gave
  // the sheet an explicit height, but on iOS the dvh / visualViewport math
  // could push the footer (Cancel / More options) below the keyboard. New
  // strategy: let the sheet itself size to content, cap only the scrollable
  // list, and let the header + sticky footer wrap around it. With the
  // sheet's bottom edge fixed above the keyboard, and the footer carrying its
  // own cushion above the home indicator, the footer is reachable regardless
  // of how tall the category list wants to be.
  const sheetStyle: React.CSSProperties = {
    position: "fixed",
    left: 0,
    right: 0,
    bottom: keyboardOffset,
    // dvh tracks the dynamic viewport (URL-bar collapse), keyboardOffset
    // tracks the iOS soft keyboard via visualViewport. Together they keep
    // the sheet inside whatever's visible above the keyboard.
    maxHeight: `calc(100dvh - ${keyboardOffset}px - max(24px, env(safe-area-inset-top)))`,
    zIndex: 70,
  };

  // The full list as a tree: each main category once, its subcategories
  // tucked under it by name only. Searching flattens back to full paths.
  const groups = groupCategories(categories);

  function row(c: string, label: React.ReactNode, opts: { child?: boolean; bold?: boolean; addUnder?: boolean } = {}) {
    const active = c === currentCategory;
    return (
      <div
        key={c}
        className={`group relative flex items-center pr-3 transition-colors ${
          active ? "bg-[var(--accent-soft)]" : "hover:bg-surface/70 active:bg-surface"
        }`}
      >
        <button
          type="button"
          disabled={isPending}
          onClick={() => pick(c)}
          className={`flex-1 min-w-0 text-left py-2.5 disabled:opacity-50 flex items-center gap-2 ${
            opts.child ? "pl-9 text-[15px]" : "pl-4 text-[15px]"
          } ${active ? "text-accent font-semibold" : opts.bold ? "text-foreground font-semibold" : "text-foreground"}`}
        >
          {opts.child && (
            <span className="absolute left-[22px] top-0 bottom-0 w-px bg-border" aria-hidden="true" />
          )}
          <span className="min-w-0 truncate">{label}</span>
          {active && <CheckIcon className="w-4 h-4 text-accent ml-auto" />}
        </button>
        {opts.addUnder && <AddUnderButton parentPath={c} onStart={() => setDraftParent(c)} />}
      </div>
    );
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div
        className="fixed inset-0 z-[65] bg-black/30 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        style={sheetStyle}
        className="bg-card rounded-t-[1.75rem] shadow-2xl overflow-hidden flex flex-col"
      >
        <SheetGrabber />
        <SheetHeader
          title="Categorize"
          subtitle={currentCategory ? <>Now: <span className="text-muted">{currentCategory.replace(/:/g, " › ")}</span></> : undefined}
          onClose={onClose}
        />
        <div className="px-4 pb-3 shrink-0">
          <SheetSearchInput
            ref={inputRef}
            value={search}
            onChange={(v) => { setSearch(v); setDraftParent(null); }}
            placeholder="Search or type a new one"
          />
        </div>
        <div
          ref={listRef}
          // flex-1 + min-h-0 lets the list shrink (with its own scrollbar)
          // when the keyboard or safe-area pushes the available sheet height
          // below the list's natural content height. The shrink-0 footer
          // stays visible.
          style={{ maxHeight: "min(62dvh, 460px)" }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain"
        >
          {draftParent !== null ? (
            <NewPersonalCategoryForm
              categories={categories}
              initialParent={draftParent}
              onCreate={(name) => {
                pick(name);
                // Keep it as a normal pickable category from now on.
                void addCustomCategory(name);
              }}
              onCancel={() => setDraftParent(null)}
            />
          ) : (<>
          {!lower && visibleSuggestions.length > 0 && (
            <div className="pt-1 pb-3">
              <SheetSectionLabel>Suggested</SheetSectionLabel>
              <ChipRow>
                {visibleSuggestions.map((s) => (
                  <CategoryChip key={s} path={s} variant="suggested" disabled={isPending} onClick={() => pick(s)} />
                ))}
              </ChipRow>
            </div>
          )}
          {!lower && visibleTopCategories.length > 0 && (
            <div className="pt-1 pb-3">
              <SheetSectionLabel>Frequently used</SheetSectionLabel>
              <ChipRow>
                {visibleTopCategories.map((c) => (
                  <CategoryChip key={c} path={c} disabled={isPending} onClick={() => pick(c)} />
                ))}
              </ChipRow>
            </div>
          )}
          {!lower && (
            <div className="pt-2 border-t border-border">
              <SheetSectionLabel>All categories</SheetSectionLabel>
            </div>
          )}
          {filtered.length === 0 && search.trim() ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => pick(search.trim())}
              className="mx-4 my-2 w-[calc(100%-2rem)] text-left px-4 py-3 rounded-xl bg-[var(--accent-soft)] text-[15px] text-accent font-semibold disabled:opacity-50 flex items-center gap-2"
            >
              <PlusIcon className="w-4 h-4" />
              <span className="truncate">Use &ldquo;{search.trim()}&rdquo;</span>
            </button>
          ) : lower ? (
            <div className="pb-1">
              {filtered.map((c) => row(c, <CategoryPathText path={c} />))}
            </div>
          ) : (
            <div className="pb-1">
              {groups.map((g) =>
                g.children.length === 0 ? (
                  row(g.self ?? g.parent, g.parent, { addUnder: true })
                ) : (
                  <div key={`g-${g.parent}`} className="pt-1">
                    {g.self ? (
                      row(g.self, g.parent, { addUnder: true, bold: true })
                    ) : (
                      <div className="group flex items-center pr-3">
                        <span className="flex-1 pl-4 py-2.5 text-[15px] font-semibold text-foreground truncate">{g.parent}</span>
                        <AddUnderButton parentPath={g.parent} onStart={() => setDraftParent(g.parent)} />
                      </div>
                    )}
                    {g.children.map((c) => row(c, splitCategoryPath(c).leaf ?? c, { child: true }))}
                  </div>
                ),
              )}
            </div>
          )}
          {/* Always-there way in when the typed "Use" line above isn't showing. */}
          {!(filtered.length === 0 && search.trim()) && (
            <NewCategoryRow onStart={() => setDraftParent("")} className="px-4 py-3.5 text-[15px]" />
          )}
          </>)}
        </div>
        <div className="shrink-0 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-border bg-card">
          <button
            type="button"
            onClick={onOpenFullDetail}
            className="w-full h-11 rounded-xl text-[15px] font-medium text-muted hover:text-foreground hover:bg-surface flex items-center justify-center gap-1.5 transition-colors"
          >
            Split, notes &amp; more
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

// Groups "Parent:Sub" names under their main category, keeping first-seen
// order. `self` is set when the main category is itself pickable.
function groupCategories(categories: string[]): { parent: string; self: string | null; children: string[] }[] {
  const map = new Map<string, { parent: string; self: string | null; children: string[] }>();
  for (const c of categories) {
    const { parent, leaf } = splitCategoryPath(c);
    const key = parent.toLowerCase();
    let g = map.get(key);
    if (!g) { g = { parent, self: null, children: [] }; map.set(key, g); }
    if (leaf) g.children.push(c);
    else g.self = c;
  }
  return [...map.values()];
}

function ConfidencePicker({
  txId,
  current,
  confidenceFilter,
  onClose,
  onPicked,
}: {
  txId: string;
  current: "high" | "medium" | "low" | null;
  confidenceFilter?: string;
  onClose: () => void;
  onPicked: (next: "high" | "medium" | "low" | null) => void;
}) {
  const [isPending, startTransition] = useTransition();
  const keyboardOffset = useKeyboardOffset();
  void confidenceFilter;

  const sheetStyle: React.CSSProperties = {
    position: "fixed",
    left: 0,
    right: 0,
    bottom: keyboardOffset,
    zIndex: 70,
  };

  const levels = [
    { value: "high" as const, label: "High", dot: "bg-emerald-400", btn: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20" },
    { value: "medium" as const, label: "Medium", dot: "bg-amber-400", btn: "border-amber-500/40 bg-amber-500/10 text-amber-800 hover:bg-amber-500/20" },
    { value: "low" as const, label: "Low", dot: "bg-rose-400", btn: "border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20" },
  ];

  function pick(level: "high" | "medium" | "low" | null) {
    const prev = current;
    const next = current === level ? null : level;
    onPicked(next);
    onClose();
    startTransition(async () => {
      const res = await setConfidence(txId, next);
      if (res?.error) { onPicked(prev); alert(`Couldn't save — change reverted.\n${res.error}`); }
    });
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[65] bg-black/20" onClick={onClose} aria-hidden="true" />
      <div style={sheetStyle} className="bg-card rounded-t-2xl shadow-2xl border-t border-border overflow-hidden">
        <div className="flex justify-center pt-2 pb-1">
          <div className="w-10 h-1 rounded-full bg-surface" aria-hidden="true" />
        </div>
        <div className="px-4 pt-1 pb-2 border-b border-border">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint">Category Confidence</p>
        </div>
        <div className="px-4 py-4 flex gap-3">
          {levels.map(({ value, label, dot, btn }) => (
            <button
              key={value}
              type="button"
              disabled={isPending}
              onClick={() => pick(value)}
              className={`flex-1 flex flex-col items-center gap-2 py-4 rounded-xl border-2 font-semibold text-sm transition-colors disabled:opacity-50 ${
                current === value ? btn : "border-border bg-surface text-muted hover:bg-card"
              }`}
            >
              <span className={`w-3 h-3 rounded-full ${current === value ? dot : "bg-border"}`} />
              {label}
            </button>
          ))}
        </div>
        {current && (
          <div className="px-4 pb-3">
            <button
              type="button"
              disabled={isPending}
              onClick={() => pick(null)}
              className="w-full py-2 text-sm text-faint hover:text-muted hover:bg-surface rounded-lg transition-colors disabled:opacity-50"
            >
              Clear confidence
            </button>
          </div>
        )}
        <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 text-sm font-medium text-muted hover:text-foreground hover:bg-surface rounded-lg transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}

// Class labels + ordering for the "Send to Business" picker, mirroring the
// business-side chart-of-accounts grouping (see SendToBusinessButton).
const SEND_CLASS_LABELS: Record<string, string> = {
  income: "Income",
  other_income: "Other Income",
  cogs: "Cost of Goods Sold",
  expense: "Expense",
  other_expense: "Other Expense",
  asset: "Bank & Credit Cards",
  liability: "Liabilities",
  equity: "Equity",
};
const SEND_CLASS_ORDER = ["expense", "cogs", "other_expense", "income", "other_income", "asset", "liability", "equity"];

function bizLeafOf(path: string): string {
  return path.includes(":") ? path.split(":").pop()!.trim() : path;
}

// Bottom-sheet picker for "Send to Business". Mirrors QuickCategoryPicker's
// layout but lists business categories and, on pick, mirrors the personal row
// into the business books via sendPersonalToBusiness.
function SendToBusinessPicker({
  txId,
  amount,
  categories,
  suggestion,
  onClose,
  onSent,
}: {
  txId: string;
  amount: number;
  categories: BusinessCategoryOpt[];
  suggestion?: { id: string; path: string } | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);
  const keyboardOffset = useKeyboardOffset();

  useEffect(() => {
    listRef.current?.scrollTo({ top: 0 });
  }, [search]);

  const isRefund = amount > 0;
  const lower = search.trim().toLowerCase();
  const filtered = lower
    ? categories.filter(
        (a) => a.path.toLowerCase().includes(lower) || bizLeafOf(a.path).toLowerCase().includes(lower),
      )
    : categories;

  function pick(categoryAccountId: string) {
    if (isPending) return;
    setError(null);
    startTransition(async () => {
      const res = await sendPersonalToBusiness(txId, categoryAccountId);
      if (res.error) {
        setError(res.error);
        return;
      }
      onClose();
      onSent();
    });
  }

  const sheetStyle: React.CSSProperties = {
    position: "fixed",
    left: 0,
    right: 0,
    bottom: keyboardOffset,
    maxHeight: `calc(100dvh - ${keyboardOffset}px - max(24px, env(safe-area-inset-top)))`,
    zIndex: 70,
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <>
      <div className="fixed inset-0 z-[65] bg-black/20" onClick={onClose} aria-hidden="true" />
      <div
        style={sheetStyle}
        className="bg-card rounded-t-2xl shadow-2xl border-t border-border overflow-hidden flex flex-col"
      >
        <div className="flex justify-center pt-2 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-surface" aria-hidden="true" />
        </div>
        <div className="px-3 pb-2 border-b border-border shrink-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-faint mb-1">
            Send to Business
          </p>
          <p className="text-[11px] text-muted leading-snug mb-1.5">
            Stays on your personal card, re-tagged <span className="font-semibold">Boxing RX:…</span>.
            Books to the business P&amp;L, offset to Due to Chris.
          </p>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search categories…"
            className="w-full text-base border border-border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-400"
          />
        </div>
        <div
          ref={listRef}
          style={{ maxHeight: "min(60dvh, 420px)" }}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-1"
        >
          {!lower && suggestion && (
            <div className="px-3 pt-2 pb-3 border-b border-border mb-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint mb-1.5">
                Suggested from history
              </p>
              <button
                type="button"
                disabled={isPending}
                onClick={() => pick(suggestion.id)}
                className="w-full text-left px-3 py-2.5 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-50 flex items-center gap-2"
              >
                <svg className="w-4 h-4 text-blue-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                <span className="flex flex-col min-w-0">
                  <span className="font-semibold text-foreground truncate">{bizLeafOf(suggestion.path)}</span>
                  {suggestion.path.includes(":") && (
                    <span className="text-[11px] text-faint truncate">
                      {suggestion.path.split(":").slice(0, -1).join(" › ")}
                    </span>
                  )}
                </span>
                <span className="ml-auto shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-700 border border-blue-500/30 uppercase tracking-wide leading-none">
                  Tap to send
                </span>
              </button>
            </div>
          )}
          {SEND_CLASS_ORDER.flatMap((cls) => {
            const group = filtered.filter((a) => a.classification === cls);
            if (!group.length) return [];
            return [
              <div
                key={`hdr-${cls}`}
                className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-faint bg-surface sticky top-0"
              >
                {SEND_CLASS_LABELS[cls] ?? cls}
              </div>,
              ...group.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  disabled={isPending}
                  onClick={() => pick(a.id)}
                  className="w-full text-left px-4 py-3 text-base hover:bg-surface disabled:opacity-50 flex flex-col gap-0.5 border-b border-border last:border-b-0 text-foreground"
                >
                  <span className="font-medium">{bizLeafOf(a.path)}</span>
                  {a.path.includes(":") && (
                    <span className="text-[11px] text-faint">{a.path.split(":").slice(0, -1).join(" › ")}</span>
                  )}
                </button>
              )),
            ];
          })}
          {filtered.length === 0 && (
            <p className="text-sm text-faint px-4 py-4 italic text-center">No matching categories.</p>
          )}
        </div>
        <div className="shrink-0 px-3 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border flex items-center justify-between bg-card">
          <span className="text-[11px] text-faint">
            {isPending ? "Sending…" : error ? <span className="text-rose-700">{error}</span> : isRefund ? "Refund → business" : ""}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-2 text-sm font-medium text-muted hover:text-foreground hover:bg-surface rounded-lg"
          >
            Cancel
          </button>
        </div>
      </div>
    </>,
    document.body,
  );
}