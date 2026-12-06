"use client";

import { useTransition } from "react";
import { setDebtScope } from "@/lib/debt-actions";
import type { DebtScope } from "@/lib/debt";

const OPTIONS: { value: Exclude<DebtScope, "business">; label: string }[] = [
  { value: "chris", label: "Chris" },
  { value: "jamie", label: "Jamie" },
  { value: "lennon", label: "LC" },
  { value: "joint", label: "Joint" },
];

export function JointToggle({ accountId, scope }: { accountId: string; scope: DebtScope }) {
  const [isPending, startTransition] = useTransition();

  if (scope !== "chris" && scope !== "jamie" && scope !== "lennon" && scope !== "joint") return null;

  function handleClick(next: DebtScope) {
    if (next === scope) return;
    startTransition(async () => {
      await setDebtScope(accountId, next);
    });
  }

  return (
    <div className="inline-flex rounded-lg border border-border overflow-hidden text-xs font-medium">
      {OPTIONS.map((o) => {
        const active = o.value === scope;
        return (
          <button
            key={o.value}
            type="button"
            disabled={isPending}
            onClick={() => handleClick(o.value)}
            className={`px-3 py-1.5 transition-colors ${
              active
                ? "bg-indigo-600 text-white"
                : "bg-card text-muted hover:bg-surface disabled:opacity-50"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}