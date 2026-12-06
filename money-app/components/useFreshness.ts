"use client";

import { useSyncExternalStore } from "react";
import { describeFreshness, type DataFreshness } from "@/lib/data-freshness";

// "Data 12:18 PM" depends on the local clock, so it can't be rendered on the
// server without a hydration mismatch, and it has to re-render as it ages.
// useSyncExternalStore covers both: the server snapshot is null (badge shows a
// neutral fallback), and the subscription re-renders on each tick.
const TICK_MS = 30_000;

function subscribe(onChange: () => void) {
  const t = setInterval(onChange, TICK_MS);
  return () => clearInterval(t);
}

// Bucketed so the snapshot is stable between ticks — returning a raw Date.now()
// would make React think the store changed on every render.
const getSnapshot = () => Math.floor(Date.now() / TICK_MS);
const getServerSnapshot = () => null;

export function useFreshness(iso: string | null): DataFreshness | null {
  const tick = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (tick === null) return null; // server render / first paint
  return describeFreshness(iso);
}
