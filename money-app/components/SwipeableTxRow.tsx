"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

type SwipeableTxRowProps = {
  children: ReactNode;
  // True if the row is currently reviewed. Drives the highlight + toggle.
  reviewed: boolean;
  // Toggle handler: receives the next state (true = mark reviewed, false = un-mark).
  onToggleReviewed: (next: boolean) => Promise<void> | void;
  // Bump this when the parent *declined* to apply a toggle (e.g. it opened a
  // confirm prompt instead). `reviewed` didn't change, so the optimistic tint
  // would otherwise stay stuck on; a changed nonce forces it back in sync.
  reviewedNonce?: number;
  // Fired when the left-swipe "Categorize" button is tapped. The parent decides
  // what that does (open a picker on personal, navigate on business, etc.).
  // Optional — omit to hide the button entirely.
  onCategorize?: () => void;
  // Optional "Split" button alongside categorize on left-swipe.
  onSplit?: () => void;
  // Optional flag button alongside categorize on left-swipe.
  flagged?: boolean;
  onToggleFlag?: (next: boolean) => Promise<void> | void;
  // Optional exclude button on left-swipe.
  // DEPRECATED for the transaction rows (replaced by the "Send to side" button
  // below). Still rendered when `onSendToSide` is NOT supplied, so other
  // surfaces (e.g. the business bank feed) keep their exclude action.
  excluded?: boolean;
  onToggleExclude?: (next: boolean) => Promise<void> | void;
  // Optional "Send to the other side" button on left-swipe. On Personal this
  // sends the transaction to Business; on Business it sends to Personal. When
  // present it takes the slot the old "Excl" button used to occupy.
  // `next` is the desired state (true = send, false = un-send/undo).
  onSendToSide?: (next: boolean) => Promise<void> | void;
  // Short label under the send icon, e.g. "→ B" (to Business) or "→ P" (to Personal).
  sideLabel?: string;
  // Whether the transaction has already been sent to the other side. Drives the
  // button color (blue = not yet sent, muted = already sent).
  sentToSide?: boolean;
  // Optional href the row should navigate to if the user TAPS (no swipe).
  tapHref?: string;
  // Optional callback fired immediately on tap, before the router.push.
  // Use this to dispatch optimistic UI events (e.g. instant modal open).
  onTap?: () => void;
  className?: string;
  // Accent for the reviewed highlight + swipe-to-review button.
  // Personal = green (default), Business = blue.
  tint?: "green" | "blue";
  // Optional confidence quick-set. Fires when the swipe "Conf" button is tapped.
  confidence?: "high" | "medium" | "low" | null;
  onSetConfidence?: () => void;
  // Optional "Business related?" quick tag — a one-tap triage bookmark that
  // does NOT book anything (unlike onSendToSide). Rendered as the outermost
  // button so it's the first thing revealed on a short swipe.
  businessRelated?: boolean;
  onToggleBusinessRelated?: (next: boolean) => Promise<void> | void;
  // Optional "Mistake" quick-mark — opens the parent's sheet for picking ALL
  // or a partial dollar amount (see lib/pnl-lens.ts). Purely an opener; the
  // parent owns the sheet and the save.
  hasMistake?: boolean;
  onMistake?: () => void;
  // Optional "Remove from P&L" one-tap toggle (business only — it writes
  // business_transactions.pnl_hidden, which hides the row whenever the P&L is
  // set to "Slim"). Unlike onMistake this opens nothing: one tap flips it.
  pnlHidden?: boolean;
  onTogglePnlHidden?: (next: boolean) => Promise<void> | void;
};

const REVEAL_PX = 72;       // width of each action button
const FLAG_BTN_W = 64;      // width of the flag button when present
const SPLIT_BTN_W = 64;     // width of the split button when present
const EXCLUDE_BTN_W = 64;   // width of the exclude button when present
const CONF_BTN_W = 64;      // width of the confidence button when present
const PNL_BTN_W = 64;       // width of the "Remove from P&L" button when present
const BIZ_BTN_W = 56;       // width of the "B" business-related tag button
const MISTAKE_BTN_W = 64;   // width of the "Mistake" button when present
const COMMIT_PX = 140; // a deliberate (but reachable) right swipe auto-commits reviewed
const SNAP_THRESHOLD_PX = 44; // minimum swipe distance to snap open either direction
const VERTICAL_GUARD = 12;
const HORIZONTAL_START = 8;

