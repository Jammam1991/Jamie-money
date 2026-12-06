"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

export type UndoEntry = {
  id: string;
  label: string;
  undo: () => Promise<void>;
  // A reserved-but-not-yet-settled slot: the user has performed the action but
  // its server call is still in flight, so we don't know the undo details yet.
  // Pending entries hold their position in the stack (preserving click order)
  // but are never eligible for undo until settled.
  pending?: boolean;
  // Optional tag so a control can offer undo for one kind of action only —
  // e.g. the transactions header's "Undo reviewed" button tracks `"reviewed"`.
  kind?: string;
};

/**
 * For an undo function: throws when the action it called says it failed
 * (`{ error }` or `{ ok: false }`), so the undo is reported as not done instead
 * of quietly looking undone until the next refresh brings the change back.
 */
export function throwIfFailed(res: unknown): void {
  if (!res || typeof res !== "object") return;
  const r = res as { error?: unknown; ok?: unknown; message?: unknown };
  if (r.error) throw new Error(String(r.error));
  if (r.ok === false) throw new Error(typeof r.message === "string" && r.message ? r.message : "it didn't save");
}

function undoFailedMessage(e: unknown, label: string): string {
  const why = e instanceof Error && e.message ? e.message : "";
  return `Couldn't undo "${label}", so it is still in place.${why ? `\n${why}` : ""}`;
}

/** Runs one undo and says so if it failed (it used to fail silently). */
async function runUndo(entry: UndoEntry): Promise<boolean> {
  try {
    await entry.undo();
    return true;
  } catch (e) {
    alert(undoFailedMessage(e, entry.label));
    return false;
  }
}

/**
 * How many past actions stay undoable. The stack lives in memory only, so this
 * is really a leak guard — a long categorising session would otherwise retain
 * every full-row snapshot for the life of the tab.
 */
const MAX_UNDO_STACK = 25;

type UndoContextValue = {
  stack: UndoEntry[];
  toastEntry: UndoEntry | null;
  recordUndo: (label: string, undoFn: () => Promise<void>, kind?: string) => void;
  // Claim a stack slot synchronously (in user-action order) before the server
  // call resolves. Returns an id; call settleUndo (once the server responds
  // and an undo is possible) or cancelUndo (nothing changed / call failed).
  reserveUndo: (label: string, kind?: string) => string;
  settleUndo: (id: string, undoFn: () => Promise<void>, label?: string) => void;
  cancelUndo: (id: string) => void;
  undoTop: () => void;
  /**
   * Roll back the `count` most recent settled actions, newest first. Sequential
   * on purpose: two entries can touch the same row (categorise, then exclude),
   * and replaying them out of order — or concurrently — would leave the row in
   * whichever state lost the race.
   */
  undoMany: (count: number) => Promise<void>;
  /**
   * Undo the most recent settled entry tagged `kind`, wherever it sits in the
   * stack. Reads the ref, not render state, so rapid taps each undo a
   * different entry instead of all targeting the same one.
   */
  undoLatestOfKind: (kind: string) => Promise<void>;
  undoFromToast: () => void;
  dismissToast: () => void;
};

const UndoContext = createContext<UndoContextValue | null>(null);

