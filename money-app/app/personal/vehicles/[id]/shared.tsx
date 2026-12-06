"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export const INPUT =
  "w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm bg-card text-foreground focus:outline-none focus:ring-2 focus:ring-blue-500";
export const LABEL = "block text-xs font-medium text-muted mb-1";
export const BTN = "px-4 py-2 rounded-lg text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors";

/** Runs a server action, shows its error, refreshes the page on success. */
export function useAct() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function act(fn: () => Promise<{ error: string | null } | void>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await fn();
        if (res && res.error) { setError(res.error); return; }
        after?.();
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong — try again.");
      }
    });
  }
  return { pending, error, act, setError };
}

export function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="px-5 py-3 border-b border-border flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {right}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return <p className="text-xs text-neg bg-neg/10 border border-neg/30 rounded-md px-3 py-2">{error}</p>;
}

export function fmtDay(d: string | null) {
  if (!d) return "—";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function DeleteButton({ onClick, disabled, label = "Delete" }: { onClick: () => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => { if (confirm(`${label}? This can't be undone.`)) onClick(); }}
      className="text-faint hover:text-neg p-1 rounded"
      title={label}
      aria-label={label}
    >
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
      </svg>
    </button>
  );
}
