"use client";

import { useRouter } from "next/navigation";
import { HIDE_CARS_PARAM, HIDE_CARS_VALUE, HIDE_TD_PARAM, HIDE_TD_VALUE, type DebtScope } from "@/lib/debt";

const SCOPE_OPTIONS: { value: DebtScope; label: string }[] = [
  { value: "chris", label: "Chris" },
  { value: "jamie", label: "Jamie" },
  { value: "joint", label: "Joint" },
  { value: "business", label: "Business" },
  { value: "lennon", label: "Lennon" },
];

export function GlobalDebtScopeFilter({
  active,
  sort,
  hideCars,
  hideTd,
  scopes,
}: {
  active: DebtScope[];
  sort?: string;
  /** Carry "Exclude cars" through a scope change instead of resetting it. */
  hideCars?: boolean;
  /** Same for "Include TD Bank loans" being off. */
  hideTd?: boolean;
  /** Scopes the current Global tab (All / Chris Only / Jamie Only) allows.
   *  Omit for every scope. A single-scope tab has nothing to filter, so the
   *  chip row hides itself entirely. */
  scopes?: DebtScope[];
}) {
  const router = useRouter();

  const options = scopes
    ? SCOPE_OPTIONS.filter((o) => scopes.includes(o.value))
    : SCOPE_OPTIONS;
  if (options.length <= 1) return null;

  const allScopes = options.map((o) => o.value);
  const isAll = allScopes.every((s) => active.includes(s));

  function toggleScope(scope: DebtScope | "all") {
    let next: DebtScope[];
    if (scope === "all") {
      next = [...allScopes];
    } else {
      if (active.includes(scope)) {
        const without = active.filter((s) => s !== scope);
        next = without.length > 0 ? without : [scope]; // prevent empty
      } else {
        next = [...active, scope];
      }
    }

    const allSelected = allScopes.every((s) => next.includes(s));
    const params = new URLSearchParams();
    if (!allSelected) params.set("scope", next.join(","));
    if (sort) params.set("sort", sort);
    if (hideCars) params.set(HIDE_CARS_PARAM, HIDE_CARS_VALUE);
    if (hideTd) params.set(HIDE_TD_PARAM, HIDE_TD_VALUE);
    const href = `/global/debt${params.toString() ? `?${params}` : ""}`;
    router.push(href, { scroll: false });
  }

  return (
    <>
      <button
        onClick={() => toggleScope("all")}
        className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
          isAll
            ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
            : "bg-card text-muted border-border hover:bg-surface"
        }`}
      >
        All
      </button>
      {options.map((opt) => {
        const isActive = active.includes(opt.value);
        return (
          <button
            key={opt.value}
            onClick={() => toggleScope(opt.value)}
            className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
              isActive
                ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                : "bg-card text-muted border-border hover:bg-surface"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </>
  );
}