export function SwipeableTxRow({
  children,
  reviewed,
  reviewedNonce,
  onToggleReviewed,
  onCategorize,
  onSplit,
  flagged,
  onToggleFlag,
  excluded,
  onToggleExclude,
  onSendToSide,
  sideLabel,
  sentToSide,
  tapHref,
  onTap,
  className,
  tint = "green",
  confidence,
  onSetConfidence,
  businessRelated,
  onToggleBusinessRelated,
  hasMistake,
  onMistake,
  pnlHidden,
  onTogglePnlHidden,
}: SwipeableTxRowProps) {
  const router = useRouter();
  const [dx, setDx] = useState(0);
  const [snapped, setSnapped] = useState<"none" | "left" | "right">("none");
  const [dragging, setDragging] = useState(false);
  const [optimisticReviewed, setOptimisticReviewed] = useState(reviewed);
  const [optimisticFlagged, setOptimisticFlagged] = useState(flagged ?? false);
  const [optimisticExcluded, setOptimisticExcluded] = useState(excluded ?? false);
  const [optimisticSentToSide, setOptimisticSentToSide] = useState(sentToSide ?? false);
  const [optimisticBizRelated, setOptimisticBizRelated] = useState(businessRelated ?? false);
  const [optimisticPnlHidden, setOptimisticPnlHidden] = useState(pnlHidden ?? false);

  const containerRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const startY = useRef(0);
  const locked = useRef<"none" | "h" | "v">("none");
  const moved = useRef(false);
  // Mirror of dx kept in a ref: touchend can fire before React re-renders a
  // fast flick, so reading the dx *state* there sees a stale (often 0) value
  // and the gesture gets dropped. The ref always holds the latest position.
  const dxRef = useRef(0);
  // Tracks dx at the moment the current touch gesture started, so new gestures
  // on an already-snapped row continue from the snapped position instead of
  // jumping back to 0.
  const startDxRef = useRef(0);
  // RAF throttle ID for batching rapid touchmove updates into a single render.
  // Without this, 60+ touchmove events per second each trigger a state update,
  // overwhelming the render cycle on mobile.
  const rafId = useRef<number | null>(null);

  useEffect(() => { setOptimisticReviewed(reviewed); }, [reviewed, reviewedNonce]);
  useEffect(() => { setOptimisticExcluded(excluded ?? false); }, [excluded]);
  useEffect(() => { setOptimisticSentToSide(sentToSide ?? false); }, [sentToSide]);
  // Keep the swipe-flag button in sync with the server value. Without this,
  // an Undo that reverts the flag in the DB + refreshes the row leaves the
  // optimistic flag state stuck on its old value.
  useEffect(() => { setOptimisticFlagged(flagged ?? false); }, [flagged]);
  useEffect(() => { setOptimisticBizRelated(businessRelated ?? false); }, [businessRelated]);
  useEffect(() => { setOptimisticPnlHidden(pnlHidden ?? false); }, [pnlHidden]);

  // Cleanup pending RAF updates on unmount.
  useEffect(() => {
    return () => {
      if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    };
  }, []);

  // Close the row when the user touches/clicks outside it while it's snapped open.
  // This is the primary fix for rows staying stuck in the swiped-open state.
  useEffect(() => {
    if (snapped === "none") return;
    function closeOnOutside(e: TouchEvent | MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        updateDx(0);
        setSnapped("none");
      }
    }
    document.addEventListener("touchstart", closeOnOutside, { passive: true });
    document.addEventListener("mousedown", closeOnOutside, { passive: true });
    return () => {
      document.removeEventListener("touchstart", closeOnOutside);
      document.removeEventListener("mousedown", closeOnOutside);
    };
  }, [snapped]);

  // The "Send to other side" button replaces the old "Exclude" button in the
  // same slot. Exclude is only rendered on surfaces that don't use send.
  const showSend = !!onSendToSide;
  const showExclude = !showSend && !!onToggleExclude;

  // Left-swipe reveals split, mistake, send/exclude, confidence, business-related,
  // and categorize (rendered last, so it's the first button revealed on short swipes)
  const leftRevealPx = (onCategorize ? REVEAL_PX : 0)
    + (onSplit ? SPLIT_BTN_W : 0)
    + (showSend || showExclude ? EXCLUDE_BTN_W : 0)
    + (onSetConfidence ? CONF_BTN_W : 0)
    + (onTogglePnlHidden ? PNL_BTN_W : 0)
    + (onMistake ? MISTAKE_BTN_W : 0)
    + (onToggleBusinessRelated ? BIZ_BTN_W : 0);

  function updateDx(v: number) {
    dxRef.current = v;
    // Cancel any pending RAF update to avoid queuing multiple frames.
    if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    // Batch the state update into the next frame instead of updating
    // synchronously. This prevents 60+ setState calls per second during swipe.
    rafId.current = requestAnimationFrame(() => {
      setDx(v);
      rafId.current = null;
    });
  }

  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0];
    startX.current = t.clientX;
    startY.current = t.clientY;
    locked.current = "none";
    moved.current = false;
    startDxRef.current = dxRef.current;
  }

  function onTouchMove(e: React.TouchEvent) {
    const t = e.touches[0];
    const ax = t.clientX - startX.current;
    const ay = t.clientY - startY.current;

    if (locked.current === "none") {
      if (Math.abs(ay) > VERTICAL_GUARD && Math.abs(ay) > Math.abs(ax)) {
        locked.current = "v";
        if (snapped !== "none") {
          updateDx(0);
          setSnapped("none");
        }
        return;
      }
      if (Math.abs(ax) > HORIZONTAL_START) {
        locked.current = "h";
      } else {
        return;
      }
    }
    if (locked.current === "v") return;

    moved.current = true;
    if (!dragging) setDragging(true);
    // Offset from where this gesture started (not from zero), so gestures on an
    // already-snapped row track naturally instead of jumping back to 0.
    const raw = startDxRef.current + ax;
    const damped = raw > 0
      ? Math.min(raw, COMMIT_PX + (raw - COMMIT_PX) * 0.4)
      : Math.max(raw, -COMMIT_PX + (raw + COMMIT_PX) * 0.4);
    updateDx(damped);
  }

  function onTouchEnd() {
    const wasHorizontal = locked.current === "h";
    const endDx = dxRef.current;
    setDragging(false);
    locked.current = "none";
    if (!wasHorizontal) return;

    // How far the finger moved relative to where THIS gesture started.
    // Used when a row is already snapped: the user only needs to drag back
    // SNAP_THRESHOLD_PX to close it, regardless of how far open it was.
    const relDx = endDx - startDxRef.current;

    if (endDx >= COMMIT_PX) {
      fireReviewedToggle();
      return;
    }
    // If the row was already snapped open, close it when the user swipes back
    // past the threshold in the closing direction.
    if (snapped === "right" && relDx <= -SNAP_THRESHOLD_PX) {
      updateDx(0);
      setSnapped("none");
      moved.current = false;
      return;
    }
    if (snapped === "left" && relDx >= SNAP_THRESHOLD_PX) {
      updateDx(0);
      setSnapped("none");
      moved.current = false;
      return;
    }
    if (endDx >= SNAP_THRESHOLD_PX) {
      updateDx(REVEAL_PX);
      setSnapped("right");
      return;
    }
    // Left swipe never auto-fires — it always snaps to reveal the violet
    // button (+ optional split/flag/exclude buttons), and the user has to tap
    // to act. Skip if there are no left-side actions to reveal.
    if (endDx <= -SNAP_THRESHOLD_PX && leftRevealPx > 0) {
      updateDx(-leftRevealPx);
      setSnapped("left");
      return;
    }
    updateDx(0);
    setSnapped("none");
    // Any gesture that falls through here (below the 44px snap threshold)
    // is treated as an intended tap. Always clear moved so the synthesized
    // click can navigate.
    moved.current = false;
  }

  function fireReviewedToggle() {
    setSnapped("none");
    updateDx(0);
    const prev = optimisticReviewed;
    const next = !optimisticReviewed;
    setOptimisticReviewed(next);
    // Not startTransition: the parent's onToggleReviewed often has its own
    // synchronous optimistic work (e.g. hiding the row from a filtered view)
    // before its first await — that would run at transition (low) priority,
    // deferred behind whatever the user does next, so the row updates late
    // and everything jumps when it finally lands. Fire it at normal priority.
    void (async () => {
      try {
        await onToggleReviewed(next);
      } catch {
        setOptimisticReviewed(prev); // save failed — keep the UI in sync with the DB
      }
    })();
  }

  function fireCategorize() {
    setSnapped("none");
    updateDx(0);
    onCategorize?.();
  }

  function fireSplit() {
    setSnapped("none");
    updateDx(0);
    onSplit?.();
  }

  function fireFlagToggle() {
    setSnapped("none");
    updateDx(0);
    const prev = optimisticFlagged;
    const next = !optimisticFlagged;
    setOptimisticFlagged(next);
    void (async () => {
      try {
        await onToggleFlag?.(next);
      } catch {
        setOptimisticFlagged(prev); // save failed — keep the UI in sync with the DB
      }
    })();
  }

  function fireExcludeToggle() {
    setSnapped("none");
    updateDx(0);
    const prev = optimisticExcluded;
    const next = !optimisticExcluded;
    setOptimisticExcluded(next);
    void (async () => {
      try {
        await onToggleExclude?.(next);
      } catch {
        setOptimisticExcluded(prev); // save failed — keep the UI in sync with the DB
      }
    })();
  }

  function fireSendToSide() {
    setSnapped("none");
    updateDx(0);
    // Pass the desired next state. The parent decides what that means: on
    // Personal, sending opens a category picker (so it may not commit until the
    // user picks); on Business it toggles the exclusion. We deliberately don't
    // flip the optimistic flag here — the parent drives `sentToSide` and this
    // component re-syncs from it, so a cancelled picker leaves the button
    // untouched.
    onSendToSide?.(!optimisticSentToSide);
  }

  function fireBusinessRelated() {
    setSnapped("none");
    updateDx(0);
    const prev = optimisticBizRelated;
    const next = !optimisticBizRelated;
    setOptimisticBizRelated(next);
    void (async () => {
      try {
        await onToggleBusinessRelated?.(next);
      } catch {
        setOptimisticBizRelated(prev); // save failed — keep the UI in sync with the DB
      }
    })();
  }

  function fireConfidence() {
    setSnapped("none");
    updateDx(0);
    onSetConfidence?.();
  }

  function fireMistake() {
    setSnapped("none");
    updateDx(0);
    onMistake?.();
  }

  // One tap flips "Remove from P&L" — no sheet, so a run of rows can be marked
  // quickly. Optimistic, and reverted if the save throws.
  function firePnlHidden() {
    setSnapped("none");
    updateDx(0);
    const prev = optimisticPnlHidden;
    const next = !optimisticPnlHidden;
    setOptimisticPnlHidden(next);
    void (async () => {
      try {
        await onTogglePnlHidden?.(next);
      } catch {
        setOptimisticPnlHidden(prev);
      }
    })();
  }

  function onRowTap(e: React.MouseEvent) {
    if (moved.current) {
      e.preventDefault();
      e.stopPropagation();
      moved.current = false;
      return;
    }
    if (snapped !== "none") {
      e.preventDefault();
      e.stopPropagation();
      updateDx(0);
      setSnapped("none");
      return;
    }
    if (tapHref) {
      e.preventDefault();
      onTap?.();
      router.push(tapHref, { scroll: false });
    } else if (onTap) {
      // No navigation target — let the parent handle the tap (e.g. open an
      // inline editor) instead.
      onTap();
    }
  }

  const reviewedTint = tint === "blue" ? "bg-accent/10" : "bg-[#22c55e]/20";
  const reviewBg = optimisticReviewed
    ? "bg-surface"
    : tint === "blue" ? "bg-blue-500" : "bg-emerald-500";

  return (
    <div ref={containerRef} className={`relative overflow-hidden ${className ?? ""}`}>
      {/* iOS Mail-style action buttons sit behind the row at each edge.
          The row slides over them — at rest they're fully covered. */}
      <button
        type="button"
        aria-label={optimisticReviewed ? "Mark unreviewed" : "Mark as reviewed"}
        onClick={fireReviewedToggle}
        style={{ width: REVEAL_PX }}
        className={`absolute left-0 top-0 bottom-0 flex items-center justify-center text-white ${reviewBg}`}
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          {optimisticReviewed ? (
            <circle cx="12" cy="12" r="8" strokeWidth={2} strokeDasharray="2 3" />
          ) : (
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.75} d="M5 13l4 4L19 7" />
          )}
        </svg>
      </button>
      {/* Left-swipe action buttons: flag (optional) + categorize */}
      <div
        className="absolute right-0 top-0 bottom-0 flex"
        style={{ width: leftRevealPx }}
      >
        {onSetConfidence && (() => {
          const confColors: Record<string, string> = {
            high: "bg-emerald-500",
            medium: "bg-amber-500",
            low: "bg-rose-500",
          };
          const bg = confidence ? confColors[confidence] : "bg-sky-500";
          const label = confidence ? confidence.charAt(0).toUpperCase() + confidence.slice(1) : "Conf";
          return (
            <button
              type="button"
              aria-label="Set confidence"
              onClick={fireConfidence}
              style={{ width: CONF_BTN_W }}
              className={`flex flex-col items-center justify-center gap-0.5 text-white ${bg}`}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="text-[9px] font-semibold leading-none">{label}</span>
            </button>
          );
        })()}
        {showSend && (() => {
          // "→ P" (Business → Personal) points left; anything else ("→ B")
          // points right. Blue when not yet sent, muted once it's been sent.
          const pointsLeft = (sideLabel ?? "").trim().toUpperCase().endsWith("P");
          return (
            <button
              type="button"
              aria-label={optimisticSentToSide ? "Undo send" : `Send ${sideLabel ?? ""}`.trim()}
              onClick={fireSendToSide}
              style={{ width: EXCLUDE_BTN_W }}
              className={`flex flex-col items-center justify-center gap-0.5 text-white ${optimisticSentToSide ? "bg-surface" : "bg-blue-500"}`}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {pointsLeft ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 17l-5-5m0 0l5-5m-5 5h12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                )}
              </svg>
              <span className="text-[9px] font-semibold leading-none">{sideLabel ?? "Send"}</span>
            </button>
          );
        })()}
        {showExclude && (
          <button
            type="button"
            aria-label={optimisticExcluded ? "Include in budget" : "Exclude from budget"}
            onClick={fireExcludeToggle}
            style={{ width: EXCLUDE_BTN_W }}
            className={`flex flex-col items-center justify-center gap-0.5 text-white ${optimisticExcluded ? "bg-surface" : "bg-rose-500"}`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {optimisticExcluded ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
              )}
            </svg>
            <span className="text-[9px] font-semibold leading-none">{optimisticExcluded ? "Incl" : "Excl"}</span>
          </button>
        )}
        {onSplit && (
          <button
            type="button"
            aria-label="Split"
            onClick={fireSplit}
            style={{ width: SPLIT_BTN_W }}
            className="flex flex-col items-center justify-center gap-0.5 bg-violet-600 text-white"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 3v4a3 3 0 003 3h6a3 3 0 013 3v5M6 21V11" />
              <circle cx="6" cy="3" r="1.6" fill="currentColor" stroke="none" />
              <circle cx="18" cy="21" r="1.6" fill="currentColor" stroke="none" />
              <circle cx="6" cy="21" r="1.6" fill="currentColor" stroke="none" />
            </svg>
            <span className="text-[9px] font-semibold leading-none">Split</span>
          </button>
        )}
        {/* Sits just INSIDE Categorize so "Cat" keeps its spot as the first
            button revealed — Mistake is the second one out. */}
        {onMistake && (
          <button
            type="button"
            aria-label={hasMistake ? "Edit mistake amount" : "Mark as a mistake"}
            onClick={fireMistake}
            style={{ width: MISTAKE_BTN_W }}
            className={`flex flex-col items-center justify-center gap-0.5 text-white ${hasMistake ? "bg-amber-600" : "bg-amber-500"}`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v3.5m0 3h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
            </svg>
            <span className="text-[9px] font-semibold leading-none">{hasMistake ? "Edit" : "Mistake"}</span>
          </button>
        )}
        {/* Second button out (just behind "Cat") — a one-tap flag, no sheet,
            so a run of rows can be dropped from the P&L quickly. */}
        {onTogglePnlHidden && (
          <button
            type="button"
            aria-label={optimisticPnlHidden ? "Put back on the P&L" : "Remove from P&L"}
            onClick={firePnlHidden}
            style={{ width: PNL_BTN_W }}
            className={`flex flex-col items-center justify-center gap-0.5 text-white ${
              optimisticPnlHidden ? "bg-slate-600" : "bg-teal-600"
            }`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {optimisticPnlHidden ? (
                // Struck-through document = currently hidden from the P&L.
                <>
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4h7l4 4v12H7z" />
                  <path strokeLinecap="round" strokeWidth={2} d="M4 20L20 4" />
                </>
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 4h7l4 4v12H7z M10 12h6" />
              )}
            </svg>
            <span className="text-[9px] font-semibold leading-none">
              {optimisticPnlHidden ? "On P&L" : "No P&L"}
            </span>
          </button>
        )}
        {onToggleBusinessRelated && (
          <button
            type="button"
            aria-label={optimisticBizRelated ? "Remove business-related tag" : "Tag as business related"}
            onClick={fireBusinessRelated}
            style={{ width: BIZ_BTN_W }}
            className={`flex flex-col items-center justify-center gap-0.5 text-white ${optimisticBizRelated ? "bg-surface" : "bg-indigo-600"}`}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              {optimisticBizRelated ? (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v1m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              )}
            </svg>
            <span className="text-[9px] font-semibold leading-none">{optimisticBizRelated ? "Untag" : "B"}</span>
          </button>
        )}
        {/* Rendered LAST so it sits hard against the screen edge — it's the
            first button revealed as the row starts to slide, which is what
            makes it fast to hit while scrolling a long triage pass. */}
        {onCategorize && (
          <button
            type="button"
            aria-label="Categorize"
            onClick={fireCategorize}
            style={{ width: REVEAL_PX }}
            className="flex flex-col items-center justify-center gap-0.5 bg-violet-500 text-white"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5a2 2 0 011.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A2 2 0 013 12V7a4 4 0 014-4z" />
            </svg>
            <span className="text-[9px] font-semibold leading-none">Cat</span>
          </button>
        )}
      </div>

      {/* The actual row content. Sits on top, slides on swipe.
          Always bg-card so action buttons behind it stay fully hidden at rest.
          Reviewed tint is a separate translucent overlay so it doesn't punch
          a hole through the card and expose the buttons behind it. */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        onClick={onRowTap}
        style={{
          transform: `translateX(${dx}px)`,
          transition: dragging ? "none" : "transform 180ms ease-out",
          touchAction: "pan-y",
          willChange: dragging ? "transform" : "auto",
        }}
        className="relative bg-card"
      >
        {optimisticReviewed && (
          <div className={`absolute inset-0 pointer-events-none ${reviewedTint}`} aria-hidden="true" />
        )}
        <div className="relative">{children}</div>
      </div>
    </div>
  );
}