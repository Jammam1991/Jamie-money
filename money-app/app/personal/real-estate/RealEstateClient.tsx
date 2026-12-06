"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import type { Property, PropertyPerson, PropertyType } from "./actions";
import { addProperty, updateProperty, deleteProperty, syncZestimate } from "./actions";
import { thrownActionMessage } from "@/lib/action-error";

/** A paper filed on the Contracts page in a folder named after the property. */
export type PropertyDoc = { id: string; title: string; start_date: string | null; end_date: string | null };

const PERSON_LABELS: Record<PropertyPerson, string> = {
  chris: "CM",
  jamie: "JM",
  joint: "Joint",
  lennon: "LC",
};

const PERSON_BADGE: Record<PropertyPerson, string> = {
  chris: "bg-pos/10 text-pos",
  jamie: "bg-accent/10 text-accent",
  joint: "bg-purple-100 text-purple-800",
  lennon: "bg-warn/10 text-warn",
};

const PERSON_OPTIONS: { value: PropertyPerson; label: string }[] = [
  { value: "chris", label: "CM" },
  { value: "jamie", label: "JM" },
  { value: "joint", label: "Joint" },
  { value: "lennon", label: "LC" },
];

const TYPE_LABELS: Record<PropertyType, string> = {
  primary: "Primary",
  investment: "Investment",
  vacation: "Vacation",
  rental: "Rental",
};

function fmt(n: number | null | undefined) {
  if (n == null) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);
}

function fmtDate(d: string | null) {
  if (!d) return null;
  const [y, m] = d.split("-").map(Number);
  const labels = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${labels[m - 1]} ${y}`;
}

function PropertyModal({
  property,
  defaultPerson,
  onClose,
}: {
  property?: Property;
  defaultPerson: PropertyPerson;
  onClose: () => void;
}) {
  const [pending, startTransition] = useTransition();
  // A failed save keeps the form open with what was typed, and says so.
  const [error, setError] = useState<string | null>(null);
  const isEdit = !!property;
  const p = property;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // Store interest rate as decimal
    const aprRaw = parseFloat((fd.get("interest_rate") as string) || "0");
    fd.set("interest_rate", isNaN(aprRaw) ? "0" : (aprRaw / 100).toString());
    setError(null);
    startTransition(async () => {
      try {
        if (isEdit) {
          await updateProperty(property.id, fd);
        } else {
          await addProperty(fd);
        }
      } catch (err) {
        setError(thrownActionMessage(err, isEdit ? "Couldn't save the property" : "Couldn't add the property"));
        return;
      }
      onClose();
    });
  }

  function handleDelete() {
    if (!property) return;
    if (!confirm("Delete this property? This cannot be undone.")) return;
    setError(null);
    startTransition(async () => {
      try {
        await deleteProperty(property.id);
      } catch (err) {
        setError(thrownActionMessage(err, "Couldn't delete the property"));
        return;
      }
      onClose();
    });
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.45)" }}>
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h2 className="text-base font-semibold text-foreground">{isEdit ? "Edit Property" : "Add Property"}</h2>
          <button type="button" onClick={onClose} className="text-faint hover:text-muted transition-colors">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          {/* Owner + Type */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Owner</label>
              <select name="person" defaultValue={p?.person ?? defaultPerson}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                {PERSON_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Property Type</label>
              <select name="property_type" defaultValue={p?.property_type ?? "primary"}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                <option value="primary">Primary</option>
                <option value="investment">Investment</option>
                <option value="vacation">Vacation</option>
                <option value="rental">Rental</option>
              </select>
            </div>
          </div>

          {/* Nickname */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Nickname</label>
            <input name="nickname" required defaultValue={p?.nickname ?? ""}
              placeholder='e.g. "Lennon Court"'
              className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Address */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Address (for Zillow lookup)</label>
            <input name="address" defaultValue={p?.address ?? ""}
              placeholder="123 Main St, Portland, OR 97201"
              className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </div>

          {/* Purchase */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Purchase Price</label>
              <input name="purchase_price" type="number" step="1" defaultValue={p?.purchase_price ?? ""}
                placeholder="450000"
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div>
              <label className="block text-xs font-medium text-muted mb-1">Purchase Date</label>
              <input name="purchase_date" type="date" defaultValue={p?.purchase_date ?? ""}
                className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
          </div>

          {/* Current Value */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Current Value (or use Redfin Estimate button on card)</label>
            <input name="current_value" type="number" step="1" defaultValue={p?.current_value ?? ""}
              placeholder="520000"
              className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
            {p?.value_from && (
              <p className="text-[11px] text-faint mt-1">Net worth and this card use the {p.value_from} account on the Accounts page — change the value there.</p>
            )}
          </div>

          {/* Loan */}
          <div className="pt-1 border-t border-border">
            <p className="text-xs font-semibold text-muted uppercase tracking-wide mb-3">Mortgage</p>
            {p && p.loans_from.length > 0 && (
              <p className="text-[11px] text-faint -mt-2 mb-3">The card uses the loans on the Debt page ({p.loans_from.join(", ")}) — update balances there.</p>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Balance</label>
                <input name="loan_balance" type="number" step="1" defaultValue={p?.loan_balance ?? 0}
                  placeholder="0"
                  className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">Monthly Pmt</label>
                <input name="monthly_payment" type="number" step="1" defaultValue={p?.monthly_payment ?? 0}
                  placeholder="0"
                  className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">APR (%)</label>
                <input name="interest_rate" type="number" step="0.001"
                  defaultValue={p?.interest_rate ? +(p.interest_rate * 100).toFixed(3) : 0}
                  placeholder="0"
                  className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Notes</label>
            <textarea name="notes" defaultValue={p?.notes ?? ""} rows={2} placeholder="Anything else…"
              className="w-full border border-border rounded-lg px-3 py-2 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
          </div>

          {error && <p role="alert" className="text-sm text-neg">{error}</p>}
          <div className="flex items-center justify-between pt-1">
            {isEdit ? (
              <button type="button" onClick={handleDelete} disabled={pending}
                className="text-xs text-neg hover:text-neg transition-colors">
                Delete property
              </button>
            ) : <span />}
            <div className="flex gap-2">
              <button type="button" onClick={onClose}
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

function fmtDay(d: string | null) {
  if (!d) return null;
  const [y, m, day] = d.split("-").map(Number);
  const labels = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${labels[m - 1]} ${day}, ${y}`;
}

