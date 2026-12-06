"use client";

import { useState } from "react";
import {
  DETAIL_CHOICES,
  FEATURE_GROUPS,
  LISTING_SITES,
  LISTING_STATUS,
  SALE_STATUS_LABEL,
  fmtMoney as fmt,
  type SaleStatus,
  type Vehicle,
  type VehicleListing,
  type VehicleTask,
} from "@/lib/vehicles";
import {
  addListing,
  addTask,
  deleteListing,
  deleteTask,
  loadSellChecklist,
  saveSale,
  setListingStatus,
  setTaskDone,
} from "../detail-actions";
import { BTN, DeleteButton, ErrorText, INPUT, LABEL, Section, fmtDay, useAct } from "./shared";

const DESCRIBE: { key: "equipment" | "maintenance" | "warranty" | "condition"; label: string; hint: string }[] = [
  { key: "equipment", label: "Extra equipment and upgrades", hint: "e.g. Performance Battery Plus, 21\" wheels, ceramic coating" },
  { key: "maintenance", label: "Maintenance history", hint: "e.g. new tires at 18k, all service at the Porsche dealer" },
  { key: "warranty", label: "Warranty details", hint: "What's covered, until when, and can it transfer to the buyer?" },
  { key: "condition", label: "Condition (wear, damage, problems)", hint: "e.g. small chip on hood, curb rash on one wheel" },
];

