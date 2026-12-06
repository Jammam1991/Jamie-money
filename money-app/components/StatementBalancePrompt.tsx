"use client";

import { useEffect, useRef, useState } from "react";

// Small modal shown when a reconciliation advances to the NEXT month. The dates
// and beginning balance chain automatically off the last finished statement, but
// the ending balance is unknown — it comes off the new paper statement. This
// asks for it up front and presets it so the user isn't hunting for the field.
export function StatementBalancePrompt({
  open,
  accountLabel,
  periodEnd,
  confirmLabel = "Set balance",
  onConfirm,
  onSkip,
}: {
  open: boolean;
  accountLabel: string;
  periodEnd: string;
  confirmLabel?: string;
  onConfirm: (value: string) => void;
  onSkip: () => void;
}) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Reset + focus each time the prompt opens.
  useEffect(() => {
    if (!open) return;
    setValue("");
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [open]);

  // Esc closes (treated as "skip").
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onSkip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onSkip]);

  if (!open) return null;

  const submit = () => {
    const trimmed = value.trim();
    if (trimmed === "") { onSkip(); return; }
    onConfirm(trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onClick={onSkip}
    >
      <div
        className="w-full max-w-sm bg-card border border-border rounded-2xl shadow-xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">New statement balance</h3>
          <p className="text-xs text-muted leading-snug">
            Enter the ending balance from the <span className="text-foreground font-medium">{accountLabel}</span>{" "}
            statement{periodEnd ? <> through <span className="text-foreground font-medium">{periodEnd}</span></> : null}. We&apos;ll
            preset it so you can start ticking items off.
          </p>
        </div>

        <div>
          <input
            ref={inputRef}
            type="number"
            step="0.01"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
            placeholder="Ending balance"
            className="block w-full px-3 py-2 text-sm border-2 border-accent/40 rounded-md bg-surface text-foreground focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent"
          />
          <p className="mt-1 text-[11px] text-faint leading-snug">
            Bank/checking: positive number. Credit cards: the amount you owe as a positive number.
          </p>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onSkip}
            className="px-3 py-1.5 text-sm rounded-md border border-border bg-card text-muted hover:bg-surface"
          >
            Skip for now
          </button>
          <button
            type="button"
            onClick={submit}
            className="px-4 py-1.5 text-sm rounded-md bg-accent hover:opacity-90 text-white font-semibold"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