export function UndoProvider({ children }: { children: React.ReactNode }) {
  const [stack, setStack] = useState<UndoEntry[]>([]);
  const [toastId, setToastId] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stackRef = useRef<UndoEntry[]>([]);

  // Keep stackRef in lockstep with the state *synchronously*. If we synced it in
  // an effect instead, rapid successive calls (e.g. clicking Undo several times
  // before React re-renders) would all read the same stale ref and undo the same
  // top entry repeatedly, skipping the ones underneath. Route every mutation
  // through here so the ref is always current within the same tick.
  const mutateStack = useCallback((updater: (s: UndoEntry[]) => UndoEntry[]) => {
    const next = updater(stackRef.current);
    stackRef.current = next;
    setStack(next);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const newId = () => (crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);

  const showToastFor = useCallback((id: string) => {
    setToastId(id);
    clearTimer();
    timerRef.current = setTimeout(() => setToastId(null), 5000);
  }, [clearTimer]);

  // Drop the oldest entries once the stack is full. Trimming here (rather than
  // in each caller) keeps `reserveUndo`'s click-order guarantee intact.
  const push = useCallback((s: UndoEntry[], entry: UndoEntry) => {
    const next = [...s, entry];
    return next.length > MAX_UNDO_STACK ? next.slice(next.length - MAX_UNDO_STACK) : next;
  }, []);

  const recordUndo = useCallback((label: string, undoFn: () => Promise<void>, kind?: string) => {
    const id = newId();
    mutateStack((s) => push(s, { id, label, undo: undoFn, kind }));
    showToastFor(id);
  }, [showToastFor, mutateStack, push]);

  const reserveUndo = useCallback((label: string, kind?: string) => {
    const id = newId();
    // Placeholder undo is a no-op; the slot only becomes undo-eligible once
    // settleUndo swaps in the real function and clears `pending`.
    mutateStack((s) => push(s, { id, label, undo: async () => {}, pending: true, kind }));
    return id;
  }, [mutateStack, push]);

  const settleUndo = useCallback((id: string, undoFn: () => Promise<void>, label?: string) => {
    const existed = stackRef.current.some((e) => e.id === id);
    mutateStack((s) => s.map((e) => (
      e.id === id ? { ...e, undo: undoFn, pending: false, label: label ?? e.label } : e
    )));
    // Only surface the toast if the reservation is still on the stack (it may
    // have been undone/cleared while the server call was in flight).
    if (existed) showToastFor(id);
  }, [showToastFor, mutateStack]);

  const cancelUndo = useCallback((id: string) => {
    mutateStack((cur) => cur.filter((e) => e.id !== id));
    setToastId((cur) => (cur === id ? null : cur));
  }, [mutateStack]);

  const dismissToast = useCallback(() => {
    clearTimer();
    setToastId(null);
  }, [clearTimer]);

  const undoTop = useCallback(() => {
    const s = stackRef.current;
    // Undo the most recent *settled* action, skipping any slots whose server
    // call is still in flight (their undo isn't known yet).
    let idx = s.length - 1;
    while (idx >= 0 && s[idx].pending) idx--;
    if (idx < 0) return;
    const top = s[idx];
    mutateStack((cur) => cur.filter((e) => e.id !== top.id));
    setToastId((cur) => (cur === top.id ? null : cur));
    void runUndo(top);
  }, [mutateStack]);

  const undoMany = useCallback(async (count: number) => {
    for (let n = 0; n < count; n++) {
      const s = stackRef.current;
      let idx = s.length - 1;
      while (idx >= 0 && s[idx].pending) idx--;
      if (idx < 0) return; // ran out of settled entries
      const entry = s[idx];
      // Pop before awaiting so a second caller can't grab the same entry.
      mutateStack((cur) => cur.filter((e) => e.id !== entry.id));
      setToastId((cur) => (cur === entry.id ? null : cur));
      // One failed revert shouldn't strand the rest of the batch; it says so.
      await runUndo(entry);
    }
  }, [mutateStack]);

  const undoLatestOfKind = useCallback(async (kind: string) => {
    const s = stackRef.current;
    let idx = s.length - 1;
    while (idx >= 0 && (s[idx].pending || s[idx].kind !== kind)) idx--;
    if (idx < 0) return;
    const entry = s[idx];
    // Pop before awaiting so a second tap can't grab the same entry.
    mutateStack((cur) => cur.filter((e) => e.id !== entry.id));
    setToastId((cur) => (cur === entry.id ? null : cur));
    await runUndo(entry);
  }, [mutateStack]);

  const undoFromToast = useCallback(() => {
    const id = toastId;
    if (!id) return;
    const entry = stackRef.current.find((e) => e.id === id);
    if (!entry) {
      setToastId(null);
      return;
    }
    mutateStack((cur) => cur.filter((e) => e.id !== id));
    clearTimer();
    setToastId(null);
    void runUndo(entry);
  }, [toastId, clearTimer, mutateStack]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const toastEntry = toastId ? stack.find((e) => e.id === toastId) ?? null : null;

  return (
    <UndoContext.Provider value={{ stack, toastEntry, recordUndo, reserveUndo, settleUndo, cancelUndo, undoTop, undoMany, undoLatestOfKind, undoFromToast, dismissToast }}>
      {children}
    </UndoContext.Provider>
  );
}

export function useUndo() {
  const ctx = useContext(UndoContext);
  if (!ctx) throw new Error("useUndo must be used within UndoProvider");
  return ctx;
}
