"use client";

import { useSyncExternalStore } from "react";
import { isBudgetSortKey, type BudgetSortKey } from "@/lib/budget-sort";

// One remembered choice shared by every budget page, so picking "Name" on
// Personal also shows Name on Business and Jamie. Per-browser only. Kept in a
// tiny store so the two lists stacked on the Global budget move together.
const SORT_PREF_KEY = "budgetListSort";
const CHANGE_EVENT = "budget-sort-change";
// The pick made this visit, so the sort still works if storage is blocked.
let pickedThisVisit: BudgetSortKey | null = null;

function readSort(): BudgetSortKey {
  if (pickedThisVisit) return pickedThisVisit;
  try {
    const saved = localStorage.getItem(SORT_PREF_KEY);
    return isBudgetSortKey(saved) ? saved : "custom";
  } catch {
    return "custom"; // storage blocked — keep the default
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== SORT_PREF_KEY) return;
    pickedThisVisit = null; // another tab changed it — follow that
    onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useBudgetSort() {
  // Server render always starts at "custom" so it matches the first paint.
  const sortKey = useSyncExternalStore(subscribe, readSort, () => "custom" as BudgetSortKey);

  function changeSort(key: BudgetSortKey) {
    pickedThisVisit = key;
    try { localStorage.setItem(SORT_PREF_KEY, key); } catch { /* ignore */ }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }

  return { sortKey, changeSort };
}

const LABELS: Record<BudgetSortKey, string> = {
  custom: "My order",
  name: "Name",
  amount: "Amount",
  over: "Over budget",
  under: "Under budget",
};

export function BudgetSortBar({
  value,
  onChange,
  customLabel,
}: {
  value: BudgetSortKey;
  onChange: (key: BudgetSortKey) => void;
  // Pages with no drag order call the first option "Default" instead.
  customLabel?: string;
}) {
  const keys: BudgetSortKey[] = ["custom", "name", "amount", "over", "under"];
  return (
    <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Sort categories">
      <span className="text-xs font-semibold text-faint mr-0.5">Sort</span>
      {keys.map((k) => {
        const active = value === k;
        return (
          <button
            key={k}
            type="button"
            onClick={() => onChange(k)}
            aria-pressed={active}
            className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
              active
                ? "bg-accent/10 text-accent border-accent/40"
                : "text-muted border-border hover:text-foreground hover:bg-surface"
            }`}
          >
            {k === "custom" && customLabel ? customLabel : LABELS[k]}
          </button>
        );
      })}
    </div>
  );
}
