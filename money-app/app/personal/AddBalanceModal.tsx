"use client";

import { useRef, useState, useTransition } from "react";
import { addPersonalBalance } from "./actions";
import type { Person } from "@/lib/person";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-green-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

export function AddBalanceModal({ defaultOwner }: { defaultOwner: Person }) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  function handleSubmit(formData: FormData) {
    startTransition(async () => {
      await addPersonalBalance(formData);
      formRef.current?.reset();
      setOpen(false);
    });
  }

  // If user is on Joint, default the form to "joint". Otherwise prefill with
  // the person they're viewing.
  const initialOwner: Person = defaultOwner;

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-foreground hover:bg-surface transition-colors shadow-sm"
      >
        + Add
      </button>

      {open && (
        <div
          className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div className="bg-card border border-border rounded-xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              <h2 className="text-sm font-semibold text-foreground">Add Balance</h2>
              <button
                onClick={() => setOpen(false)}
                className="text-faint hover:text-foreground text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <form ref={formRef} action={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className={LABEL}>Label *</label>
                <input
                  name="label"
                  required
                  placeholder="e.g. Chase Checking, Visa ending 4321"
                  className={INPUT}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Type *</label>
                  <select name="kind" required className={INPUT} defaultValue="asset">
                    <option value="asset">Asset</option>
                    <option value="debt">Debt</option>
                  </select>
                </div>
                {/* Personal-only copy: one owner, so no Owner picker. */}
                <input type="hidden" name="owner" value={initialOwner} />
              </div>

              <div>
                <label className={LABEL}>Amount ($)</label>
                <input
                  name="amount"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  className={INPUT}
                />
              </div>

              <div>
                <label className={LABEL}>Notes</label>
                <textarea
                  name="notes"
                  rows={2}
                  placeholder="Optional notes..."
                  className={INPUT + " resize-none"}
                />
              </div>

              <div className="flex gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex-1 py-2 text-sm text-muted border border-border rounded-lg hover:bg-surface transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="flex-1 py-2 text-sm font-semibold bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors"
                >
                  {isPending ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}