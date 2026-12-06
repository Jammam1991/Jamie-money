"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function AccountExcludeToggle({
  accountId,
  isExcluded,
}: {
  accountId: string;
  isExcluded: boolean;
}) {
  const router = useRouter();
  const [excluded, setExcluded] = useState(isExcluded);
  const [saving, setSaving] = useState(false);

  async function toggle() {
    const next = !excluded;
    setSaving(true);
    try {
      await fetch("/api/accounts/exclude", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: accountId, is_excluded: next }),
      });
      setExcluded(next);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative group">
      <button
        type="button"
        onClick={toggle}
        disabled={saving}
        className={`text-[10px] px-1.5 py-0.5 rounded font-semibold transition-colors disabled:opacity-40 ${
          excluded
            ? "bg-neg/10 text-neg hover:bg-rose-200"
            : "bg-surface text-muted hover:bg-surface"
        }`}
      >
        {excluded ? "Excluded" : "Exclude"}
      </button>
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-52 rounded-lg bg-inverted px-2.5 py-1.5 text-[11px] leading-snug text-white shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-150 z-50 text-center">
        {excluded
          ? "Balance is hidden from personal net worth. Transactions still appear. Click to re-include."
          : "Hide this account's balance from personal net worth totals. Transactions still appear."}
        <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-border" />
      </span>
    </div>
  );
}