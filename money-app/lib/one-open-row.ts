"use client";

import { useCallback, useSyncExternalStore } from "react";

// Only one task's details are open at a time, page-wide: opening a row closes
// whichever one was open before (your own to-dos and BoxingRX tasks alike).
let openKey: string | null = null;
const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function setOpenKey(k: string | null) {
  if (k === openKey) return;
  openKey = k;
  listeners.forEach((fn) => fn());
}

/** Open one row from outside it (e.g. a link that names a to-do). */
export function openOnlyRow(key: string) {
  setOpenKey(key);
}

/** [is this row open, open/close it] — like useState(false), but opening one
 *  row closes every other. Accepts a boolean or an updater function. */
export function useOneOpenRow(key: string): [boolean, (v: boolean | ((open: boolean) => boolean)) => void] {
  const open = useSyncExternalStore(subscribe, () => openKey === key, () => false);
  const set = useCallback((v: boolean | ((open: boolean) => boolean)) => {
    const isOpen = openKey === key;
    const next = typeof v === "function" ? v(isOpen) : v;
    if (next) setOpenKey(key);
    else if (isOpen) setOpenKey(null);
  }, [key]);
  return [open, set];
}