function PropertyDocs({ nickname, docs }: { nickname: string; docs: PropertyDoc[] }) {
  return (
    <div className="px-5 py-3 border-t border-border space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Documents</p>
        <Link href="/projects/contracts" className="text-[11px] text-accent hover:underline">
          {docs.length > 0 ? "All in Contracts →" : "Add in Contracts →"}
        </Link>
      </div>
      {docs.length === 0 ? (
        <p className="text-[11px] text-faint">
          Upload papers on the Contracts page into a folder named &ldquo;{nickname}&rdquo; and they show here.
        </p>
      ) : (
        <ul className="space-y-1">
          {docs.map((d) => {
            const from = fmtDay(d.start_date);
            const to = fmtDay(d.end_date);
            return (
              <li key={d.id}>
                <Link href={`/projects/contracts?c=${d.id}`}
                  className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 -mx-2 hover:bg-surface transition-colors">
                  <span className="text-xs font-medium text-foreground truncate">{d.title}</span>
                  {(from || to) && (
                    <span className="shrink-0 text-[10px] text-faint">{from ?? "?"} – {to ?? "?"}</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PropertyCard({ property, docs, onEdit }: { property: Property; docs: PropertyDoc[]; onEdit: () => void }) {
  const [syncing, startSync] = useTransition();
  const [syncError, setSyncError] = useState<string | null>(null);

  const appreciation = property.purchase_price != null && property.value != null
    ? property.value - property.purchase_price
    : null;
  const appreciationPct = property.purchase_price != null && property.purchase_price > 0 && appreciation != null
    ? appreciation / property.purchase_price
    : null;
  const equity = property.value != null
    ? property.value - property.loans
    : null;
  const hasLoan = property.loans > 0;

  const [lookupLinks, setLookupLinks] = useState<Record<string, string> | null>(null);

  async function handleZillowSync() {
    if (!property.address) {
      setSyncError("Add an address first.");
      return;
    }
    setSyncError(null);
    setLookupLinks(null);
    startSync(async () => {
      try {
        const params = new URLSearchParams({ address: property.address! });
        if (property.purchase_price) params.set("purchase_price", String(property.purchase_price));
        if (property.purchase_date) params.set("purchase_date", property.purchase_date);
        const res = await fetch(`/api/zillow?${params}`);
        const json = await res.json();
        if (json.zestimate) {
          try {
            await syncZestimate(property.id, json.zestimate);
          } catch {
            setSyncError("Found an estimate, but couldn't save it. Try again.");
            return;
          }
          if (json.note) setSyncError(`Note: ${json.note}`);
          return;
        }
        setSyncError(json.error ?? "No estimate found.");
        if (json.links) setLookupLinks(json.links);
      } catch {
        setSyncError("Could not reach the estimate service. Look up the value manually.");
      }
    });
  }

  const lastSynced = property.zillow_last_synced
    ? new Date(property.zillow_last_synced).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : null;

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-border flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-foreground">{property.nickname}</h3>
            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${PERSON_BADGE[property.person]}`}>
              {PERSON_LABELS[property.person]}
            </span>
            <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-surface text-muted">
              {TYPE_LABELS[property.property_type]}
            </span>
          </div>
          {property.address && (
            <p className="text-xs text-muted mt-0.5">{property.address}</p>
          )}
          {property.purchase_date && (
            <p className="text-xs text-faint mt-0.5">Purchased {fmtDate(property.purchase_date)}</p>
          )}
        </div>
        <button onClick={onEdit}
          className="shrink-0 text-faint hover:text-muted transition-colors p-1 rounded-lg hover:bg-surface">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
          </svg>
        </button>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 divide-x divide-y divide-border">
        <div className="px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Current Value</p>
          <p className="text-base font-bold text-foreground mt-0.5">{fmt(property.value)}</p>
          {property.value_from && (
            <p className="text-[10px] text-faint">From Accounts · {property.value_from}</p>
          )}
          {property.zillow_zestimate != null && (
            <p className="text-[10px] text-faint">Auto-est. {fmt(property.zillow_zestimate)}</p>
          )}
        </div>
        <div className="px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Purchase Price</p>
          <p className="text-base font-bold text-foreground mt-0.5">{fmt(property.purchase_price)}</p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Appreciation</p>
          <p className={`text-base font-bold mt-0.5 ${appreciation != null && appreciation > 0 ? "text-pos" : appreciation != null && appreciation < 0 ? "text-neg" : "text-foreground"}`}>
            {fmt(appreciation)}
          </p>
          {appreciationPct != null && (
            <p className="text-[10px] text-faint">
              {appreciationPct >= 0 ? "+" : ""}{(appreciationPct * 100).toFixed(1)}%
            </p>
          )}
        </div>
        <div className="px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">Equity</p>
          <p className={`text-base font-bold mt-0.5 ${equity != null && equity < 0 ? "text-neg" : "text-pos"}`}>
            {fmt(equity)}
          </p>
          {equity != null && equity < 0 && (
            <p className="text-[10px] text-neg">Underwater</p>
          )}
        </div>
      </div>

      {/* Mortgage bar */}
      {hasLoan && (
        <div className="px-5 py-3 bg-surface border-t border-border space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted font-medium">Mortgage Balance</span>
            <span className="font-semibold text-foreground">{fmt(property.loans)}</span>
          </div>
          {property.monthly_payment > 0 && (
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Monthly payment</span>
              <span>{fmt(property.monthly_payment)}/mo</span>
            </div>
          )}
          {property.interest_rate > 0 && (
            <div className="flex items-center justify-between text-xs text-muted">
              <span>APR</span>
              <span>{(property.interest_rate * 100).toFixed(2)}%</span>
            </div>
          )}
          {/* LTV bar */}
          {property.loans_from.length > 0 && (
            <p className="text-[10px] text-faint">From the Debt page · {property.loans_from.join(", ")}</p>
          )}
          {property.value != null && property.value > 0 && (
            <div className="mt-2">
              <div className="h-1.5 bg-surface rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-400 rounded-full"
                  style={{ width: `${Math.min(100, (property.loans / property.value) * 100).toFixed(1)}%` }}
                />
              </div>
              <p className="text-[10px] text-faint mt-0.5">
                {((property.loans / property.value) * 100).toFixed(0)}% LTV (loan-to-value)
              </p>
            </div>
          )}
        </div>
      )}

      {/* Estimate sync */}
      <div className="px-5 py-3 border-t border-border flex items-center justify-between gap-3">
        <div className="min-w-0">
          {lastSynced ? (
            <p className="text-[10px] text-faint">Estimate synced {lastSynced}</p>
          ) : (
            <p className="text-[10px] text-faint">Not synced yet — add address and click button</p>
          )}
          {syncError && (
            <div className="mt-0.5">
              <p className="text-[10px] text-neg">{syncError}</p>
              {lookupLinks && (
                <div className="flex gap-2 mt-0.5 flex-wrap">
                  {lookupLinks.redfin && (
                    <a href={lookupLinks.redfin} target="_blank" rel="noopener noreferrer"
                      className="text-[10px] text-accent hover:underline">Redfin →</a>
                  )}
                  {lookupLinks.zillow && (
                    <a href={lookupLinks.zillow} target="_blank" rel="noopener noreferrer"
                      className="text-[10px] text-accent hover:underline">Zillow →</a>
                  )}
                  {lookupLinks.realtor && (
                    <a href={lookupLinks.realtor} target="_blank" rel="noopener noreferrer"
                      className="text-[10px] text-accent hover:underline">Realtor.com →</a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        <button
          onClick={handleZillowSync}
          disabled={syncing || !property.address}
          className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-accent bg-accent/10 hover:bg-accent/10 disabled:opacity-40 transition-colors"
          title={!property.address ? "Add an address to enable estimate sync" : ""}
        >
          <svg className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          {syncing ? "Syncing…" : "Get Estimate"}
        </button>
      </div>

      {property.notes && (
        <div className="px-5 py-2.5 border-t border-border">
          <p className="text-xs text-muted">{property.notes}</p>
        </div>
      )}

      <PropertyDocs nickname={property.nickname} docs={docs} />
    </div>
  );
}

export function RealEstateClient({
  properties,
  docsByProperty,
  defaultPerson,
}: {
  properties: Property[];
  docsByProperty: Record<string, PropertyDoc[]>;
  defaultPerson: PropertyPerson;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProperty, setEditingProperty] = useState<Property | undefined>(undefined);

  const totalValue = properties.reduce((s, p) => s + (p.value ?? 0), 0);
  const totalLoans = properties.reduce((s, p) => s + p.loans, 0);
  const totalEquity = totalValue - totalLoans;
  const totalAppreciation = properties.reduce((s, p) => {
    if (p.purchase_price != null && p.value != null) return s + (p.value - p.purchase_price);
    return s;
  }, 0);

  function openAdd() {
    setEditingProperty(undefined);
    setModalOpen(true);
  }

  function openEdit(p: Property) {
    setEditingProperty(p);
    setModalOpen(true);
  }

  function closeModal() {
    setModalOpen(false);
    setEditingProperty(undefined);
  }

  return (
    <>
      {/* KPI row */}
      {properties.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: "Total Value", value: totalValue, color: "text-foreground" },
            { label: "Total Mortgages", value: totalLoans, color: "text-warn" },
            { label: "Total Equity", value: totalEquity, color: totalEquity >= 0 ? "text-pos" : "text-neg" },
            { label: "Appreciation", value: totalAppreciation, color: totalAppreciation >= 0 ? "text-pos" : "text-neg" },
          ].map(({ label, value, color }) => (
            <div key={label} className="bg-card rounded-xl border border-border shadow-sm px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-faint">{label}</p>
              <p className={`text-xl font-bold mt-1 ${color}`}>{fmt(value)}</p>
            </div>
          ))}
        </div>
      )}

      {/* Add button row */}
      <div className="flex items-center justify-between">
        <p className="text-xs text-muted">{properties.length} propert{properties.length !== 1 ? "ies" : "y"}</p>
        <button onClick={openAdd}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Add Property
        </button>
      </div>

      {/* Empty state */}
      {properties.length === 0 && (
        <div className="bg-card rounded-2xl border border-border shadow-sm p-10 text-center">
          <div className="flex justify-center mb-3">
            <svg className="w-10 h-10 text-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
            </svg>
          </div>
          <p className="text-sm font-medium text-muted">No properties yet</p>
          <p className="text-xs text-faint mt-1">Add a property to track its value, equity, and Zillow Zestimate.</p>
        </div>
      )}

      {/* Property cards */}
      {properties.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {properties.map((p) => (
            <PropertyCard key={p.id} property={p} docs={docsByProperty[p.id] ?? []} onEdit={() => openEdit(p)} />
          ))}
        </div>
      )}

      {/* Modal */}
      {modalOpen && (
        <PropertyModal
          property={editingProperty}
          defaultPerson={defaultPerson}
          onClose={closeModal}
        />
      )}
    </>
  );
}