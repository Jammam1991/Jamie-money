"use client";

import { useState, useTransition } from "react";
import { setPreference } from "@/app/settings/actions";
import { PREF_DARK_SIDEBAR, PREF_HIDE_HIDDEN, PREF_SHOW_PENDING, type Prefs } from "@/lib/preference-keys";

export function PreferencesPanel({ prefs }: { prefs: Prefs }) {
  // Local state gives immediate visual feedback; server persists in background.
  const [local, setLocal] = useState<Prefs>(prefs);
  const [, startTransition] = useTransition();

  function toggle(key: typeof PREF_DARK_SIDEBAR | typeof PREF_HIDE_HIDDEN | typeof PREF_SHOW_PENDING) {
    const field =
      key === PREF_DARK_SIDEBAR ? "darkSidebar" :
      key === PREF_HIDE_HIDDEN  ? "hideHiddenAccounts" :
                                   "showPending";
    const next = !local[field as keyof Prefs];
    setLocal((p) => ({ ...p, [field]: next }));
    startTransition(() => setPreference(key, next));
  }

  return (
    <div className="px-5 py-1 divide-y divide-border">
      <PrefRow
        label="Dark sidebar"
        description="Keep the navigation sidebar dark regardless of system theme"
        enabled={local.darkSidebar}
        onToggle={() => toggle(PREF_DARK_SIDEBAR)}
      />
      <PrefRow
        label="Hide hidden accounts"
        description="Exclude accounts you've marked hidden from balance totals and charts"
        enabled={local.hideHiddenAccounts}
        onToggle={() => toggle(PREF_HIDE_HIDDEN)}
      />
      <PrefRow
        label="Show pending transactions"
        description="Include pending (not-yet-settled) transactions in your transaction list"
        enabled={local.showPending}
        onToggle={() => toggle(PREF_SHOW_PENDING)}
      />
    </div>
  );
}

export function PrefRow({
  label,
  description,
  enabled,
  onToggle,
  disabled = false,
}: {
  label: string;
  description: string;
  enabled: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <p className="text-xs text-muted mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={label}
        onClick={onToggle}
        disabled={disabled}
        className={`shrink-0 mt-0.5 inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed ${
          enabled ? "bg-indigo-600" : "bg-surface"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-card shadow transition-transform ${
            enabled ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}