"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  SALE_STATUS_LABEL,
  dueText,
  fmtMoney as fmt,
  reminderDue,
  type LoanOption,
  type Vehicle,
  type VehiclePerson,
  type VehicleReminder,
} from "@/lib/vehicles";
import { VehicleModal } from "./VehicleModal";
import { VehicleArrange } from "./VehicleArrange";
import { CarPhoto, ColorPicker, PERSON_BADGE, PERSON_LABELS, SetupNotice } from "./VehicleBits";

function VehicleCard({
  vehicle,
  href,
  reminders,
  today,
  canColor,
}: {
  vehicle: Vehicle;
  href: string;
  reminders: VehicleReminder[];
  today: string;
  canColor: boolean;
}) {
  const equity = vehicle.current_value != null ? vehicle.current_value - vehicle.loan_balance : null;
  const due = reminders
    .map((r) => ({ r, ...reminderDue(r, today) }))
    .filter((d) => d.level === "overdue" || d.level === "soon")
    .sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
  const overdue = due.some((d) => d.level === "overdue");

  return (
    <Link
      href={href}
      className="group block bg-card rounded-2xl border border-border shadow-sm overflow-hidden transition hover:shadow-lg hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <CarPhoto vehicle={vehicle} className="h-44 sm:h-48">
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/90 ${PERSON_BADGE[vehicle.person]}`}>
            {PERSON_LABELS[vehicle.person]}
          </span>
          {vehicle.sale_status !== "not_selling" && (
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/90 text-blue-700">
              {SALE_STATUS_LABEL[vehicle.sale_status]}
            </span>
          )}
        </div>
        {canColor && (
          <div className="absolute top-2 right-2">
            <ColorPicker vehicleId={vehicle.id} color={vehicle.color} />
          </div>
        )}
        {due.length > 0 && (
          <div className={`absolute bottom-3 left-3 right-3 text-xs font-semibold px-2.5 py-1.5 rounded-lg shadow ${overdue ? "bg-red-600 text-white" : "bg-amber-400 text-amber-950"}`}>
            {overdue ? "⚠️" : "⏰"} {due[0].r.title} — {dueText(due[0].days)}
            {due.length > 1 && ` · +${due.length - 1} more`}
          </div>
        )}
      </CarPhoto>

      <div className="px-5 pt-4 pb-3">
        <h3 className="text-base font-semibold text-foreground">{vehicle.name}</h3>
        <p className="text-xs text-muted mt-0.5">
          {[vehicle.year, vehicle.make, vehicle.model, vehicle.trim].filter(Boolean).join(" ") || " "}
        </p>
        <div className="grid grid-cols-3 gap-2 mt-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Value</p>
            <p className="text-sm font-bold text-foreground">{fmt(vehicle.current_value)}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Loan</p>
            <p className="text-sm font-bold text-foreground">{vehicle.loan_balance > 0 ? fmt(vehicle.loan_balance) : "—"}</p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Equity</p>
            <p className={`text-sm font-bold ${equity != null && equity < 0 ? "text-neg" : equity != null ? "text-pos" : "text-foreground"}`}>
              {fmt(equity)}
            </p>
          </div>
        </div>
      </div>

      <div className="px-5 py-3 border-t border-border flex items-center justify-between text-sm font-semibold text-blue-600 group-hover:bg-blue-50 dark:group-hover:bg-blue-950/30 transition-colors">
        <span>Open details</span>
        <span className="flex items-center gap-1 text-xs font-medium text-muted">
          Selling · Documents · Service
          <svg className="w-4 h-4 text-blue-600 transition-transform group-hover:translate-x-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
          </svg>
        </span>
      </div>
    </Link>
  );
}

export function VehiclesClient({
  vehicles,
  reminders,
  today,
  needsSetup,
  loanOptions,
  defaultPerson,
}: {
  loanOptions: LoanOption[];
  vehicles: Vehicle[];
  reminders: VehicleReminder[];
  today: string;
  needsSetup: boolean;
  defaultPerson: VehiclePerson;
}) {
  const pathname = usePathname();
  const [modalOpen, setModalOpen] = useState(false);
  const [arranging, setArranging] = useState(false);
  // The order picked in Arrange, shown at once while the save catches up.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);
  const ordered = useMemo(() => {
    if (!localOrder) return vehicles;
    const at = new Map(localOrder.map((id, i) => [id, i]));
    return [...vehicles].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity));
  }, [vehicles, localOrder]);

  // Totals cover the cars with a current value on file — the ones net worth
  // counts. Sold, paid-off or never-priced cars keep their card, but their
  // loan_balance can be the ORIGINAL amount of a loan long gone (Porsche 911,
  // Land Rover), which would bury the fleet's equity.
  const heldVehicles = vehicles.filter((v) => v.current_value != null && v.current_value > 0);
  const leftOut = vehicles.length - heldVehicles.length;
  const totalValue = heldVehicles.reduce((s, v) => s + (v.current_value ?? 0), 0);
  const totalLoans = heldVehicles.reduce((s, v) => s + v.loan_balance, 0);
  const totalEquity = totalValue - totalLoans;
  const totalDepreciation = heldVehicles.reduce((s, v) => {
    if (v.purchase_price != null && v.current_value != null) return s + (v.purchase_price - v.current_value);
    return s;
  }, 0);

  const dueCount = reminders.filter((r) => {
    const { level } = reminderDue(r, today);
    return level === "overdue" || level === "soon";
  }).length;

  return (
    <>
      {needsSetup && <SetupNotice />}

      {/* KPI row */}
      {vehicles.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: "Fleet Value", value: totalValue, color: "text-foreground" },
            { label: "Total Loans", value: totalLoans, color: "text-warn" },
            { label: "Total Equity", value: totalEquity, color: totalEquity >= 0 ? "text-pos" : "text-neg" },
            { label: "Total Depreciation", value: totalDepreciation, color: "text-neg" },
          ].map(({ label, value, color }) => (
            <div key={label} className="bg-card rounded-xl border border-border shadow-sm px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">{label}</p>
              <p className={`text-xl font-bold mt-1 ${color}`}>{fmt(value)}</p>
            </div>
          ))}
        </div>
      )}

      {dueCount > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          ⏰ {dueCount} car reminder{dueCount === 1 ? " is" : "s are"} due soon — look for the yellow or red strip on the cards below.
        </div>
      )}

      {/* Add button row */}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted">
          {vehicles.length} vehicle{vehicles.length !== 1 ? "s" : ""} · tap a car to open it
          {leftOut > 0 && ` · totals leave out ${leftOut} with no current value (sold, paid off or not priced)`}
        </p>
        <div className="shrink-0 flex items-center gap-2">
        {vehicles.length > 1 && !needsSetup && (
          <button onClick={() => setArranging(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-foreground text-sm font-medium hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4" />
            </svg>
            Arrange
          </button>
        )}
        <button onClick={() => setModalOpen(true)}
          className="shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Vehicle
        </button>
        </div>
      </div>

      {/* Empty state */}
      {vehicles.length === 0 && (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-10 text-center">
          <p className="text-sm font-medium text-muted">No vehicles yet</p>
          <p className="text-xs text-faint mt-1">Add a car to track its value, loan, and depreciation.</p>
        </div>
      )}

      {/* Vehicle cards */}
      {vehicles.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {ordered.map((v) => (
            <VehicleCard
              key={v.id}
              vehicle={v}
              href={`${pathname}/${v.id}`}
              reminders={reminders.filter((r) => r.vehicle_id === v.id)}
              today={today}
              canColor={!needsSetup}
            />
          ))}
        </div>
      )}

      {arranging && (
        <VehicleArrange vehicles={ordered} onChange={setLocalOrder} onClose={() => setArranging(false)} />
      )}

      {modalOpen && (
        <VehicleModal defaultPerson={defaultPerson} loanOptions={loanOptions} onClose={() => setModalOpen(false)} />
      )}
    </>
  );
}
