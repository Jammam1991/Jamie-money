"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

export type PendingMatchRow = {
  quality: "exact" | "likely" | "none";
  manual: { id: string; date: string; payee: string | null; amount: number; account: string | null };
  posted: { id: string; date: string; payee: string | null; amount: number; account: string | null };
};

function fmtMoney(n: number): string {
  return (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/**
 * "You logged this by hand — the bank just posted something that looks like
 * it. Same charge?" Shown above the transaction list whenever a hand-entered
 * pending entry has a plausible real counterpart.
 */
export function PendingMatchBanner({
  pairs,
  onReplace,
  onKeepBoth,
}: {
  pairs: PendingMatchRow[];
  onReplace: (manualId: string, postedId: string) => Promise<{ ok: boolean; message?: string }>;
  onKeepBoth: (manualId: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  if (pairs.length === 0) return null;

  function run(id: string, fn: () => Promise<{ ok: boolean; message?: string }>) {
    setBusyId(id);
    setError(null);
    fn()
      .then((r) => {
        if (!r.ok) setError(r.message ?? "Something went wrong.");
        else startTransition(() => router.refresh());
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Something went wrong."))
      .finally(() => setBusyId(null));
  }

  return (
    <div className="rounded-xl border border-warn/40 bg-warn/10 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-4 py-2.5 text-left"
      >
        <span className="text-xs font-bold uppercase tracking-wider text-warn">
          {pairs.length} pending {pairs.length === 1 ? "entry" : "entries"} may have posted
        </span>
        <span className="text-xs text-warn">{open ? "Hide" : "Review"}</span>
      </button>

      {open && (
        <div className="border-t border-warn/30 divide-y divide-warn/20">
          {pairs.map((p) => {
            const busy = busyId === p.manual.id;
            const amountDiff = Math.abs(p.posted.amount) - Math.abs(p.manual.amount);
            return (
              <div key={p.manual.id} className="px-4 py-3 space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">You entered</p>
                    <p className="text-sm font-medium text-foreground truncate">{p.manual.payee || "(no payee)"}</p>
                    <p className="text-xs text-muted tabular-nums">
                      {fmtDate(p.manual.date)} · {fmtMoney(p.manual.amount)}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">Bank posted</p>
                    <p className="text-sm font-medium text-foreground truncate">{p.posted.payee || "(no payee)"}</p>
                    <p className="text-xs text-muted tabular-nums">
                      {fmtDate(p.posted.date)} · {fmtMoney(p.posted.amount)}
                      {Math.abs(amountDiff) > 0.01 && (
                        <span className="ml-1 text-warn">
                          ({amountDiff > 0 ? "+" : "−"}${Math.abs(amountDiff).toFixed(2)})
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(p.manual.id, () => onReplace(p.manual.id, p.posted.id))}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors disabled:opacity-50"
                  >
                    {busy ? "Working…" : "Same charge — replace mine"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(p.manual.id, () => onKeepBoth(p.manual.id))}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-muted hover:bg-surface transition-colors disabled:opacity-50"
                  >
                    Different — keep both
                  </button>
                  {p.quality === "exact" && (
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-pos">Exact match</span>
                  )}
                </div>
              </div>
            );
          })}
          {error && <p className="px-4 py-2 text-xs text-neg">{error}</p>}
        </div>
      )}
    </div>
  );
}
