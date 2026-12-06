"use client";

import { useRef, useState } from "react";
import { type Cadence } from "@/lib/cashflow";
import { addManualRecurring } from "@/app/personal/recurring/actions";

function fmtMoney(n: number) {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function RecurringAmountCell({
  payeeRaw,
  manualPayeeKey,
  amount,
  cadence,
  category,
  usage,
}: {
  payeeRaw: string;
  manualPayeeKey: string | undefined;
  amount: number;
  cadence: Cadence;
  category: string | null;
  usage: string;
}) {
  const isIncome = amount > 0;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(Math.abs(amount)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const committedRef = useRef(false);

  function startEdit() {
    setValue(String(Math.abs(amount)));
    setError(null);
    committedRef.current = false;
    setEditing(true);
  }

  async function commit() {
    if (committedRef.current || saving) return;
    committedRef.current = true;
    const parsed = parseFloat(value);
    if (isNaN(parsed) || parsed <= 0) {
      setError("Invalid amount");
      committedRef.current = false;
      return;
    }
    setSaving(true);
    const prefix = usage === "Business" ? "biz|" : usage === "Lennon Court" ? "lc|" : usage === "Joint" ? "joint|" : "";
    const payeeKey = manualPayeeKey ?? (prefix + payeeRaw.toLowerCase().replace(/\s+/g, " "));
    const signedAmount = isIncome ? parsed : -parsed;
    const result = await addManualRecurring({ payeeRaw, payeeKey, cadence, amount: signedAmount, category });
    setSaving(false);
    if (result.ok) {
      setEditing(false);
    } else {
      setError(result.message ?? "Failed to save");
      committedRef.current = false;
    }
  }

  function cancel() {
    committedRef.current = true;
    setValue(String(Math.abs(amount)));
    setError(null);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="flex items-center justify-end gap-0.5">
        <span className={`text-xs font-semibold ${isIncome ? "text-pos" : "text-neg"}`}>
          {isIncome ? "+" : "−"}
        </span>
        <input
          autoFocus
          type="number"
          min="0"
          step="0.01"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            if (e.key === "Escape") cancel();
          }}
          onBlur={commit}
          disabled={saving}
          className="w-20 text-sm text-right font-semibold tabular-nums bg-accent/10 border border-accent/30 rounded px-1 py-0.5 outline-none focus:ring-2 focus:ring-indigo-400/40 disabled:opacity-60"
        />
        {error && <span className="text-[10px] text-neg ml-1">!</span>}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startEdit}
      className={`text-right font-semibold tabular-nums whitespace-nowrap hover:opacity-70 transition-opacity ${isIncome ? "text-pos" : "text-neg"}`}
      title={error ?? "Click to edit amount"}
    >
      {isIncome ? "+" : "−"}{fmtMoney(Math.abs(amount))}
      {error && <span className="ml-1 text-neg text-[10px]">!</span>}
    </button>
  );
}