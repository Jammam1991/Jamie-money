"use client";

// Shared, per-account store for the Past Due "count in balance?" toggles.
//
// Unchecking a past-due row removes it from the running balance AND from the
// forward forecast that starts from it — a reversible what-if that never edits
// stored data. State lives in localStorage so it survives reloads; both the row
// list (CfAccountSection) and the sticky "goes negative" banner (CashflowShell)
// read from here so they can never disagree.

import { useSyncExternalStore, useMemo } from "react";
import type { CfAcctProjection, CfTxItem } from "./types";

const listeners = new Set<() => void>();
const storageKey = (path: string) => `cf:pastdue:excluded:${path}`;

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

function readRaw(path: string): string {
  try { return localStorage.getItem(storageKey(path)) ?? ""; } catch { return ""; }
}

// Stable per-row key: expected date + label + amount. Survives reloads as long
// as the forecast is stable; if an item's amount changes it simply re-includes.
export function pastDueRowKey(item: CfTxItem, dayDate: string): string {
  return `${item.expectedDate ?? dayDate}|${item.label}|${item.amount}`;
}

// Subscribe to the excluded-key set for one account. Returns a stable Set that
// only changes identity when the stored value actually changes.
export function usePastDueExcluded(path: string): Set<string> {
  const raw = useSyncExternalStore(subscribe, () => readRaw(path), () => "");
  return useMemo(() => {
    try { return raw ? new Set(JSON.parse(raw) as string[]) : new Set<string>(); }
    catch { return new Set<string>(); }
  }, [raw]);
}

// Same store, read for several accounts at once.
//
// usePastDueExcluded takes one path, and hooks cannot be called in a loop — so
// a summary across every account (the outlook banner) needs this. The snapshot
// is the raw values joined, so its identity only changes when one of them
// actually does.
export function usePastDueExcludedMany(paths: string[]): Map<string, Set<string>> {
  const key = paths.join("\u0000");
  const raw = useSyncExternalStore(
    subscribe,
    () => paths.map((p) => readRaw(p)).join("\u0001"),
    () => "",
  );
  return useMemo(() => {
    const list = key ? key.split("\u0000") : [];
    const parts = raw.split("\u0001");
    const map = new Map<string, Set<string>>();
    list.forEach((p, i) => {
      const r = parts[i] ?? "";
      try { map.set(p, r ? new Set(JSON.parse(r) as string[]) : new Set<string>()); }
      catch { map.set(p, new Set<string>()); }
    });
    return map;
  }, [raw, key]);
}

// Flip one row in/out of the balance and notify all subscribers.
export function togglePastDueExcluded(path: string, key: string) {
  const raw = readRaw(path);
  let set: Set<string>;
  try { set = raw ? new Set(JSON.parse(raw) as string[]) : new Set(); }
  catch { set = new Set(); }
  if (set.has(key)) set.delete(key); else set.add(key);
  try { localStorage.setItem(storageKey(path), JSON.stringify([...set])); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export type AdjustedProjection = {
  adjustedPastDue: CfAcctProjection["pastDue"];
  adjustedMonths: CfAcctProjection["months"];
  forwardAdjust: number;
  excludedCount: number;
  overallNegative: boolean;
  firstNegativeDate: string | undefined;
};

// Recompute the past-due running balances counting only the checked rows, then
// apply the resulting uniform offset to every forward-forecast balance (the
// forward projection starts from today's balance + all past-due money).
export function adjustProjection(acct: CfAcctProjection, excluded: Set<string>): AdjustedProjection {
  let bal = acct.balance;
  let excludedSum = 0;
  let excludedCount = 0;
  const adjustedPastDue = acct.pastDue.map((day) => {
    let included = 0;
    for (const item of day.items) {
      // "Already came out" money is inside acct.balance already — adding it
      // here would spend it twice. It also isn't a what-if, so it can't be
      // excluded.
      if (item.alreadyOut) continue;
      if (excluded.has(pastDueRowKey(item, day.date))) { excludedSum += item.amount; excludedCount++; }
      else included += item.amount;
    }
    bal = Math.round((bal + included) * 100) / 100;
    return { ...day, endingBalance: bal };
  });
  const forwardAdjust = -excludedSum;
  const adjustedMonths = forwardAdjust === 0
    ? acct.months
    : acct.months.map((m) => {
        const days = m.days.map((d) => ({
          ...d,
          endingBalance: Math.round((d.endingBalance + forwardAdjust) * 100) / 100,
        }));
        return { ...m, days, goesNegative: days.some((d) => d.endingBalance < 0) };
      });
  const overallNegative = acct.type === "bank" && adjustedMonths.some((m) => m.days.some((d) => d.endingBalance < 0));
  const firstNegativeDate = overallNegative
    ? adjustedMonths.flatMap((m) => m.days).find((d) => d.endingBalance < 0)?.date
    : undefined;
  return { adjustedPastDue, adjustedMonths, forwardAdjust, excludedCount, overallNegative, firstNegativeDate };
}
