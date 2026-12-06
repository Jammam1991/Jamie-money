"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

// Rows on the transactions lists hide themselves optimistically when an edit
// makes them fall out of the active filter (marking reviewed under "Unreviewed",
// changing confidence under a confidence filter). The "N txns" badge, though, is
// a server-rendered number from the page query — so the list would shrink while
// the badge stayed put (33 rows visible → 32, badge still "33 txns").
//
// This context lets each row report its optimistic hidden state so the badge can
// subtract them. On the next real server render the row unmounts, the cleanup
// drops it from the set, and the server count is already correct — no drift.

type Ctx = {
  hiddenCount: number;
  hiddenIds: ReadonlySet<string>;
  report: (txId: string, hidden: boolean) => void;
};

const TxVisibilityContext = createContext<Ctx | null>(null);

export function TxVisibilityProvider({ children }: { children: React.ReactNode }) {
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(() => new Set());

  const report = useCallback((txId: string, hidden: boolean) => {
    setHiddenIds((prev) => {
      if (hidden === prev.has(txId)) return prev; // no-op keeps the reference stable
      const next = new Set(prev);
      if (hidden) next.add(txId);
      else next.delete(txId);
      return next;
    });
  }, []);

  const value = useMemo<Ctx>(
    () => ({ hiddenCount: hiddenIds.size, hiddenIds, report }),
    [hiddenIds, report],
  );

  return (
    <TxVisibilityContext.Provider value={value}>{children}</TxVisibilityContext.Provider>
  );
}

const NO_HIDDEN: ReadonlySet<string> = new Set();

/**
 * Rows that have hidden themselves but are still in the server list. Bulk
 * selection must leave these out: "Select all" after marking 8 rows reviewed
 * under "Not reviewed" used to sweep the 8 invisible rows into the next bulk
 * delete or re-categorize.
 */
export function useHiddenTxIds(): ReadonlySet<string> {
  return useContext(TxVisibilityContext)?.hiddenIds ?? NO_HIDDEN;
}

/**
 * Drop-in replacement for a row's `useState(false)` hidden flag that also feeds
 * the shared counter. Works with every hide reason, current and future, because
 * the reporting lives in the setter rather than at each call site.
 */
export function useHiddenRow(txId: string): [boolean, (hidden: boolean) => void] {
  const ctx = useContext(TxVisibilityContext);
  const [hidden, setHiddenLocal] = useState(false);

  const setHidden = useCallback(
    (next: boolean) => {
      setHiddenLocal(next);
      ctx?.report(txId, next);
    },
    [ctx, txId],
  );

  // Once the server re-renders without this row it unmounts — stop counting it,
  // otherwise the badge would double-subtract.
  //
  // Held in a ref on purpose: `ctx` gets a new identity every time hiddenIds
  // changes, so depending on it made EVERY row run this cleanup the moment ANY
  // row hid — each un-reporting itself, and the badge never moved.
  const reportRef = useRef(ctx?.report);
  reportRef.current = ctx?.report;
  useEffect(() => () => reportRef.current?.(txId, false), [txId]);

  return [hidden, setHidden];
}

/**
 * How long a row that just fell out of the active filter (e.g. marked reviewed
 * under "Unreviewed") stays on screen before leaving. Long enough to see the
 * checkmark land, short enough not to slow a review session down.
 */
export const LEAVE_DELAY_MS = 1200;
const LEAVE_FADE_MS = 300;

/**
 * Delayed version of `setHidden(true)`: the row stays put showing its new
 * state, fades for the last LEAVE_FADE_MS, then hides. `cancelHide` stops a
 * pending exit and un-hides — use it for reverts, undo, and toggling back.
 */
export function useDelayedHide(setHidden: (hidden: boolean) => void) {
  const [fading, setFading] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  const hideSoon = useCallback(() => {
    clearTimers();
    setFading(false);
    timers.current = [
      setTimeout(() => setFading(true), LEAVE_DELAY_MS - LEAVE_FADE_MS),
      setTimeout(() => {
        setFading(false);
        setHidden(true);
      }, LEAVE_DELAY_MS),
    ];
  }, [clearTimers, setHidden]);

  const cancelHide = useCallback(() => {
    clearTimers();
    setFading(false);
    setHidden(false);
  }, [clearTimers, setHidden]);

  useEffect(() => clearTimers, [clearTimers]);

  // Class for the row's outer wrapper so the fade is the same everywhere.
  const fadeClass = `transition-opacity duration-300 ${fading ? "opacity-0" : ""}`;

  return { hideSoon, cancelHide, fadeClass };
}

/** The "N txns" pill. `total` is the exact server-side count for the filters. */
export function TxCountBadge({ total }: { total: number }) {
  const ctx = useContext(TxVisibilityContext);
  const shown = Math.max(0, total - (ctx?.hiddenCount ?? 0));
  return (
    <span
      className="shrink-0 px-2 py-0.5 rounded-full bg-card border border-border text-[11px] font-medium text-faint tabular-nums leading-none"
      title="Transactions matching the current filters"
    >
      {shown.toLocaleString()} txns
    </span>
  );
}
