"use client";

import { useState, useTransition } from "react";
import { updateAccountBalance } from "./actions";

export function EditBalance({
  accountId,
  currentBalance,
  accountType,
}: {
  accountId: string;
  currentBalance: number | null;
  accountType: string;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(
    currentBalance != null ? String(Math.abs(currentBalance)) : "",
  );
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState("");

  const isCredit = accountType === "credit" || accountType === "loan";

  function handleSave() {
    const n = parseFloat(value.replace(/[$,]/g, ""));
    if (isNaN(n) || n < 0) {
      setError("Enter a valid positive number.");
      return;
    }
    setError("");
    startTransition(async () => {
      const r = await updateAccountBalance(accountId, n);
      if (r.ok) {
        setEditing(false);
      } else {
        setError(r.message ?? "Failed to save.");
      }
    });
  }

  const displayBalance =
    currentBalance != null
      ? `${currentBalance < 0 ? "-" : ""}$${Math.abs(currentBalance).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : "$0.00";

  if (!editing) {
    return (
      <div className="flex items-center gap-2">
        <span className={`text-3xl font-bold tabular-nums ${currentBalance != null && currentBalance < 0 ? "text-neg" : "text-foreground"}`}>
          {displayBalance}
        </span>
        <button
          onClick={() => setEditing(true)}
          className="text-xs text-faint hover:text-pos transition-colors px-1.5 py-0.5 rounded border border-border hover:border-pos/30"
        >
          Edit
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="flex items-center gap-1">
        <span className="text-sm text-muted">$</span>
        <input
          type="number"
          step="0.01"
          min="0"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleSave();
            if (e.key === "Escape") setEditing(false);
          }}
          className="w-36 px-2 py-1 text-lg font-semibold border border-green-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-300"
          placeholder="0.00"
        />
      </div>
      <button
        onClick={handleSave}
        disabled={isPending}
        className="text-sm font-semibold px-3 py-1 rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
      >
        {isPending ? "Saving…" : "Save"}
      </button>
      <button
        onClick={() => setEditing(false)}
        className="text-sm text-muted hover:text-foreground"
      >
        Cancel
      </button>
      {isCredit && (
        <p className="w-full text-xs text-faint">
          Enter the amount you owe (e.g. 1500 for $1,500 balance).
        </p>
      )}
      {error && <p className="w-full text-xs text-neg">{error}</p>}
    </div>
  );
}