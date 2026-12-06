"use client";

import { useState, useTransition } from "react";
import { PHOTO_REF, VEHICLE_COLORS, fmtMoney, type LoanOption, type Vehicle, type VehiclePerson } from "@/lib/vehicles";
import { addVehicle, updateVehicle, deleteVehicle } from "./actions";

const PERSON_OPTIONS: { value: VehiclePerson; label: string }[] = [
  { value: "chris", label: "CM" },
  { value: "jamie", label: "JM" },
  { value: "joint", label: "Joint" },
  { value: "lennon", label: "LC" },
];

const INPUT = "w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";

export function VehicleModal({
  vehicle,
  defaultPerson,
  loanOptions: allLoanOptions = [],
  onClose,
}: {
  vehicle?: Vehicle;
  defaultPerson: VehiclePerson;
  /** Debt loans the car's loan can follow; empty hides the choice (link setup not pasted yet). */
  loanOptions?: LoanOption[];
  onClose: (deleted?: boolean) => void;
}) {
  // A paid-off loan is only offered to the car already linked to it.
  const loanOptions = allLoanOptions.filter((o) => !o.closed || o.id === vehicle?.debt_account_id);
  const [pending, startTransition] = useTransition();
  const [linkedId, setLinkedId] = useState(vehicle?.debt_account_id ?? "");
  const linked = loanOptions.find((o) => o.id === linkedId);
  const [error, setError] = useState<string | null>(null);
  const isEdit = !!vehicle;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = isEdit ? await updateVehicle(vehicle.id, fd) : await addVehicle(fd);
      if (res?.error) {
        setError(res.error);
        return;
      }
      onClose();
    });
  }

  function handleDelete() {
    if (!vehicle) return;
    if (!confirm("Delete this vehicle? This cannot be undone.")) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteVehicle(vehicle.id).catch(() => ({ error: "Couldn't delete it. Try again." }));
      if (res.error) {
        setError(res.error);
        return;
      }
      onClose(true);
    });
  }

  const v = vehicle;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.45)" }}>
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">{isEdit ? "Edit Vehicle" : "Add Vehicle"}</h2>
          <button type="button" onClick={() => onClose()} className="text-faint hover:text-muted transition-colors">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          {/* Owner */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Owner</label>
            <select name="person" defaultValue={v?.person ?? defaultPerson}
              className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
              {PERSON_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>

          {/* Name */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Name / Nickname</label>
            <input name="name" required defaultValue={v?.name ?? ""}
              placeholder='e.g. "Chris&apos;s Tesla"'
              className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Year / Make / Model / Trim */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Year</label>
              <input name="year" type="number" defaultValue={v?.year ?? ""} placeholder="2023"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Make</label>
              <input name="make" defaultValue={v?.make ?? ""} placeholder="Tesla"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Model</label>
              <input name="model" defaultValue={v?.model ?? ""} placeholder="Model 3"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Trim</label>
              <input name="trim" defaultValue={v?.trim ?? ""} placeholder="Long Range"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          {/* Purchase */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Purchase Price</label>
              <input name="purchase_price" type="number" step="0.01" defaultValue={v?.purchase_price ?? ""} placeholder="45000"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Purchase Date</label>
              <input name="purchase_date" type="date" defaultValue={v?.purchase_date ?? ""}
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          {/* What the loan paid for — keeps old-car debt rolled in at trade-in out of this car's cost */}
          <details className="rounded-lg border border-border px-3 py-2" open={!!v?.purchase_details.rolled_in_debt}>
            <summary className="text-xs font-medium text-muted cursor-pointer">What the loan paid for (optional)</summary>
            <div className="grid grid-cols-2 gap-3 mt-3">
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Loan amount at purchase</label>
                <input name="loan_amount" type="number" step="0.01" defaultValue={v?.purchase_details.loan_amount ?? ""} placeholder="40000" className={INPUT} />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Tax, fees &amp; shipping</label>
                <input name="taxes_fees" type="number" step="0.01" defaultValue={v?.purchase_details.taxes_fees ?? ""} placeholder="3500" className={INPUT} />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Old car debt rolled in</label>
                <input name="rolled_in_debt" type="number" step="0.01" defaultValue={v?.purchase_details.rolled_in_debt ?? ""} placeholder="Payoff − trade-in value" className={INPUT} />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">From which car</label>
                <input name="rolled_in_from" defaultValue={v?.purchase_details.rolled_in_from ?? ""} placeholder="2019 Honda Civic" className={INPUT} />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-medium text-muted mb-1">Where these numbers came from</label>
                <input name="purchase_note" defaultValue={v?.purchase_details.note ?? ""} placeholder="Bill of sale and loan contract" className={INPUT} />
              </div>
            </div>
          </details>

          {/* Values */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Current Value (KBB)</label>
              <input name="current_value" type="number" step="0.01" defaultValue={v?.current_value ?? ""} placeholder="38000"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Odometer (miles)</label>
              <input name="odometer" type="number" defaultValue={v?.odometer ?? ""} placeholder="24000"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          {/* Loan */}
          <div className="pt-1 border-t border-border">
            <p className="text-xs font-semibold text-muted uppercase tracking-wide mb-3">Loan</p>
            {loanOptions.length > 0 && (
              <div className="mb-3">
                <label className="block text-xs font-medium text-muted mb-1">Loan numbers come from</label>
                <select name="debt_account_id" value={linkedId} onChange={(e) => setLinkedId(e.target.value)} className={INPUT}>
                  <option value="">Typed in by hand (below)</option>
                  {loanOptions.map((o) => (
                    <option key={o.id} value={o.id}>{o.name} — {fmtMoney(o.balance)}</option>
                  ))}
                </select>
                {linked && (
                  <p className="text-[11px] text-pos mt-1">
                    Balance, monthly payment and APR follow {linked.name} on the Debt page, which updates from the bank every day.
                  </p>
                )}
              </div>
            )}
            <div className={`grid grid-cols-3 gap-3 ${linked ? "hidden" : ""}`}>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Balance</label>
                <input name="loan_balance" type="number" step="0.01" defaultValue={v?.loan_balance ?? 0} placeholder="0"
                  className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Monthly Pmt</label>
                <input name="monthly_payment" type="number" step="0.01" defaultValue={v?.monthly_payment ?? 0} placeholder="0"
                  className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">APR (%)</label>
                <input name="interest_rate" type="number" step="0.001" defaultValue={v?.interest_rate ? +(v.interest_rate * 100).toFixed(3) : 0} placeholder="0"
                  className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
            </div>
          </div>

          {/* Colour */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Card colour</label>
            <div className="flex flex-wrap gap-2">
              {VEHICLE_COLORS.map((c) => (
                <label key={c.key} className="cursor-pointer">
                  <input type="radio" name="color" value={c.key} defaultChecked={(v?.color ?? "") === c.key} className="peer sr-only" />
                  <span
                    title={c.label}
                    className="block w-8 h-8 rounded-full border border-border ring-offset-2 peer-checked:ring-2 peer-checked:ring-blue-500"
                    style={{ background: c.hex }}
                  />
                </label>
              ))}
            </div>
          </div>

          {/* VIN + photo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted mb-1">VIN</label>
              <input name="vin" defaultValue={v?.vin ?? ""} placeholder="17 characters" maxLength={17} className={`${INPUT} uppercase`} />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Photo link (optional)</label>
              {v?.photo_url?.startsWith(PHOTO_REF) ? (
                <>
                  <input type="hidden" name="photo_url" value={v.photo_url} />
                  <p className="text-xs text-muted py-2">Using a picture from the Photos tab — change it there.</p>
                </>
              ) : (
                <input name="photo_url" type="url" defaultValue={v?.photo_url ?? ""} placeholder="Blank = stock photo" className={INPUT} />
              )}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Notes</label>
            <textarea name="notes" defaultValue={v?.notes ?? ""} rows={2} placeholder="Anything else…"
              className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
          </div>

          {error && (
            <p className="text-xs text-neg bg-neg/10 border border-neg/30 rounded-md px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between pt-1">
            {isEdit ? (
              <button type="button" onClick={handleDelete} disabled={pending}
                className="text-xs text-neg hover:text-neg transition-colors">
                Delete vehicle
              </button>
            ) : <span />}
            <div className="flex gap-2">
              <button type="button" onClick={() => onClose()}
                className="px-4 py-2 text-sm text-muted hover:text-foreground transition-colors">
                Cancel
              </button>
              <button type="submit" disabled={pending}
                className="px-5 py-2 rounded-lg text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-colors">
                {pending ? "Saving…" : isEdit ? "Save" : "Add"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
