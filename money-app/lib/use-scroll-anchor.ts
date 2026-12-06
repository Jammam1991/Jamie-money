"use client";

import { useEffect, useRef } from "react";

type Anchor = { id: string; top: number };

// Distances under this are sub-pixel rounding, not real drift.
const DRIFT_EPSILON = 0.5;
// The server round-trip streams a fresh RSC payload, so rows keep settling for
// several frames after the transition ends. Re-anchor until they stop.
const MAX_FRAMES = 60; // ~1s at 60fps
// How many rows to remember as anchors. If the first one leaves the list (it
// was deleted, or the active filter drops it), the next one takes over.
const MAX_ANCHORS = 6;
// After a popup save's server response has landed, keep holding this long so
// the redraw it triggers has time to commit.
const SETTLE_MS = 3000;
// Never hold longer than this while waiting on a save, however slow the server.
const MAX_WAIT_MS = 30000;

// Anything inside the transaction popup. Taps, typing and swipes in there are
// the user working in the popup, not scrolling the list behind it, so they
// must not cancel the hold.
const POPUP_SELECTOR = "[data-tx-detail-modal]";

function isRendered(el: HTMLElement) {
  // display:none rows (and anything inside one) have no box to hold still.
  return el.getClientRects().length > 0;
}

/** The first on-screen element tagged with this transaction id. */
function findRow(scroller: HTMLElement, id: string): HTMLElement | null {
  for (const el of scroller.querySelectorAll<HTMLElement>(`[data-txid="${CSS.escape(id)}"]`)) {
    if (isRendered(el)) return el;
  }
  return null;
}

/**
 * Picks the rows to hold still, best candidate first:
 *  1. the unselected rows at/below the top of the viewport — what the user is
 *     actually looking at, and they survive the action;
 *  2. the nearest unselected row above the viewport — still exact, since we
 *     restore its offset rather than its visibility;
 *  3. a selected row, only if nothing else exists ("All" is selected). It may be
 *     filtered away, but when it isn't — the common case — it anchors perfectly.
 */
function findAnchors(scroller: HTMLElement, volatileIds: Set<string>): Anchor[] {
  const viewportTop = scroller.getBoundingClientRect().top;
  const seen = new Set<string>();
  const below: Anchor[] = [];
  let lastAbove: Anchor | null = null;
  let selected: Anchor | null = null;
  for (const row of scroller.querySelectorAll<HTMLElement>("[data-txid]")) {
    const id = row.dataset.txid;
    // A row can tag more than one element (wrapper + checkbox); first one wins.
    if (!id || seen.has(id) || !isRendered(row)) continue;
    seen.add(id);
    const top = row.getBoundingClientRect().top - viewportTop;
    // Selected rows can be gone after the action — the Unreviewed filter drops
    // the ones we just marked reviewed — so they're a last resort.
    if (volatileIds.has(id)) {
      if (!selected && top >= 0) selected = { id, top };
      continue;
    }
    if (top >= 0) {
      below.push({ id, top });
      if (below.length >= MAX_ANCHORS) break;
    } else {
      lastAbove = { id, top };
    }
  }
  const anchors = below;
  if (lastAbove) anchors.push(lastAbove);
  if (selected) anchors.push(selected);
  return anchors;
}

/**
 * Puts the list back so the best surviving anchor row sits where it was.
 * Falls back to the raw offset only when no anchor row is left on screen.
 */
function reanchor(scroller: HTMLElement, anchors: Anchor[], fallbackTop: number | null) {
  for (const anchor of anchors) {
    const row = findRow(scroller, anchor.id);
    if (!row) continue;
    const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const drift = top - anchor.top;
    if (Math.abs(drift) > DRIFT_EPSILON) scroller.scrollTop += drift;
    return;
  }
  // No row survived to anchor on. A raw offset is a poor guess — it's the
  // behaviour this exists to replace — but it beats jumping to the top.
  if (fallbackTop != null) scroller.scrollTop = fallbackTop;
}

/**
 * Calls `release` the moment the user deliberately scrolls the list, and
 * returns the function that stops listening.
 *
 * Carrying on from where you were is the whole point, so never fight a real
 * scroll. Only user input counts — the `scroll` event can't be used because
 * our own corrections fire it — and only input that can scroll: a finger
 * MOVING (a plain tap or a resting thumb used to cancel the hold, and the
 * save's redraw then threw the list anyway), the wheel, the keyboard, or a
 * mouse press (which covers grabbing the scrollbar). Input inside the popup is
 * the user working in the popup, so it's ignored.
 */
