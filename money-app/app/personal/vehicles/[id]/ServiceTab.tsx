"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { fmtMoney as fmt, type VehicleDocument, type VehicleService } from "@/lib/vehicles";
import { addService, deleteService } from "../detail-actions";
import { DocButtons, DocLink, uploadVehicleFile } from "./DocumentsTab";
import { BTN, DeleteButton, ErrorText, INPUT, LABEL, Section, useAct } from "./shared";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Paid by warranty / recall reads as "Free"; unknown cost shows nothing. */
function costText(cost: number | null) {
  if (cost == null) return null;
  return cost === 0 ? "Free" : fmt(cost);
}

function AddServiceForm({ vehicleId, onDone, canCancel }: { vehicleId: string; onDone: () => void; canCancel: boolean }) {
  const router = useRouter();
  const { error, setError } = useAct();
  const [saving, setSaving] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  async function onAdd(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    setSaving("Saving…");
    try {
      const res = await addService(vehicleId, fd);
      if (res.error || !res.id) throw new Error(res.error ?? "Couldn't save.");
      const files = (fd.getAll("file") as File[]).filter((f) => f.size > 0);
      for (const [i, file] of files.entries()) {
        setSaving(`Uploading receipt ${i + 1} of ${files.length}…`);
        await uploadVehicleFile({ vehicleId, file, category: "service", title: `${fd.get("title")} receipt`, expiresOn: null, serviceId: res.id });
      }
      formRef.current?.reset();
      onDone();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save — try again.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <form ref={formRef} onSubmit={onAdd} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="sm:col-span-2">
        <label className={LABEL}>What was done</label>
        <input name="title" required placeholder="e.g. Tire rotation, brake fluid, annual service" className={INPUT} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Date</label>
          <input name="service_date" type="date" className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Mileage</label>
          <input name="mileage" inputMode="numeric" placeholder="24,000" className={INPUT} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Shop</label>
          <input name="shop" placeholder="Dealer / shop" className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>Cost</label>
          <input name="cost" inputMode="decimal" placeholder="$ (0 = free)" className={INPUT} />
        </div>
      </div>
      <div className="sm:col-span-2">
        <label className={LABEL}>In plain words</label>
        <input name="notes" placeholder="What it was and why" className={INPUT} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL}>Next due (optional)</label>
          <input name="next_due_date" type="date" className={INPUT} />
        </div>
        <div>
          <label className={LABEL}>…or at miles</label>
          <input name="next_due_miles" inputMode="numeric" placeholder="34,000" className={INPUT} />
        </div>
      </div>
      <div>
        <label className={LABEL}>Receipt / record (optional)</label>
        <input name="file" type="file" multiple accept=".pdf,image/*,.heic" className="block w-full text-sm text-muted file:mr-3 file:px-3 file:py-2 file:rounded-lg file:border-0 file:bg-surface file:text-foreground" />
      </div>
      <p className="sm:col-span-2 text-[11px] text-faint">A &quot;next due&quot; date becomes a reminder that alerts you 30 days ahead.</p>
      <div className="sm:col-span-2 flex items-center justify-end gap-3">
        <ErrorText error={error} />
        {canCancel && <button type="button" onClick={onDone} className="px-4 py-2 text-sm text-muted">Cancel</button>}
        <button type="submit" disabled={!!saving} className={BTN}>{saving ?? "Save record"}</button>
      </div>
    </form>
  );
}

export function ServiceTab({ vehicleId, service, documents }: { vehicleId: string; service: VehicleService[]; documents: VehicleDocument[] }) {
  const { pending, act } = useAct();
  const [adding, setAdding] = useState(false);

  // Newest first; records with no date go last.
  const visits = [...service].sort((a, b) => (b.service_date ?? "").localeCompare(a.service_date ?? ""));
  const reports = documents.filter((d) => d.category === "service" && !d.service_id);
  const free = visits.filter((s) => s.cost === 0).length;
  const latest = visits.find((s) => s.service_date);
  const maxMiles = Math.max(0, ...visits.map((s) => s.mileage ?? 0));

  return (
    <div className="space-y-4">
      {reports.length > 0 && (
        <Section title="Service reports (PDF)">
          <ul className="divide-y divide-border -my-2">
            {reports.map((d) => (
              <li key={d.id} className="py-3 flex items-center gap-3 flex-wrap">
                <span className="text-2xl">📄</span>
                <span className="flex-1 min-w-0 text-sm font-medium text-foreground">{d.title}</span>
                <DocButtons doc={d} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {visits.length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-card rounded-xl border border-border px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Visits</p>
            <p className="text-xl font-bold text-foreground">{visits.length}</p>
          </div>
          <div className="bg-card rounded-xl border border-border px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Free (warranty / recall)</p>
            <p className="text-xl font-bold text-pos">{free}</p>
          </div>
          <div className="bg-card rounded-xl border border-border px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Last visit</p>
            <p className="text-base font-bold text-foreground">
              {latest?.service_date ? `${MONTHS[Number(latest.service_date.slice(5, 7)) - 1]} ${latest.service_date.slice(0, 4)}` : "—"}
            </p>
            {maxMiles > 0 && <p className="text-[11px] text-faint">{maxMiles.toLocaleString()} mi</p>}
          </div>
        </div>
      )}

      <Section
        title="Service history"
        right={!adding && visits.length > 0 && <button type="button" onClick={() => setAdding(true)} className="text-xs font-semibold text-blue-600">+ Add a record</button>}
      >
        {adding || visits.length === 0 ? (
          <AddServiceForm vehicleId={vehicleId} onDone={() => setAdding(false)} canCancel={visits.length > 0} />
        ) : null}

        {visits.length > 0 && (
          <ol className={`space-y-3 ${adding ? "mt-6" : ""}`}>
            {visits.map((s) => {
              const docs = documents.filter((d) => d.service_id === s.id);
              const cost = costText(s.cost);
              const [y, m, d] = (s.service_date ?? "").split("-");
              return (
                <li key={s.id} className="flex gap-4 rounded-xl border border-border p-3 sm:p-4">
                  <div className="w-14 shrink-0 text-center rounded-lg bg-surface py-1.5 self-start">
                    {s.service_date ? (
                      <>
                        <p className="text-[11px] font-semibold uppercase text-muted">{MONTHS[Number(m) - 1]}</p>
                        <p className="text-lg font-bold leading-tight text-foreground">{Number(d)}</p>
                        <p className="text-[11px] text-faint">{y}</p>
                      </>
                    ) : (
                      <p className="text-xs text-faint py-2">No date</p>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start gap-2">
                      <p className="flex-1 text-sm font-semibold text-foreground">{s.title}</p>
                      {cost && (
                        <span className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full ${cost === "Free" ? "bg-pos/10 text-pos" : "bg-surface text-foreground"}`}>
                          {cost}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted mt-0.5">
                      {[s.mileage != null ? `${s.mileage.toLocaleString()} mi` : null, s.shop].filter(Boolean).join(" · ")}
                    </p>
                    {s.notes && <p className="text-sm text-foreground/80 mt-1.5 leading-relaxed">{s.notes}</p>}
                    {docs.length > 0 && <div className="mt-1.5 flex flex-col gap-0.5">{docs.map((doc) => <DocLink key={doc.id} doc={doc} />)}</div>}
                  </div>
                  <DeleteButton disabled={pending} onClick={() => act(() => deleteService(s.id))} label="Delete record" />
                </li>
              );
            })}
          </ol>
        )}
      </Section>
    </div>
  );
}
