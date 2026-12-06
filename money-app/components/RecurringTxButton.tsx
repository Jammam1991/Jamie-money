"use client";

import { useTransition, useState } from "react";
import { addManualRecurring, removeManualRecurring } from "@/app/personal/recurring/actions";

const CADENCES = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Biweekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
];

function RecurringIcon({ className }: { className?: string }) {
  return (
    <svg className={className ?? "w-3 h-3"} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  );
}

export function RecurringTxButton({
  payeeKey,
  payeeRaw,
  category,
  amount,
  isManual,
  usage,
}: {
  payeeKey: string;
  payeeRaw: string;
  category: string | null;
  amount: number;
  isManual: boolean;
  usage: string;
}) {
  const [open, setOpen] = useState(false);
  const [cadence, setCadence] = useState("monthly");
  const [pending, startTransition] = useTransition();

  // Prefix the payee key so it's stored under the right person's bucket
  const prefix = usage === "Lennon Court" ? "lc|" : usage === "Joint" ? "joint|" : "";
  const prefixedPayeeKey = prefix + payeeKey;

  function handleAdd() {
    startTransition(async () => {
      await addManualRecurring({ payeeRaw, payeeKey: prefixedPayeeKey, cadence, amount, category });
      setOpen(false);
    });
  }

  function handleRemove() {
    startTransition(async () => {
      await removeManualRecurring(prefixedPayeeKey);
    });
  }

  if (pending) {
    return (
      <div className="flex justify-center">
        <span className="text-faint text-xs">…</span>
      </div>
    );
  }

  if (isManual) {
    return (
      <div className="flex justify-center">
        <button
          onClick={handleRemove}
          title="Remove from recurring"
          className="text-accent hover:text-neg transition-colors"
        >
          <RecurringIcon />
        </button>
      </div>
    );
  }

  return (
    <div className="flex justify-center relative">
      <button
        onClick={() => setOpen(!open)}
        title="Pin as recurring"
        className="text-faint hover:text-accent transition-colors"
      >
        <RecurringIcon />
      </button>
      {open && (
        <div className="absolute bottom-full right-0 mb-1 z-50 bg-card border border-border rounded-xl shadow-lg p-3 w-44">
          <p className="text-xs font-semibold text-foreground mb-2 truncate" title={payeeRaw}>
            {payeeRaw}
          </p>
          <select
            value={cadence}
            onChange={(e) => setCadence(e.target.value)}
            className="w-full text-xs border border-border rounded-md px-2 py-1 mb-2"
          >
            {CADENCES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <button
              onClick={handleAdd}
              className="flex-1 text-xs font-semibold bg-indigo-600 text-white rounded-md px-2 py-1 hover:bg-indigo-700"
            >
              Pin
            </button>
            <button
              onClick={() => setOpen(false)}
              className="text-xs text-faint hover:text-muted px-1"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}