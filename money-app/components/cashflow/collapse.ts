"use client";

// Per-account collapsed state for the forecast cards.
//
// Read through useSyncExternalStore rather than an effect: the page is
// server-rendered, so reading localStorage during render would mismatch at
// hydration, and reading it in an effect means a second render pass on every
// card. The server snapshot is always "open".

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const key = (path: string) => `cf-collapsed|${path}`;

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

export function useCollapsed(path: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => {
      try { return localStorage.getItem(key(path)) === "1"; } catch { return false; }
    },
    () => false,
  );
}

export function toggleCollapsed(path: string) {
  let next = true;
  try {
    next = localStorage.getItem(key(path)) !== "1";
    localStorage.setItem(key(path), next ? "1" : "0");
  } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