function onDeliberateScroll(
  scroller: HTMLElement,
  release: () => void,
  { keys = true }: { keys?: boolean } = {},
): () => void {
  const fromPopup = (e: Event) =>
    e.target instanceof Element && e.target.closest(POPUP_SELECTOR) !== null;
  const onInput = (e: Event) => {
    if (!fromPopup(e)) release();
  };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === "mouse") onInput(e);
  };
  scroller.addEventListener("wheel", onInput, { passive: true });
  scroller.addEventListener("touchmove", onInput, { passive: true });
  scroller.addEventListener("pointerdown", onPointer, { passive: true });
  if (keys) window.addEventListener("keydown", onInput);
  return () => {
    scroller.removeEventListener("wheel", onInput);
    scroller.removeEventListener("touchmove", onInput);
    scroller.removeEventListener("pointerdown", onPointer);
    window.removeEventListener("keydown", onInput);
  };
}

type Hold = {
  anchors: Anchor[];
  fallbackTop: number | null;
  /** Stops the hold; safe to call more than once. */
  release: () => void;
  /** performance.now() time the hold ends (frame-limited holds ignore it). */
  deadline: number;
  /** Saves still in flight that this hold is waiting on. */
  waiting: number;
  stopped: boolean;
};

/**
 * Re-anchors every frame until the window ends or the user scrolls on purpose.
 */
function startHold(
  scroller: HTMLElement,
  anchors: Anchor[],
  fallbackTop: number | null,
  limit: { maxFrames?: number; untilMs?: number },
): Hold {
  let raf = 0;
  let frames = 0;
  const hold: Hold = {
    anchors,
    fallbackTop,
    deadline: limit.untilMs ?? Infinity,
    waiting: 0,
    stopped: false,
    release: () => {
      if (hold.stopped) return;
      hold.stopped = true;
      cancelAnimationFrame(raf);
      stopListening();
    },
  };
  const tick = () => {
    if (hold.stopped) return;
    reanchor(scroller, anchors, fallbackTop);
    frames += 1;
    const more =
      limit.untilMs != null
        ? hold.waiting > 0 || performance.now() < hold.deadline
        : frames < (limit.maxFrames ?? MAX_FRAMES);
    if (more) raf = requestAnimationFrame(tick);
    else hold.release();
  };
  const stopListening = onDeliberateScroll(scroller, hold.release);
  raf = requestAnimationFrame(tick);
  return hold;
}

// ─── Transaction popup (list rows → detail popup) ─────────────────────────────
//
// The popup lifecycle, as the list page sees it:
//
//   tap a row ──► pinListForPopup()        remember where the list is
//   Save/Close/Back ► holdListInPlace()    hold it there while it redraws
//   Save ───────► keepListHeldUntilSaved() …however long the server takes
//
// This only smooths over rows changing height while the list redraws. The
// jump all the way to the top after an edit was the router, not the rows: the
// popup used to put ?txId= in the URL behind the router's back, and the next
// server round-trip made Next scroll the "new" page to the top. That is fixed
// at the source in lib/popup-history.ts.
//
// Chris, 11/18/2026: "when i marked a transaction in a category and hit save,
// it jumped to higher up in the transaction list." The 11/18 fix held the list
// from the moment the popup closed, for 8 seconds. Chris, 11/20/2026, still:
// "I edited it and hit save it then jumps up and brings me to transactions five
// days earlier." Two gaps let it through:
//
//  - The spot was measured when the popup CLOSED, so anything that moved the
//    list while the popup was open became the new "right" place, and the hold
//    then kept it there. On iPhone, typing in the popup (category, notes) can
//    scroll the list hidden behind it to "reveal" the field — the popup lives
//    inside the list's scroll container. Now the spot is taken at the TAP,
//    and the list is kept there the whole time the popup is open.
//  - 8 seconds is a guess at how long the save takes. A cold server plus
//    re-rendering a long list can take longer, and then the redraw landed
//    unguarded. Now the hold lasts until the save has actually come back.

// Only one popup pin and one popup hold at a time.
let activePin: { anchors: Anchor[]; fallbackTop: number; release: () => void } | null = null;
let activeHold: Hold | null = null;

function popupScroller() {
  return document.querySelector<HTMLElement>("main");
}

/**
 * Call when a list row opens the detail popup. Remembers which rows are on
 * screen and keeps the list exactly there while the popup is open, so the spot
 * the user returns to is the one they tapped from — not wherever the list got
 * nudged to behind the popup.
 */
