"use client";

import { useRef, useState } from "react";
import { saveRecurringGroup } from "@/app/personal/recurring/actions";
import { groupColor } from "@/lib/group-color";

export { groupColor };

// Built-in section labels that map back to automatic routing (no custom group row).
// Selecting one of these clears the group so the item auto-routes by sign/category.
// The Personal recurring page splits expenses into six fixed buckets; the
// Business page only has Income/Expenses (see BusinessAccountFilter.tsx) — it
// has no auto-router for "Credit Cards"/"Loan Payments"/etc, so treating those
// as built-ins there would silently clear the group and strand the item in
// the generic Expenses bucket instead of creating the named section.
// Keyed by section id so a renamed bucket ("credit-cards" → "Loan & Cards")
// can be offered under the name the user actually sees on the page.
const PERSONAL_BUILT_INS: { key: string; label: string }[] = [
  { key: "income", label: "Income" },
  { key: "spending", label: "Spending" },
  { key: "credit-cards", label: "Credit Cards" },
  { key: "loan-payments", label: "Loan Payments" },
  { key: "business-cards", label: "Business Use Cards" },
  { key: "business-loans", label: "Business Loan Payments" },
];
const BUSINESS_BUILT_INS: { key: string; label: string }[] = [
  { key: "income", label: "Income" },
  { key: "expenses", label: "Expenses" },
];

export function RecurringGroupCell({
  recurringKey,
  currentGroup,
  allGroups,
  scope = "personal",
  sectionTitles = {},
}: {
  recurringKey: string;
  currentGroup: string | null;
  allGroups: string[];
  /** Which side owns the folder assignment — "personal" or "business". */
  scope?: string;
  /** Renamed built-in section titles, keyed by section id. */
  sectionTitles?: Record<string, string>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(currentGroup ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const committedRef = useRef(false);
  const listId = `grp-${recurringKey.replace(/[^a-z0-9]/gi, "-")}`;
  const builtIns = scope === "business" ? BUSINESS_BUILT_INS : PERSONAL_BUILT_INS;
  // Suggest the name shown on the page; still treat the factory name as
  // built-in so an older typed value doesn't spawn a duplicate custom section.
  const builtInLabels = builtIns.map((s) => sectionTitles[s.key] ?? s.label);
  const builtInSet = new Set([...builtInLabels, ...builtIns.map((s) => s.label)]);

  function startEdit() {
    setValue(currentGroup ?? "");
    setError(null);
    committedRef.current = false;
    setEditing(true);
  }

  async function commit() {
    if (committedRef.current || saving) return;
    committedRef.current = true;
    setSaving(true);
    // Built-in labels clear the group (auto-route by sign/category) instead of
    // creating a custom group row with the same name as a built-in section.
    const saveValue = builtInSet.has(value.trim()) ? "" : value;
    const result = await saveRecurringGroup(recurringKey, saveValue, scope);
    setSaving(false);
    if (!result.ok) {
      setError(result.message ?? "Failed to save");
      committedRef.current = false;
      return;
    }
    setEditing(false);
  }

  function cancel() {
    committedRef.current = true;
    setValue(currentGroup ?? "");
    setError(null);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="mt-1">
        <input
          autoFocus
          list={listId}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            if (e.key === "Escape") cancel();
          }}
          onBlur={commit}
          placeholder="Section name…"
          disabled={saving}
          className="w-full text-[11px] bg-card border border-accent/30 rounded px-1.5 py-0.5 outline-none focus:ring-1 focus:ring-indigo-400/50 disabled:opacity-60"
        />
        <datalist id={listId}>
          {builtInLabels.map((s) => <option key={`bi-${s}`} value={s} />)}
          {allGroups.filter((g) => !builtInSet.has(g)).map((g) => <option key={g} value={g} />)}
        </datalist>
        {error && <p className="text-[10px] text-neg mt-0.5">{error}</p>}
      </div>
    );
  }

  if (!currentGroup) return null;

  return (
    <div className="mt-1">
      <button
        type="button"
        onClick={startEdit}
        className="text-[10px] text-faint hover:text-muted transition-colors"
      >
        {currentGroup}
      </button>
    </div>
  );
}