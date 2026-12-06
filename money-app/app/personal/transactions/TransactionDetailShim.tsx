"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { TransactionDetailModal, type ModalTx } from "./TransactionDetailModal";
import type { Tag, BusinessCategoryOpt } from "./actions";
import type { TransferTarget } from "@/lib/account-classify";
import { holdListInPlace, pinListForPopup, releaseListPin } from "@/lib/use-scroll-anchor";
import {
  adoptPopupEntry,
  forgetPopupEntry,
  leavePopupEntry,
  popupEntryTxId,
  pushPopupEntry,
} from "@/lib/popup-history";

// ─── Public event contract ────────────────────────────────────────────────────

export const TX_DETAIL_EVENT = "tx-detail-open";

export type TxDetailPayload = {
  txId: string;
  payee: string | null;
  amount: number;
  accountLabel: string;
  href: string; // the row's detailHref (kept for callers; the popup doesn't navigate to it)
  // Set true for a row on a transactions list: the popup then gets its own
  // history entry (URL unchanged — see lib/popup-history.ts) so Back and the
  // iPhone swipe-back close it. Callers that just want an in-place popup — like
  // the Overview page's breakdown cards — omit this, so closing never touches
  // the host page's history and its scroll/expand state survives.
  fromListRow?: boolean;
};

// ─── Detail data shape returned by the API ───────────────────────────────────

type DetailData = {
  tx: ModalTx;
  allTags: Tag[];
  txTags: Tag[];
  suggestedCategory: string | undefined;
  accountNames: string[];
  transferTargets?: TransferTarget[];
  plaidAccountOptions?: { id: string; name: string; label: string }[];
  splitParts?: { id: string; amount: number; category: string | null }[];
  businessCategories?: BusinessCategoryOpt[];
  alreadySentToBusiness?: boolean;
};

// Details already fetched this page-load. Re-opening a row you just looked at
// (the common "wait, what was that one again?" move) then paints instantly
// instead of showing the skeleton a second time. Cleared on close, since an
// edit inside the modal makes the cached copy stale.
const detailCache = new Map<string, DetailData>();

// The payee-history suggestion, kept separately because it arrives on its own
// request and outlives a close (see fetchSuggestion).
const suggestionCache = new Map<string, string>();

// ─── State machine ────────────────────────────────────────────────────────────

// How the popup was opened, which decides how closing it cleans up:
//  - "row":   a list row; it pushed its own history entry (URL unchanged).
//  - "url":   the URL itself carries ?txId= (a link from another page).
//  - "event": an in-place popup (Overview cards) — closing touches nothing.
type OpenedVia = "row" | "url" | "event";

type ShimState =
  | { phase: "closed" }
  | { phase: "loading"; txId: string; basic: TxDetailPayload; href: string; via: OpenedVia }
  | { phase: "loading-url"; txId: string; href: string; via: OpenedVia }
  | { phase: "ready"; txId: string; data: DetailData; href: string; via: OpenedVia }
  | { phase: "error"; txId: string; href: string; via: OpenedVia };

// ─── Skeleton helpers ─────────────────────────────────────────────────────────

function SkeletonBlock({ w = "full", h = "4" }: { w?: string; h?: string }) {
  // Tailwind can't see dynamically-built class names (`w-${w}`), so size with
  // inline styles instead. Numeric values map to Tailwind's 0.25rem scale.
  return (
    <div
      className="animate-pulse bg-surface rounded"
      style={{
        width: w === "full" ? "100%" : `${Number(w) * 0.25}rem`,
        height: h === "full" ? "100%" : `${Number(h) * 0.25}rem`,
      }}
    />
  );
}