function Checklist({ vehicleId, tasks }: { vehicleId: string; tasks: VehicleTask[] }) {
  const { pending, error, act } = useAct();
  const [title, setTitle] = useState("");
  const done = tasks.filter((t) => t.done).length;
  const sections = [...new Set(tasks.map((t) => t.section ?? "Other"))];

  return (
    <Section
      title="Selling to-dos"
      right={tasks.length > 0 && <span className="text-xs text-muted">{done} of {tasks.length} done</span>}
    >
      {tasks.length === 0 ? (
        <div className="text-center py-4">
          <p className="text-sm text-muted mb-3">Start from the standard checklist (based on eBay Motors&apos; &quot;Sell your vehicle&quot; sheet): paperwork, photos, description, price, listing.</p>
          <button type="button" disabled={pending} onClick={() => act(() => loadSellChecklist(vehicleId))} className={BTN}>
            {pending ? "Adding…" : "Add the selling checklist"}
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="h-2 rounded-full bg-surface overflow-hidden">
            <div className="h-full bg-pos rounded-full transition-all" style={{ width: `${(done / tasks.length) * 100}%` }} />
          </div>
          {sections.map((sec) => (
            <div key={sec}>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-faint mb-1.5">{sec}</p>
              <ul className="space-y-1">
                {tasks.filter((t) => (t.section ?? "Other") === sec).map((t) => (
                  <li key={t.id} className="flex items-center gap-3 group">
                    <label className="flex items-center gap-3 flex-1 cursor-pointer py-1">
                      <input
                        type="checkbox"
                        checked={t.done}
                        disabled={pending}
                        onChange={(e) => act(() => setTaskDone(t.id, e.target.checked))}
                        className="w-5 h-5 rounded accent-green-600"
                      />
                      <span className={`text-sm ${t.done ? "line-through text-faint" : "text-foreground"}`}>{t.title}</span>
                    </label>
                    <span className="opacity-0 group-hover:opacity-100"><DeleteButton disabled={pending} onClick={() => act(() => deleteTask(t.id))} label="Delete to-do" /></span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      <form
        className="flex gap-2 mt-5"
        onSubmit={(e) => { e.preventDefault(); act(() => addTask(vehicleId, title, "Other"), () => setTitle("")); }}
      >
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add your own to-do…" className={INPUT} />
        <button type="submit" disabled={pending || !title.trim()} className={BTN}>Add</button>
      </form>
      <div className="mt-2"><ErrorText error={error} /></div>
    </Section>
  );
}

function Listings({ vehicleId, listings }: { vehicleId: string; listings: VehicleListing[] }) {
  const { pending, error, act } = useAct();
  const [adding, setAdding] = useState(false);

  return (
    <Section
      title="Where it's listed"
      right={!adding && <button type="button" onClick={() => setAdding(true)} className="text-xs font-semibold text-blue-600">+ Add a site</button>}
    >
      {listings.length === 0 && !adding && <p className="text-sm text-muted">Not listed anywhere yet.</p>}
      {listings.length > 0 && (
        <ul className="divide-y divide-border -my-2">
          {listings.map((l) => (
            <li key={l.id} className="py-3 flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-foreground">
                  {l.url ? <a href={l.url} target="_blank" rel="noreferrer" className="text-blue-600 hover:underline">{l.site} ↗</a> : l.site}
                  {l.price != null && <span className="ml-2 font-normal text-muted">{fmt(l.price)}</span>}
                </p>
                <p className="text-xs text-faint">
                  {l.listed_on ? `Listed ${fmtDay(l.listed_on)}` : "No list date"}
                  {l.notes && ` · ${l.notes}`}
                </p>
              </div>
              <select
                value={l.status}
                disabled={pending}
                onChange={(e) => act(() => setListingStatus(l.id, e.target.value))}
                className="border border-border rounded-lg px-2 py-1 text-[16px] sm:text-xs bg-card"
              >
                {LISTING_STATUS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
              <DeleteButton disabled={pending} onClick={() => act(() => deleteListing(l.id))} label="Remove listing" />
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <form
          className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            act(() => addListing(vehicleId, fd), () => setAdding(false));
          }}
        >
          <div>
            <label className={LABEL}>Site</label>
            <input name="site" list="vehicle-sites" required placeholder="eBay Motors" className={INPUT} />
            <datalist id="vehicle-sites">{LISTING_SITES.map((s) => <option key={s} value={s} />)}</datalist>
          </div>
          <div>
            <label className={LABEL}>Link</label>
            <input name="url" type="url" placeholder="https://…" className={INPUT} />
          </div>
          <div>
            <label className={LABEL}>Asking price / offer</label>
            <input name="price" inputMode="decimal" placeholder="65000" className={INPUT} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>Status</label>
              <select name="status" defaultValue="live" className={INPUT}>
                {LISTING_STATUS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
            <div>
              <label className={LABEL}>Listed on</label>
              <input name="listed_on" type="date" className={INPUT} />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className={LABEL}>Notes</label>
            <input name="notes" placeholder="e.g. 3 messages, test drive Saturday" className={INPUT} />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" onClick={() => setAdding(false)} className="px-4 py-2 text-sm text-muted">Cancel</button>
            <button type="submit" disabled={pending} className={BTN}>{pending ? "Saving…" : "Add listing"}</button>
          </div>
        </form>
      )}
      <div className="mt-2"><ErrorText error={error} /></div>
    </Section>
  );
}

export function SellingTab({ vehicle, tasks, listings }: { vehicle: Vehicle; tasks: VehicleTask[]; listings: VehicleListing[] }) {
  const { pending, error, act } = useAct();
  const [saved, setSaved] = useState(false);
  const d = vehicle.sale_details;

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setSaved(false);
          act(() => saveSale(vehicle.id, fd), () => setSaved(true));
        }}
        onChange={() => setSaved(false)}
        className="space-y-4"
      >
        <Section title="Status & price">
          <div className="space-y-4">
            <div>
              <label className={LABEL}>Status</label>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(SALE_STATUS_LABEL) as SaleStatus[]).map((s) => (
                  <label key={s} className="cursor-pointer">
                    <input type="radio" name="sale_status" value={s} defaultChecked={vehicle.sale_status === s} className="peer sr-only" />
                    <span className="block px-3 py-1.5 rounded-full border border-border text-sm text-muted peer-checked:bg-blue-600 peer-checked:border-blue-600 peer-checked:text-white">
                      {SALE_STATUS_LABEL[s]}
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {([
                ["sale_price_low", "Low (lowest I'd take)", vehicle.sale_price_low],
                ["sale_price_mid", "Middle (likely)", vehicle.sale_price_mid],
                ["sale_price_high", "High (asking)", vehicle.sale_price_high],
              ] as const).map(([name, label, value]) => (
                <div key={name}>
                  <label className={LABEL}>{label}</label>
                  <input name={name} inputMode="decimal" defaultValue={value ?? ""} placeholder="$" className={INPUT} />
                </div>
              ))}
            </div>
            {vehicle.loan_balance > 0 && vehicle.sale_price_mid != null && (
              <p className="text-xs text-muted">
                At the middle price you&apos;d walk away with about <strong className={vehicle.sale_price_mid - vehicle.loan_balance < 0 ? "text-neg" : "text-pos"}>{fmt(vehicle.sale_price_mid - vehicle.loan_balance)}</strong> after paying off the {fmt(vehicle.loan_balance)} loan.
              </p>
            )}
            <div>
              <label className={LABEL}>Notes</label>
              <textarea name="sale_notes" rows={3} defaultValue={vehicle.sale_notes ?? ""} placeholder="Offers, who's interested, what to remember…" className={`${INPUT} resize-y`} />
            </div>
          </div>
        </Section>

        <Section title="Listing facts">
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {DETAIL_CHOICES.map((c) => (
                <div key={c.key}>
                  <label className={LABEL}>{c.label}</label>
                  <select name={c.key} defaultValue={(d[c.key] as string | undefined) ?? ""} className={INPUT}>
                    <option value="">—</option>
                    {c.options.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                </div>
              ))}
            </div>
            {FEATURE_GROUPS.map((g) => (
              <div key={g.label}>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-faint mb-1.5">{g.label}</p>
                <div className="flex flex-wrap gap-2">
                  {g.items.map((f) => (
                    <label key={f} className="cursor-pointer">
                      <input type="checkbox" name="features" value={f} defaultChecked={d.features?.includes(f)} className="peer sr-only" />
                      <span className="block px-3 py-1 rounded-full border border-border text-xs text-muted peer-checked:bg-green-600 peer-checked:border-green-600 peer-checked:text-white">
                        {f}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {DESCRIBE.map((x) => (
                <div key={x.key}>
                  <label className={LABEL}>{x.label}</label>
                  <textarea name={x.key} rows={3} defaultValue={d[x.key] ?? ""} placeholder={x.hint} className={`${INPUT} resize-y`} />
                </div>
              ))}
            </div>
          </div>
        </Section>

        <div className="flex items-center justify-end gap-3 sticky bottom-3">
          {saved && <span className="text-sm text-pos">Saved ✓</span>}
          <ErrorText error={error} />
          <button type="submit" disabled={pending} className={`${BTN} shadow-lg`}>{pending ? "Saving…" : "Save selling info"}</button>
        </div>
      </form>

      <Listings vehicleId={vehicle.id} listings={listings} />
      <Checklist vehicleId={vehicle.id} tasks={tasks} />
    </div>
  );
}
