"use client";

import { useState, useTransition } from "react";
import { seedDebtFromSimplifi } from "@/lib/debt-actions";

export function ImportSimplifiButton() {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  function handleClick() {
    setResult(null);
    startTransition(async () => {
      const res = await seedDebtFromSimplifi();
      setResult(res);
    });
  }

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={handleClick}
        disabled={isPending}
        className="text-xs px-3 py-1.5 rounded-lg border border-border bg-card text-muted hover:bg-surface hover:border-ring transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isPending ? "Importing…" : "Import Simplifi"}
      </button>
      {result && (
        <span
          className={`text-xs font-medium ${result.ok ? "text-pos" : "text-neg"}`}
        >
          {result.message}
        </span>
      )}
    </div>
  );
}