"use client";

import { Suspense } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";

/**
 * "Mine" / "Legal" toggle for the individual (Chris/Jamie) Debt tabs.
 *
 *  • "Mine" (default) — the normal scoped view: just this profile's own debt.
 *  • "Legal" — also pulls in accounts scoped to someone else where this
 *    profile is `secured_by` (e.g. Jamie's car loan that Chris co-signed).
 *    Those extra accounts get merged into every total on the page and
 *    flagged with a "Co-signed" badge so they stay visually distinct.
 *
 * Lives in the URL (`?legal=on`) so the server component recomputes totals
 * with the wider account set — same pattern as OperationalToggle.
 */
function Inner() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const on = searchParams.get("legal") === "on";

  function setOn(next: boolean) {
    const params = new URLSearchParams(searchParams.toString());
    if (next) params.set("legal", "on");
    else params.delete("legal");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return (
    <div
      className="inline-flex rounded-lg border border-border p-0.5 text-xs font-semibold"
      title="Legal: also show debt you're legally liable for, even when it's scoped to someone else's profile"
    >
      {([false, true] as const).map((v) => (
        <button
          key={String(v)}
          type="button"
          onClick={() => setOn(v)}
          className={`px-3 py-1.5 rounded-md transition-colors ${
            on === v
              ? "bg-accent text-white shadow-sm"
              : "text-muted hover:text-foreground hover:bg-foreground/5"
          }`}
        >
          {v ? "Legal" : "Mine"}
        </button>
      ))}
    </div>
  );
}

export function LegalDebtToggle() {
  return (
    <Suspense fallback={<div className="h-8 w-24 bg-surface rounded-lg animate-pulse" />}>
      <Inner />
    </Suspense>
  );
}
