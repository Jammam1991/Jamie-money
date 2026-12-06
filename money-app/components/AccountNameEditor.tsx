"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";

type Props = {
  accountId: string;
  currentName: string;
  customName: string | null;
};

// Inline pencil → input → save for renaming any account (Plaid or manual).
// Saving an empty value clears the custom name and reverts to the bank's name.
export function AccountNameEditor({ accountId, currentName, customName }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(customName ?? currentName);

  // Reset when switching to a different account so stale name doesn't carry over.
  useEffect(() => {
    setEditing(false);
    setValue(customName ?? currentName);
  }, [accountId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/accounts/rename", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: accountId, name: value }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        setError((j as { error?: string }).error ?? "Save failed");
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

  function cancel() {
    setEditing(false);
    setValue(customName ?? currentName);
    setError(null);
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="ml-1.5 text-faint hover:text-accent transition-colors"
        title="Rename account"
        aria-label="Rename account"
      >
        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M15.232 5.232l3.536 3.536M9 13l6.586-6.586a2 2 0 112.828 2.828L11.828 15.828A2 2 0 0110 16.414H8v-2a2 2 0 01.586-1.414z"
          />
        </svg>
      </button>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") cancel();
        }}
        autoFocus
        placeholder={currentName}
        className="w-44 text-sm px-2 py-0.5 border border-border rounded-md focus:outline-none focus:ring-1 focus:ring-indigo-400"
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
        onClick={cancel}
        className="text-[11px] text-muted hover:text-foreground"
      >
        Cancel
      </button>
      {error && <span className="text-[10px] text-neg">{error}</span>}
    </span>
  );
}