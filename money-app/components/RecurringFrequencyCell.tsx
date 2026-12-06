"use client";

import { useState } from "react";
import { CADENCE_LABEL, type Cadence } from "@/lib/cashflow";
import { addManualRecurring } from "@/app/personal/recurring/actions";

const CADENCES: Cadence[] = ["weekly", "biweekly", "monthly", "quarterly", "yearly"];

export function RecurringFrequencyCell({
  payeeRaw,
  manualPayeeKey,
  cadence,
  amount,
  category,
  usage,
}: {
  payeeRaw: string;
  manualPayeeKey: string | undefined;
  cadence: Cadence;
  amount: number;
  category: string | null;
  usage: string;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(newCadence: Cadence) {
    setSaving(true);
    const prefix = usage === "Business" ? "biz|" : usage === "Lennon Court" ? "lc|" : usage === "Joint" ? "joint|" : "";
    const payeeKey = manualPayeeKey ?? (prefix + payeeRaw.toLowerCase().replace(/\s+/g, " "));
    const result = await addManualRecurring({ payeeRaw, payeeKey, cadence: newCadence, amount, category });
    setSaving(false);
    if (result.ok) {
      setEditing(false);
    } else {
      setError(result.message ?? "Failed to save");
    }
  }

  if (editing) {
    return (
      <select
        autoFocus
        defaultValue={cadence}
        disabled={saving}
        onChange={(e) => save(e.target.value as Cadence)}
        onBlur={() => { if (!saving) setEditing(false); }}
        className="text-xs border border-accent/30 rounded px-1 py-0.5 bg-accent/10 focus:outline-none focus:ring-1 focus:ring-indigo-400/50 disabled:opacity-60"
      >
        {CADENCES.map((c) => (
          <option key={c} value={c}>{CADENCE_LABEL[c]}</option>
        ))}
      </select>
    );
  }

  return (
    <button
      type="button"
      onClick={() => { setError(null); setEditing(true); }}
      className="text-xs text-faint hover:text-accent transition-colors"
      title={error ?? "Click to change frequency"}
    >
      {CADENCE_LABEL[cadence]}
      {error && <span className="ml-1 text-neg">!</span>}
    </button>
  );
}