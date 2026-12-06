"use client";

import { useState, useTransition } from "react";
import { importDebtFromAccounts } from "@/lib/debt-actions";
import type { DebtScope } from "@/lib/debt";

export function ImportFromAccountsButton({ defaultScope }: { defaultScope: DebtScope }) {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  function handleClick() {
    setResult(null);
    startTransition(async () => {
      const res = await importDebtFromAccounts(defaultScope);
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
        {isPending ? "Importing…" : "Import from Accounts"}
      </button>
      {result && (
        <span className={`text-xs font-medium ${result.ok ? "text-pos" : "text-neg"}`}>
          {result.message}
        </span>
      )}
    </div>
  );
}