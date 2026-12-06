"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Owner = "chris" | "jamie" | "joint" | "lennon";

const OPTIONS: { value: Owner; label: string }[] = [
  { value: "chris", label: "CM" },
  { value: "jamie", label: "JM" },
  { value: "joint", label: "Joint" },
  { value: "lennon", label: "LC" },
];

export function AccountOwnerToggle({
  accountId,
  currentOwner,
}: {
  accountId: string;
  currentOwner: string | null;
}) {
  const router = useRouter();
  const [owner, setOwner] = useState<string | null>(currentOwner);
  const [saving, setSaving] = useState(false);

  async function handleChange(value: string) {
    const next = value === "" ? null : (value as Owner);
    setSaving(true);
    try {
      await fetch("/api/accounts/owner", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: accountId, owner: next }),
      });
      setOwner(next);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <select
      value={owner ?? ""}
      onChange={(e) => handleChange(e.target.value)}
      disabled={saving}
      className="text-[11px] text-muted bg-surface hover:bg-surface border-0 rounded px-1.5 py-0.5 font-semibold cursor-pointer disabled:opacity-40 transition-colors focus:outline-none focus:ring-1 focus:ring-indigo-400"
    >
      <option value="">Owner —</option>
      {OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}