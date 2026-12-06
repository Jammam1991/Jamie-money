"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { logDebtPayment } from "@/lib/debt-actions";
import { thrownActionMessage } from "@/lib/action-error";

const INPUT =
  "w-full bg-card border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-indigo-400";
const LABEL = "text-xs font-medium text-muted mb-1 block";

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function LogPaymentModal({
  accountId,
  currentBalance,
  variant = "primary",
}: {
  accountId: string;
  currentBalance: number;
  variant?: "primary" | "subtle";
}) {
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const paymentRef = useRef<HTMLInputElement>(null);
  const balanceRef = useRef<HTMLInputElement>(null);
  const interestRef = useRef<HTMLInputElement>(null);

  // When the user types a payment amount, suggest a new balance:
  // newBalance = currentBalance + interestCharged - paymentMade. The user can
  // override it. Same for the reverse direction.
  useEffect(() => {
    if (!open) return;
    const paymentEl = paymentRef.current;
    const interestEl = interestRef.current;
    const balanceEl = balanceRef.current;
    const onChange = () => {
      if (!balanceEl) return;
      const pmt = parseFloat(paymentEl?.value ?? "0") || 0;
      const interest = parseFloat(interestEl?.value ?? "0") || 0;
      const suggested = Math.max(0, currentBalance + interest - pmt);
      balanceEl.value = suggested.toFixed(2);
    };
    paymentEl?.addEventListener("input", onChange);
    interestEl?.addEventListener("input", onChange);
    return () => {
      paymentEl?.removeEventListener("input", onChange);
      interestEl?.removeEventListener("input", onChange);
    };
  }, [open, currentBalance]);

  // A failed save keeps the form open with what was typed, and says so.
  const [error, setError] = useState<string | null>(null);
  function handleSubmit(formData: FormData) {
    setError(null);
    startTransition(async () => {
      try {
        await logDebtPayment(formData);
      } catch (e) {
        setError(thrownActionMessage(e, "Couldn't save the payment"));
        return;
      }
      formRef.current?.reset();
      setOpen(false);
    });
  }

  const buttonClass =
    variant === "primary"
      ? "text-sm font-semibold px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors shadow-sm"
      : "text-xs font-semibold px-3 py-1.5 rounded-lg border border-border bg-card text-foreground hover:bg-surface transition-colors shadow-sm";

  return (
    <>
      <button onClick={() => setOpen(true)} className={buttonClass}>
        Log payment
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
              <h2 className="text-sm font-semibold text-foreground">Log payment</h2>
              <button
                onClick={() => setOpen(false)}
                className="text-faint hover:text-foreground text-lg leading-none"
              >
                ✕
              </button>
            </div>

            <form ref={formRef} action={handleSubmit} className="p-5 space-y-4">
              <input type="hidden" name="account_id" value={accountId} />

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Date *</label>
                  <input
                    name="date"
                    type="date"
                    required
                    defaultValue={todayISO()}
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>Payment ($)</label>
                  <input
                    ref={paymentRef}
                    name="payment_made"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    className={INPUT}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>Interest charged ($)</label>
                  <input
                    ref={interestRef}
                    name="interest_charged"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    className={INPUT}
                  />
                </div>
                <div>
                  <label className={LABEL}>New balance ($) *</label>
                  <input
                    ref={balanceRef}
                    name="balance"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    defaultValue={currentBalance.toFixed(2)}
                    className={INPUT}
                  />
                </div>
              </div>

              <div>
                <label className={LABEL}>Note</label>
                <input
                  name="note"
                  type="text"
                  placeholder="Optional"
                  className={INPUT}
                />
              </div>

              {error && <p role="alert" className="text-sm text-neg">{error}</p>}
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
                  className="flex-1 py-2 text-sm font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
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