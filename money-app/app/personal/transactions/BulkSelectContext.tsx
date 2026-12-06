"use client";

import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useHiddenTxIds } from "@/components/TxVisibility";

type BulkCtx = {
  isSelecting: boolean;
  selectedIds: Set<string>;
  allCount: number;
  startSelecting: () => void;
  stopSelecting: () => void;
  toggleId: (id: string) => void;
  selectAll: () => void;
  selectAllAndStart: () => void;
  clearAll: () => void;
  // Range + drag selection. Rows tag themselves with `data-txid` and call
  // `beginRowDrag` on mouse/pen pointer-down; the provider then paints the
  // swept range as the pointer moves (with edge auto-scroll). `rangeToId`
  // backs shift-click. `consumeDragClick` lets a row swallow the click that
  // follows a drag so it doesn't re-toggle the anchor.
  beginRowDrag: (id: string, clientX: number, clientY: number) => void;
  rangeToId: (id: string) => void;
  consumeDragClick: () => boolean;
};

const noop = () => {};
const BulkSelectContext = createContext<BulkCtx>({
  isSelecting: false,
  selectedIds: new Set(),
  allCount: 0,
  startSelecting: noop,
  stopSelecting: noop,
  toggleId: noop,
  selectAll: noop,
  selectAllAndStart: noop,
  clearAll: noop,
  beginRowDrag: noop,
  rangeToId: noop,
  consumeDragClick: () => false,
});

