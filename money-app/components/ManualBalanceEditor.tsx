"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Props = {
  accountId: string;
  currentBalance: number | null;
  currency: string;
};

// Inline pencil → input → save for editing a manual account's balance.
// Renders next to the balance on the settings/accounts page.
export function ManualBalanceEditor({ accountId, currentBalance, currency }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState<string>(
    currentBalance == null ? "" : String(currentBalance),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/accounts/manual", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account_id: accountId,
          current_balance: value.trim() === "" ? null : Number(value),
        }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError(j.error ?? "Save failed");
        return;
      }
      setEditing(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="text-[10px] uppercase tracking-wider text-faint hover:text-accent font-semibold"
        title="Edit balance"
      >
        Edit
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs text-faint">{currency}</span>
      <input
        type="number"
        step="0.01"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        autoFocus
        className="w-24 text-right text-xs px-2 py-1 border border-border rounded-md focus:outline-none focus:ring-1 focus:ring-indigo-400"
      />
      <button
        type="button"
        onClick={save}
        disabled={busy}
        className="text-[11px] font-semibold text-accent hover:text-accent disabled:opacity-50"
      >
        {busy ? "…" : "Save"}
      </button>
      <button
        type="button"
        onClick={() => {
          setEditing(false);
          setValue(currentBalance == null ? "" : String(currentBalance));
          setError(null);
        }}
        className="text-[11px] text-muted hover:text-foreground"
      >
        Cancel
      </button>
      {error && <span className="text-[10px] text-neg">{error}</span>}
    </div>
  );
}