export function pinListForPopup() {
  releaseListPin();
  activeHold?.release();
  activeHold = null;
  const scroller = popupScroller();
  if (!scroller) return;
  const anchors = findAnchors(scroller, new Set());
  const fallbackTop = scroller.scrollTop;
  // Correct as soon as the list moves, rather than every frame: nothing should
  // move it while the popup is open, so this costs nothing in the normal case.
  const onScroll = () => reanchor(scroller, anchors, fallbackTop);
  scroller.addEventListener("scroll", onScroll, { passive: true });
  let stopListening = () => {};
  const pin = {
    anchors,
    fallbackTop,
    release: () => {
      scroller.removeEventListener("scroll", onScroll);
      stopListening();
      if (activePin === pin) activePin = null;
    },
  };
  // A safety net in case the popup closes some way that never hands over to
  // holdListInPlace (the shims also release on close): the first real scroll
  // of the list lets go. Keys don't count here — while the popup is open they
  // belong to it (Escape closes it, and that close must still find the pin).
  stopListening = onDeliberateScroll(scroller, pin.release, { keys: false });
  activePin = pin;
}

/** Drops the popup pin without holding the list (the popup closed some other way). */
export function releaseListPin() {
  activePin?.release();
}

/**
 * Keeps the transaction list exactly where it is while it redraws after the
 * detail popup closes (Save, Delete, or a plain Close).
 *
 * After a Save the server sends back a fresh copy of the page, and Next is
 * allowed to "scroll the new part into view" when it lands; rows above can
 * also change height (the "N to file" banner vanishes when the last one is
 * filed). Either moves the list out from under the user, so pin the rows the
 * user was looking at to the same spot on screen until the redraw has landed.
 *
 * Uses the spot remembered when the popup opened (pinListForPopup) when there
 * is one. If a hold is already running (a save started it before the popup
 * closed), that hold just keeps going.
 */
export function holdListInPlace(ms = 8000) {
  const scroller = popupScroller();
  if (!scroller) return;
  const now = performance.now();
  if (activeHold && !activeHold.stopped) {
    activeHold.deadline = Math.max(activeHold.deadline, now + ms);
    return;
  }
  const pin = activePin;
  let anchors: Anchor[];
  let fallbackTop: number;
  if (pin) {
    // Put the list back where it was at the tap before anything else runs, so
    // the popup closes onto the right rows rather than correcting a frame later.
    reanchor(scroller, pin.anchors, pin.fallbackTop);
    anchors = pin.anchors;
    fallbackTop = pin.fallbackTop;
    pin.release();
  } else {
    anchors = findAnchors(scroller, new Set());
    fallbackTop = scroller.scrollTop;
  }
  activeHold = startHold(scroller, anchors, fallbackTop, { untilMs: now + ms });
}

/**
 * Call right after a popup Save/Delete hands its work to the server (and after
 * holdListInPlace). Keeps the current hold going until the returned function
 * is called — when the server has answered — and then a few seconds more while
 * the redraw commits. Capped, so a hung request can't pin the list forever.
 */
export function keepListHeldUntilSaved(): () => void {
  const current = activeHold;
  if (!current || current.stopped) return () => {};
  const hold: Hold = current;
  hold.waiting += 1;
  const cap = setTimeout(done, MAX_WAIT_MS);
  let finished = false;
  function done() {
    if (finished) return;
    finished = true;
    clearTimeout(cap);
    hold.waiting -= 1;
    hold.deadline = Math.max(hold.deadline, performance.now() + SETTLE_MS);
  }
  return done;
}

/**
 * Holds a transaction list visually still across a bulk action.
 *
 * Restoring a raw `scrollTop` is the wrong anchor: a bulk action can change the
 * height of the content *above* the viewport (rows the active filter now drops,
 * checkboxes unmounting), so the same pixel offset lands on different rows — and
 * when the list shrinks past that offset the browser clamps it and throws the
 * user toward the top. Instead, remember a row that will survive the re-render
 * and put that row back the same distance from the top of the viewport.
 *
 * Call `snapshotScroll()` synchronously before `startTransition`; restoration
 * runs once `isPending` clears.
 */
export function useScrollAnchor(isPending: boolean, volatileIds: Set<string>) {
  const anchorsRef = useRef<Anchor[]>([]);
  const fallbackTopRef = useRef<number | null>(null);

  // Callers invoke this from click handlers only, so a fresh closure over the
  // current selection each render is both correct and cheaper than a ref.
  const snapshotScroll = () => {
    const scroller = document.querySelector<HTMLElement>("main");
    if (!scroller) return;
    fallbackTopRef.current = scroller.scrollTop;
    anchorsRef.current = findAnchors(scroller, volatileIds);
  };

  useEffect(() => {
    if (isPending) return;
    const anchors = anchorsRef.current;
    const fallbackTop = fallbackTopRef.current;
    anchorsRef.current = [];
    fallbackTopRef.current = null;
    if (anchors.length === 0 && fallbackTop == null) return;
    const scroller = document.querySelector<HTMLElement>("main");
    if (!scroller) return;
    const hold = startHold(scroller, anchors, fallbackTop, { maxFrames: MAX_FRAMES });
    return hold.release;
  }, [isPending]);

  return snapshotScroll;
}