export function BulkSelectProvider({
  children,
  allIds,
}: {
  children: React.ReactNode;
  allIds: string[];
}) {
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Ordered id → index, so a drag or shift-click can turn two ids into an
  // inclusive display-order range. `allIds` is the full list in render order.
  const idIndex = useMemo(() => {
    const m = new Map<string, number>();
    allIds.forEach((id, i) => m.set(id, i));
    return m;
  }, [allIds]);

  // Keep the latest values reachable from the once-attached window listeners
  // without re-binding them mid-drag (allIds grows as more rows stream in).
  // Synced in an effect — refs must not be written during render.
  const allIdsRef = useRef(allIds);
  const idIndexRef = useRef(idIndex);
  const selectedIdsRef = useRef(selectedIds);

  // Rows that faded out (marked reviewed under "Not reviewed", etc.) stay in
  // `allIds` until the next server render. They are not on screen, so no way
  // of selecting may pick them up.
  const hiddenIds = useHiddenTxIds();
  const hiddenIdsRef = useRef(hiddenIds);
  const visibleIds = useMemo(
    () => (hiddenIds.size ? allIds.filter((id) => !hiddenIds.has(id)) : allIds),
    [allIds, hiddenIds],
  );
  useEffect(() => {
    allIdsRef.current = allIds;
    idIndexRef.current = idIndex;
    selectedIdsRef.current = selectedIds;
    hiddenIdsRef.current = hiddenIds;
  }, [allIds, idIndex, selectedIds, hiddenIds]);

  // Anchor for shift-click ranges — the last row toggled or drag-started.
  const anchorRef = useRef<number | null>(null);

  // A selection must never outlive the rows it was made on. `allIds` is the
  // current (server-rendered, filtered) list, so when the filter changes any
  // selected id that is no longer listed would otherwise stay silently selected
  // and be swept into the next bulk action. That is exactly how one click put
  // 379 rows into a single category on 08/12/2026 while Chris was working on a
  // handful of visible ones. Pruning only ever removes, so paging in more rows
  // is a no-op, and returning `prev` unchanged keeps this from looping.
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const live = new Set(visibleIds);
      const next = new Set<string>();
      for (const id of prev) if (live.has(id)) next.add(id);
      if (next.size === prev.size) return prev;
      anchorRef.current = null; // indices shifted; a stale anchor would range wrong
      return next;
    });
  }, [visibleIds]);
  // Live drag: which row we started on, whether we're adding or removing, the
  // selection snapshot to paint over, and whether any painting has happened
  // (a pure click never paints, so it falls through to the click handler).
  const dragRef = useRef<
    | { anchor: number; mode: "add" | "remove"; base: Set<string>; painting: boolean }
    | null
  >(null);
  // Set true when a drag actually painted, so the row can swallow the trailing
  // click instead of toggling the anchor a second time.
  const suppressClickRef = useRef(false);
  const pointerRef = useRef({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);


  const startSelecting = useCallback(() => {
    setIsSelecting(true);
  }, []);
  const stopSelecting = useCallback(() => {
    dragRef.current = null;
    setIsSelecting(false);
    setSelectedIds(new Set());
  }, []);
  const toggleId = useCallback(
    (id: string) => {
      anchorRef.current = idIndexRef.current.get(id) ?? null;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [],
  );
  const selectAll = useCallback(() => {
    setSelectedIds(new Set(visibleIds));
  }, [visibleIds]);
  const selectAllAndStart = useCallback(() => {
    setIsSelecting(true);
    setSelectedIds(new Set(visibleIds));
  }, [visibleIds]);
  const clearAll = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  // Shift-click: select everything between the last anchor and this row.
  const rangeToId = useCallback((id: string) => {
    const map = idIndexRef.current;
    const focus = map.get(id);
    const anchor = anchorRef.current;
    if (focus == null || anchor == null) {
      anchorRef.current = focus ?? null;
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
    const lo = Math.min(anchor, focus);
    const hi = Math.max(anchor, focus);
    const ids = allIdsRef.current;
    const hidden = hiddenIdsRef.current;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (let i = lo; i <= hi; i++) if (!hidden.has(ids[i])) next.add(ids[i]);
      return next;
    });
  }, []);

  const consumeDragClick = useCallback(() => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return true;
    }
    return false;
  }, []);

  // Paint the range [anchor, row-under-pointer] using the drag's base snapshot,
  // so reversing direction correctly un-paints rows past the new focus.
  const applyFocusFromPoint = useCallback(() => {
    const d = dragRef.current;
    if (!d) return;
    const { x, y } = pointerRef.current;
    const el = document.elementFromPoint(x, y);
    const row = el && (el as Element).closest?.("[data-txid]");
    const focusId = row?.getAttribute("data-txid");
    if (!focusId) return;
    const focus = idIndexRef.current.get(focusId);
    if (focus == null) return;
    if (!d.painting && focus === d.anchor) return; // haven't left the anchor yet
    d.painting = true;
    const lo = Math.min(d.anchor, focus);
    const hi = Math.max(d.anchor, focus);
    const ids = allIdsRef.current;
    const hidden = hiddenIdsRef.current;
    const next = new Set(d.base);
    for (let i = lo; i <= hi; i++) {
      const id = ids[i];
      if (hidden.has(id)) continue;
      if (d.mode === "remove") next.delete(id);
      else next.add(id);
    }
    setSelectedIds(next);
  }, []);

  // rAF loop that runs for the life of a drag: auto-scrolls the main element when the
  // pointer nears the top/bottom edge and re-evaluates the focused row so the
  // range keeps extending even while the pointer is held still at the edge.
  const startAutoScroll = useCallback(() => {
    if (rafRef.current != null) return;
    const scroller = document.querySelector("main");
    const step = () => {
      const d = dragRef.current;
      if (!d) {
        rafRef.current = null;
        return;
      }
      const margin = 72;
      const vh = window.innerHeight;
      const { y } = pointerRef.current;
      let dy = 0;
      if (y < margin) dy = -Math.ceil((margin - y) / 4);
      else if (y > vh - margin) dy = Math.ceil((y - (vh - margin)) / 4);
      if (dy !== 0 && scroller) {
        scroller.scrollTop += dy;
        applyFocusFromPoint();
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [applyFocusFromPoint]);

  const beginRowDrag = useCallback(
    (id: string, clientX: number, clientY: number) => {
      const idx = idIndexRef.current.get(id);
      if (idx == null) return;
      anchorRef.current = idx;
      const base = new Set(selectedIdsRef.current);
      dragRef.current = {
        anchor: idx,
        mode: base.has(id) ? "remove" : "add",
        base,
        painting: false,
      };
      pointerRef.current = { x: clientX, y: clientY };
      startAutoScroll();
    },
    [startAutoScroll],
  );

  // Window-level move/up listeners, attached once. They read everything through
  // refs, so they never go stale and never need re-binding during a drag.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      pointerRef.current = { x: e.clientX, y: e.clientY };
      // Stop the browser from turning the sweep into a text selection.
      e.preventDefault();
      applyFocusFromPoint();
    };
    const onUp = () => {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const painted = dragRef.current?.painting ?? false;
      dragRef.current = null;
      // A painted sweep is followed by a synchronous click on some element;
      // flag it so the row swallows that click. Clear on the next tick in case
      // no click fires (drag released off a row), so it can't strand the flag.
      suppressClickRef.current = painted;
      if (painted) setTimeout(() => { suppressClickRef.current = false; }, 0);
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [applyFocusFromPoint]);

  return (
    <BulkSelectContext.Provider
      value={{
        isSelecting,
        selectedIds,
        allCount: visibleIds.length,
        startSelecting,
        stopSelecting,
        toggleId,
        selectAll,
        selectAllAndStart,
        clearAll,
        beginRowDrag,
        rangeToId,
        consumeDragClick,
      }}
    >
      {children}
    </BulkSelectContext.Provider>
  );
}

export function useBulkSelect() {
  return useContext(BulkSelectContext);
}
