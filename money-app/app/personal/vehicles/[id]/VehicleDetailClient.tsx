"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  SALE_STATUS_LABEL,
  dueText,
  fmtMoney as fmt,
  reminderDue,
  type Vehicle,
  type VehicleDocument,
  type LoanOption,
  type VehicleListing,
  type VehiclePhoto,
  type VehicleReminder,
  type VehicleService,
  type VehicleTask,
} from "@/lib/vehicles";
import { CarPhoto, ColorPicker, PERSON_BADGE, PERSON_LABELS, SetupNotice } from "../VehicleBits";
import { VehicleModal } from "../VehicleModal";
import { SellingTab } from "./SellingTab";
import { DocumentsTab } from "./DocumentsTab";
import { ServiceTab } from "./ServiceTab";
import { RemindersTab } from "./RemindersTab";
import { PhotosTab } from "./PhotosTab";
import { CostTab } from "./CostTab";
import type { CostSummary } from "@/lib/vehicle-costs";
import { Section, fmtDay } from "./shared";

export type DetailTab = "overview" | "cost" | "photos" | "selling" | "documents" | "service" | "reminders";

const TAB_LABEL: Record<DetailTab, string> = {
  overview: "Overview",
  cost: "Total cost",
  photos: "Photos",
  selling: "Selling",
  documents: "Documents",
  service: "Service history",
  reminders: "Reminders",
};

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="px-4 py-3">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">{label}</p>
      <p className={`text-lg font-bold mt-0.5 ${tone ?? "text-foreground"}`}>{value}</p>
      {sub && <p className="text-[10px] text-faint">{sub}</p>}
    </div>
  );
}

