"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { REFRESH_OPTIONS, optionForHours } from "@/lib/refresh-frequency";

// Per-account "Refresh frequency" picker. Sets how often this account's bank
// refreshes its billed Plaid data (balance, debts, investments). More frequent =
// fresher but a small per-bank Plaid cost; less frequent = cheaper. Persisted as
// plaid_accounts.balance_refresh_hours via /api/accounts/balance-refresh.
export function AccountRefreshFrequency({
  accountId,
  hours: initialHours,
}: {
  accountId: string;
  hours: number | null;
}) {
  const router = useRouter();
  const [hours, setHours] = useState<number | null>(initialHours);
  const [saving, setSaving] = useState(false);
  const current = optionForHours(hours);

  async function choose(nextHours: number | null) {
    const prev = hours;
    setHours(nextHours);
    setSaving(true);
    try {
      const res = await fetch("/api/accounts/balance-refresh", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: accountId, hours: nextHours }),
      });
      if (!res.ok) {
        setHours(prev); // revert on failure
        return;
      }
      router.refresh();
    } catch {
      setHours(prev);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative group inline-flex items-center gap-1">
      <span className="text-[10px] text-faint uppercase tracking-wider">Refresh</span>
      <div className="relative">
        <select
          value={current.hours == null ? "weekly" : String(current.hours)}
          onChange={(e) => choose(e.target.value === "weekly" ? null : Number(e.target.value))}
          disabled={saving}
          aria-label="Refresh frequency"
          className="appearance-none text-[10px] font-semibold pl-1.5 pr-5 py-0.5 rounded bg-surface text-foreground hover:bg-surface/70 disabled:opacity-40 cursor-pointer focus:outline-none focus:ring-1 focus:ring-accent"
        >
          {REFRESH_OPTIONS.map((o) => (
            <option key={o.label} value={o.hours == null ? "weekly" : String(o.hours)}>
              {o.label}
            </option>
          ))}
        </select>
        <svg
          className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 w-3 h-3 text-muted"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </div>
      <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-60 rounded-lg bg-inverted px-2.5 py-1.5 text-[11px] leading-snug text-white shadow-lg opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity duration-150 z-50 text-center">
        {current.blurb} This bank refreshes its balance, debts, and investments at this cadence. Other accounts on the same bank follow the fastest one set.
        <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-border" />
      </span>
    </div>
  );
}