function fmt(n: number) {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ─── Loading skeleton modal ───────────────────────────────────────────────────

function LoadingSkeleton({
  basic,
  onClose,
}: {
  basic?: TxDetailPayload;
  onClose: () => void;
}) {
  return (
    <div data-tx-detail-modal className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40"
        onClick={onClose}
      />

      {/* Modal panel */}
      <div className="relative z-10 w-full sm:max-w-lg bg-card rounded-t-2xl sm:rounded-2xl shadow-2xl max-h-[92dvh] overflow-y-auto overflow-x-hidden overscroll-contain pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-0">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border sticky top-0 bg-card z-10">
          <button
            onClick={onClose}
            className="text-sm text-muted hover:text-foreground px-2 py-1 rounded"
          >
            Close
          </button>
          <button
            disabled
            className="text-sm font-semibold px-3 py-1.5 rounded-lg bg-pos/10 text-pos cursor-not-allowed"
          >
            Save
          </button>
        </div>

        {/* Body */}
        <div className="px-4 py-4 space-y-4">
          {/* Status / Reviewed row */}
          <div className="flex items-center gap-2 animate-pulse">
            <SkeletonBlock w="20" h="6" />
            <SkeletonBlock w="24" h="6" />
          </div>

          {/* Amount row — show real value if available */}
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted font-medium">Amount</span>
            {basic ? (
              <span className="text-xl font-bold tabular-nums text-foreground">
                {basic.amount > 0 ? "+" : ""}${fmt(Math.abs(basic.amount))}
              </span>
            ) : (
              <div className="animate-pulse">
                <SkeletonBlock w="24" h="7" />
              </div>
            )}
          </div>

          {/* Payee */}
          <div className="space-y-1">
            <span className="text-xs text-faint uppercase tracking-wide">Payee</span>
            {basic ? (
              <p className="text-base font-semibold text-foreground">{basic.payee ?? "—"}</p>
            ) : (
              <div className="animate-pulse">
                <SkeletonBlock w="48" h="5" />
              </div>
            )}
          </div>

          {/* Account — show real value if available */}
          <div className="space-y-1">
            <span className="text-xs text-faint uppercase tracking-wide">Account</span>
            {basic ? (
              <p className="text-sm text-foreground">{basic.accountLabel || "—"}</p>
            ) : (
              <div className="animate-pulse">
                <SkeletonBlock w="36" h="4" />
              </div>
            )}
          </div>

          {/* Date skeleton */}
          <div className="space-y-1">
            <span className="text-xs text-faint uppercase tracking-wide">Date</span>
            <div className="animate-pulse">
              <SkeletonBlock w="32" h="4" />
            </div>
          </div>

          {/* Category skeleton */}
          <div className="space-y-1">
            <span className="text-xs text-faint uppercase tracking-wide">Category</span>
            <div className="animate-pulse">
              <SkeletonBlock w="40" h="9" />
            </div>
          </div>

          {/* Notes skeleton */}
          <div className="space-y-1">
            <span className="text-xs text-faint uppercase tracking-wide">Notes</span>
            <div className="animate-pulse">
              <SkeletonBlock w="full" h="16" />
            </div>
          </div>

          {/* Tags / Recurring / etc. skeleton */}
          <div className="animate-pulse space-y-3 pt-2 border-t border-border">
            <SkeletonBlock w="28" h="4" />
            <SkeletonBlock w="full" h="8" />
            <SkeletonBlock w="32" h="4" />
            <SkeletonBlock w="full" h="8" />
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Error state modal ────────────────────────────────────────────────────────

function ErrorModal({ onClose }: { onClose: () => void }) {
  return (
    <div data-tx-detail-modal className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative z-10 w-full sm:max-w-lg bg-card rounded-t-2xl sm:rounded-2xl shadow-2xl p-6 space-y-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6">
        <p className="text-sm text-muted">Could not load transaction details. Please try again.</p>
        <button
          onClick={onClose}
          className="text-sm font-semibold px-4 py-2 rounded-lg bg-surface text-foreground hover:bg-surface"
        >
          Close
        </button>
      </div>
    </div>
  );
}

// ─── Inner component (uses useSearchParams — must be inside Suspense) ─────────

function ShimInner({ categories }: { categories: string[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTxId = searchParams.get("txId");

  const [state, setState] = useState<ShimState>({ phase: "closed" });
  // stateRef avoids stale closures in async fetch callbacks
  const stateRef = useRef<ShimState>({ phase: "closed" });

  function setShimState(next: ShimState) {
    stateRef.current = next;
    setState(next);
  }

  function handleClose() {
    const cur = stateRef.current;
    setShimState({ phase: "closed" });
    if (cur.phase === "closed") return;
    // The row may have been edited — drop the cached copy so a re-open refetches.
    detailCache.delete(cur.txId);
    if (cur.via === "row") {
      // Keep the user's spot in the list while it redraws (a Save's server
      // response lands a moment later), and pop the popup's history entry so
      // Back afterwards leaves the page instead of reopening the popup.
      holdListInPlace();
      void leavePopupEntry("personal");
      return;
    }
    if (cur.via === "url") {
      const url = new URL(cur.href, window.location.origin);
      const fromParam = url.searchParams.get("from");
      const safeFrom = fromParam && fromParam.startsWith("/") ? fromParam : null;
      if (safeFrom) {
        // Navigate back to where the user came from (e.g. personal page with card expanded)
        router.push(safeFrom, { scroll: false });
      } else {
        // Stay on the list but drop ?txId=. A real router navigation, not a
        // raw history.pushState: the router must know the URL changed, or the
        // next server round-trip makes it scroll the list to the top (see
        // lib/popup-history.ts).
        holdListInPlace();
        url.searchParams.delete("txId");
        router.replace(url.pathname + url.search, { scroll: false });
      }
    }
    // "event" opens (Overview breakdown cards) never touched the URL or history
    // to open, so closing leaves them alone — that's what lets the host page's
    // own expand/scroll state survive.
  }

  // Back/Forward landed on a row popup's history entry (or the page reloaded
  // on one): show that transaction again.
  function openFromHistory(txId: string) {
    adoptPopupEntry("personal", txId);
    pinListForPopup();
    const href = window.location.pathname + window.location.search;
    const cached = detailCache.get(txId);
    if (cached) {
      setShimState({ phase: "ready", txId, data: cached, href, via: "row" });
      return;
    }
    setShimState({ phase: "loading-url", txId, href, via: "row" });
    void fetchDetail(txId);
  }

  // The "Suggested" category is the one lookup that scans — `transactions` has
  // no payee index — so it rides in its own request instead of holding up the
  // modal. It lands a beat later and is folded into whatever is on screen; the
  // modal only adopts it while its category box is still empty.
  async function fetchSuggestion(txId: string) {
    try {
      const res = await fetch(`/api/personal/transactions/${txId}/suggest`);
      if (!res.ok) return;
      const { suggestedCategory } = (await res.json()) as { suggestedCategory: string | null };
      if (!suggestedCategory) return;

      // Recorded before anything is painted, so whichever of the two requests
      // finishes second still finds it. Unlike detailCache this survives a
      // close: it's computed from the OTHER rows sharing this payee, so
      // editing this one can't stale it.
      suggestionCache.set(txId, suggestedCategory);

      const cached = detailCache.get(txId);
      if (cached) detailCache.set(txId, { ...cached, suggestedCategory });

      const cur = stateRef.current;
      if (cur.phase !== "ready" || cur.txId !== txId) return;
      setShimState({ ...cur, data: { ...cur.data, suggestedCategory } });
    } catch {
      // A missing suggestion is not worth telling the user about.
    }
  }

  async function fetchDetail(txId: string) {
    // Both go out at once: the modal paints on the first, the suggestion
    // catches up on the second.
    if (!suggestionCache.has(txId)) void fetchSuggestion(txId);
    try {
      const res = await fetch(`/api/personal/transactions/${txId}/detail`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw: DetailData = await res.json();
      const data: DetailData = { ...raw, suggestedCategory: suggestionCache.get(txId) };
      detailCache.set(txId, data);

      // Only update if we're still showing the same transaction
      const cur = stateRef.current;
      if (cur.phase !== "loading" && cur.phase !== "loading-url") return;
      if (cur.txId !== txId) return;

      setShimState({ phase: "ready", txId, data, href: cur.href, via: cur.via });
    } catch {
      const cur = stateRef.current;
      if (cur.phase !== "loading" && cur.phase !== "loading-url") return;
      if (cur.txId !== txId) return;
      setShimState({ phase: "error", txId, href: cur.href, via: cur.via });
    }
  }

  // Re-pull detail data for an already-open modal (e.g. after a split saves)
  // and swap it in place. Unlike fetchDetail, this keeps the modal in "ready"
  // instead of routing through the loading states, so there's no flicker.
  async function refetchDetail(txId: string) {
    try {
      const res = await fetch(`/api/personal/transactions/${txId}/detail`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw: DetailData = await res.json();
      // ./detail doesn't carry the suggestion, so carry it over rather than
      // letting a refresh blank the "Suggested" chip.
      const data: DetailData = { ...raw, suggestedCategory: suggestionCache.get(txId) };

      // Only swap in if we're still showing the same transaction.
      const cur = stateRef.current;
      if (cur.phase !== "ready" || cur.txId !== txId) return;

      setShimState({ phase: "ready", txId, data, href: cur.href, via: cur.via });
    } catch {
      // Leave the current view untouched on a failed refresh.
    }
  }

  // Listen for tap events from rows
  useEffect(() => {
    function handleEvent(e: Event) {
      const payload = (e as CustomEvent<TxDetailPayload>).detail;
      if (!payload?.txId) return;

      // Already showing this tx? Skip.
      const cur = stateRef.current;
      if (cur.phase !== "closed" && cur.txId === payload.txId) return;

      const via: OpenedVia = payload.fromListRow ? "row" : "event";
      if (via === "row") {
        // Remember where the list is right now, at the tap, and keep it there
        // while the popup is open — that's the spot Save/Close returns to.
        pinListForPopup();
        // Its own history entry, so Back closes the popup. The URL stays put.
        pushPopupEntry("personal", payload.txId);
      }

      const cached = detailCache.get(payload.txId);
      if (cached) {
        setShimState({
          phase: "ready",
          txId: payload.txId,
          data: cached,
          href: payload.href,
          via,
        });
        return;
      }

      setShimState({
        phase: "loading",
        txId: payload.txId,
        basic: payload,
        href: payload.href,
        via,
      });

      void fetchDetail(payload.txId);
    }

    window.addEventListener(TX_DETAIL_EVENT, handleEvent);
    return () => window.removeEventListener(TX_DETAIL_EVENT, handleEvent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Watch URL for deep-link / direct navigation opens
  useEffect(() => {
    if (!urlTxId) return;

    const cur = stateRef.current;
    // Already showing this tx? Skip.
    if (cur.phase !== "closed" && "txId" in cur && cur.txId === urlTxId) return;

    // URL-driven open — no basic data available. Getting here means the URL
    // already carries ?txId=, so closing must manage the URL to remove it.
    const href = window.location.pathname + window.location.search;
    setShimState({ phase: "loading-url", txId: urlTxId, href, via: "url" });
    void fetchDetail(urlTxId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTxId]);

  // The URL lost its ?txId= while a URL-opened popup is showing (browser back
  // past it) — close it. Row popups never put txId in the URL, so leave them.
  useEffect(() => {
    const cur = stateRef.current;
    if (!urlTxId && cur.phase !== "closed" && cur.via === "url") {
      setShimState({ phase: "closed" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTxId]);

  // Back / Forward / the iPhone app's swipe-back, for row popups.
  useEffect(() => {
    function onPopState(e: PopStateEvent) {
      const entryTxId = popupEntryTxId(e.state, "personal");
      const cur = stateRef.current;
      if (entryTxId) {
        if (cur.phase !== "closed" && cur.txId === entryTxId) return;
        openFromHistory(entryTxId);
        return;
      }
      // Left the row popup's entry: the browser already went back, so just
      // close — and hold the list where it was while the popup comes down.
      if (cur.phase !== "closed" && cur.via === "row") {
        forgetPopupEntry("personal");
        holdListInPlace();
        detailCache.delete(cur.txId);
        setShimState({ phase: "closed" });
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Arrived on the page sitting on a row popup's entry (Back from a page the
  // popup linked to, or a reload while it was open): reopen it.
  useEffect(() => {
    const entryTxId = popupEntryTxId(window.history.state, "personal");
    if (entryTxId && !urlTxId && stateRef.current.phase === "closed") openFromHistory(entryTxId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Closed some way that didn't hand the pin over to holdListInPlace (an
  // overview-card popup) or left the page — let go of the list.
  useEffect(() => {
    if (state.phase === "closed") releaseListPin();
  }, [state.phase]);
  useEffect(
    () => () => {
      releaseListPin();
      forgetPopupEntry("personal");
    },
    [],
  );

  if (state.phase === "closed") return null;

  if (state.phase === "loading") {
    return (
      <LoadingSkeleton basic={state.basic} onClose={handleClose} />
    );
  }

  if (state.phase === "loading-url") {
    return <LoadingSkeleton onClose={handleClose} />;
  }

  if (state.phase === "error") {
    return <ErrorModal onClose={handleClose} />;
  }

  // phase === "ready"
  return (
    <TransactionDetailModal
      tx={state.data.tx}
      categories={categories}
      allTags={state.data.allTags}
      txTags={state.data.txTags}
      suggestedCategory={state.data.suggestedCategory}
      accountNames={state.data.accountNames}
      transferTargets={state.data.transferTargets}
      plaidAccountOptions={state.data.plaidAccountOptions}
      splitParts={state.data.splitParts ?? []}
      businessCategories={state.data.businessCategories ?? []}
      alreadySentToBusiness={state.data.alreadySentToBusiness ?? false}
      onRefetch={() => void refetchDetail(state.txId)}
      onClose={handleClose}
    />
  );
}

// ─── Public export (wrapped in Suspense for useSearchParams) ─────────────────

export function TransactionDetailShim({ categories }: { categories: string[] }) {
  return (
    <Suspense fallback={null}>
      <ShimInner categories={categories} />
    </Suspense>
  );
}