export function VehicleDetailClient({
  vehicle,
  tasks,
  listings,
  service,
  documents,
  photos,
  reminders,
  today,
  needsSetup,
  loanOptions,
  costSummary,
  initialTab,
}: {
  loanOptions: LoanOption[];
  costSummary: CostSummary;
  vehicle: Vehicle;
  tasks: VehicleTask[];
  listings: VehicleListing[];
  service: VehicleService[];
  documents: VehicleDocument[];
  photos: VehiclePhoto[];
  reminders: VehicleReminder[];
  today: string;
  needsSetup: boolean;
  initialTab: DetailTab;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const listHref = pathname.replace(/\/[^/]+$/, "");
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [editing, setEditing] = useState(false);

  // Keep ?tab= in the address bar without a refetch, so refresh/back land on the same tab.
  function pickTab(t: DetailTab) {
    setTab(t);
    const url = t === "overview" ? pathname : `${pathname}?tab=${t}`;
    window.history.replaceState(null, "", url);
  }

  const depreciation = vehicle.purchase_price != null && vehicle.current_value != null ? vehicle.purchase_price - vehicle.current_value : null;
  const equity = vehicle.current_value != null ? vehicle.current_value - vehicle.loan_balance : null;
  const due = reminders
    .map((r) => ({ r, ...reminderDue(r, today) }))
    .filter((d) => d.level === "overdue" || d.level === "soon")
    .sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
  const tasksDone = tasks.filter((t) => t.done).length;

  const badge: Partial<Record<DetailTab, string>> = {
    photos: photos.length ? String(photos.length) : undefined,
    selling: tasks.length ? `${tasksDone}/${tasks.length}` : undefined,
    documents: documents.length ? String(documents.length) : undefined,
    service: service.length ? String(service.length) : undefined,
    reminders: due.length ? `${due.length} due` : reminders.filter((r) => !r.done).length ? String(reminders.filter((r) => !r.done).length) : undefined,
  };

  return (
    <>
      <Link
        href={listHref}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-border bg-card text-sm font-medium text-foreground shadow-sm hover:bg-surface"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
        </svg>
        All vehicles
      </Link>

      {needsSetup && <SetupNotice />}

      {/* Hero */}
      <div className="rounded-2xl border border-border shadow-sm overflow-hidden bg-card">
        <CarPhoto vehicle={vehicle} className="h-64 sm:h-80" carArea="inset-x-8 top-12 bottom-24 sm:bottom-24">
          <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/75 to-transparent" />
          <div className="absolute top-3 right-3 flex items-center gap-2">
            {!needsSetup && <ColorPicker vehicleId={vehicle.id} color={vehicle.color} />}
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="rounded-full bg-white/90 px-3 py-1 text-[11px] font-semibold text-gray-700 shadow hover:bg-white"
            >
              Edit
            </button>
          </div>
          <div className="absolute bottom-4 left-5 right-5 text-white">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-2xl sm:text-3xl font-bold drop-shadow">{vehicle.name}</h1>
              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/90 ${PERSON_BADGE[vehicle.person]}`}>
                {PERSON_LABELS[vehicle.person]}
              </span>
              {vehicle.sale_status !== "not_selling" && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/90 text-blue-700">
                  {SALE_STATUS_LABEL[vehicle.sale_status]}
                </span>
              )}
            </div>
            <p className="text-sm text-white/85 mt-0.5">
              {[vehicle.year, vehicle.make, vehicle.model, vehicle.trim].filter(Boolean).join(" ")}
              {vehicle.odometer != null && ` · ${vehicle.odometer.toLocaleString()} mi`}
            </p>
          </div>
        </CarPhoto>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto -mx-1 px-1 pb-1">
        {(Object.keys(TAB_LABEL) as DetailTab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => pickTab(t)}
            className={`shrink-0 flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border transition-colors ${
              tab === t ? "bg-blue-600 border-blue-600 text-white" : "bg-card border-border text-muted hover:text-foreground"
            }`}
          >
            {TAB_LABEL[t]}
            {badge[t] && (
              <span className={`text-[10px] font-semibold px-1.5 rounded-full ${
                t === "reminders" && due.length ? "bg-amber-400 text-amber-950" : tab === t ? "bg-white/25" : "bg-surface"
              }`}>
                {badge[t]}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="space-y-4">
          {due.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 space-y-1">
              {due.map(({ r, level, days }) => (
                <p key={r.id} className={`text-sm ${level === "overdue" ? "text-red-700 font-semibold" : "text-amber-900 dark:text-amber-200"}`}>
                  {level === "overdue" ? "⚠️" : "⏰"} {r.title} — {dueText(days)} ({fmtDay(r.due_date)})
                </p>
              ))}
            </div>
          )}
          <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-border">
              <Stat label="Current value" value={fmt(vehicle.current_value)} />
              <Stat label="Purchase price" value={fmt(vehicle.purchase_price)} sub={vehicle.purchase_date ? `Bought ${fmtDay(vehicle.purchase_date)}` : undefined} />
              <Stat label="Depreciation" value={fmt(depreciation)} tone={depreciation != null && depreciation > 0 ? "text-neg" : undefined} />
              <Stat label="Equity" value={fmt(equity)} sub={equity != null && equity < 0 ? "Underwater" : undefined} tone={equity != null && equity < 0 ? "text-neg" : "text-pos"} />
            </div>
          </div>
          {vehicle.loan_balance > 0 && (
            <Section
              title="Loan"
              right={vehicle.loan_source && (
                <span className="text-[11px] text-muted">
                  From {vehicle.loan_source.name}
                  {vehicle.loan_source.updated_at && ` · updated ${fmtDay(vehicle.loan_source.updated_at.slice(0, 10))}`}
                </span>
              )}
            >
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div><p className="text-xs text-muted">Balance</p><p className="font-semibold">{fmt(vehicle.loan_balance)}</p></div>
                <div><p className="text-xs text-muted">Monthly</p><p className="font-semibold">{vehicle.monthly_payment > 0 ? `${fmt(vehicle.monthly_payment)}/mo` : "—"}</p></div>
                <div><p className="text-xs text-muted">APR</p><p className="font-semibold">{vehicle.interest_rate > 0 ? `${(vehicle.interest_rate * 100).toFixed(2)}%` : "—"}</p></div>
              </div>
            </Section>
          )}
          <Section title="Details">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-muted">VIN</dt><dd className="font-mono">{vehicle.vin ?? "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Mileage</dt><dd>{vehicle.odometer != null ? `${vehicle.odometer.toLocaleString()} mi` : "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Selling</dt><dd>{SALE_STATUS_LABEL[vehicle.sale_status]}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Documents</dt><dd>{documents.length}</dd></div>
            </dl>
            {vehicle.notes && <p className="text-sm text-muted mt-4 whitespace-pre-line">{vehicle.notes}</p>}
          </Section>
        </div>
      )}

      {tab === "cost" && !needsSetup && <CostTab vehicle={vehicle} summary={costSummary} service={service} today={today} />}
      {tab === "photos" && !needsSetup && <PhotosTab vehicleId={vehicle.id} photos={photos} photoUrl={vehicle.photo_url} />}
      {tab === "selling" && !needsSetup && <SellingTab vehicle={vehicle} tasks={tasks} listings={listings} />}
      {tab === "documents" && !needsSetup && <DocumentsTab vehicleId={vehicle.id} documents={documents} service={service} />}
      {tab === "service" && !needsSetup && <ServiceTab vehicleId={vehicle.id} service={service} documents={documents} />}
      {tab === "reminders" && !needsSetup && <RemindersTab vehicleId={vehicle.id} reminders={reminders} today={today} />}

      {editing && (
        <VehicleModal
          vehicle={vehicle}
          defaultPerson={vehicle.person}
          loanOptions={loanOptions}
          onClose={(deleted) => {
            setEditing(false);
            if (deleted) router.push(listHref);
          }}
        />
      )}
    </>
  );
}
