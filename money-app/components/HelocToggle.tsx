"use client";

import { useTransition } from "react";
import { setHelocFilter } from "@/lib/heloc-actions";

const OPTIONS = [
  { value: false, label: "Incl. HELOC" },
  { value: true, label: "Excl. HELOC" },
];

export function HelocToggle({ helocExcluded }: { helocExcluded: boolean }) {
  const [isPending, startTransition] = useTransition();

  function handleClick(next: boolean) {
    if (next === helocExcluded) return;
    startTransition(async () => {
      await setHelocFilter(next);
    });
  }

  return (
    <div className="inline-flex rounded-lg border border-border overflow-hidden text-xs font-medium">
      {OPTIONS.map((o) => {
        const active = o.value === helocExcluded;
        return (
          <button
            key={String(o.value)}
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
