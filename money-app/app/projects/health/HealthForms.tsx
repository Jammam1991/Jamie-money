"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useBackdropClose } from "@/lib/use-backdrop-close";
import { actionErrorMessage } from "@/lib/action-error";
import {
  BILL_STATUSES, BILL_STATUS_LABEL, VISIT_KINDS, VISIT_KIND_LABEL, VISIT_STATUS_LABEL, billOwed, isHsaCategory,
  type BillRow, type BillStatus, type MedicationRow, type ProviderRow, type RecordRef, type SpendRow, type VisitKind,
  type VisitRow, type VisitStatus,
} from "@/lib/health";
import { saveBill, saveMedication, saveProvider, saveVisit } from "./actions";

// ── Shared look ──────────────────────────────────────────────────────────

export const inputCls =
  "w-full px-2 py-1.5 rounded-lg border border-card-border bg-card text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-accent/40 disabled:opacity-60";
export const primaryBtn = "px-3 py-1.5 rounded-lg text-xs font-medium transition bg-accent text-white hover:bg-accent-hover disabled:opacity-50";
export const ghostBtn = "px-3 py-1.5 rounded-lg text-xs font-medium transition border border-card-border text-foreground hover:bg-surface-2 disabled:opacity-50";
export const dangerBtn = "px-3 py-1.5 rounded-lg text-xs font-medium transition border border-neg/30 text-neg hover:bg-neg/10 disabled:opacity-50";

export const fmtDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export const fmtMoney = (n: number) =>
  n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** "14:30:00" → "2:30 PM". */
export const fmtTime = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/40" {...backdrop}>
      <div
        role="dialog"
        aria-label={title}
        className="w-full sm:max-w-xl max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-card-border bg-card shadow-xl p-4 sm:p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold text-foreground">{title}</h2>
          <button onClick={onClose} className="text-muted hover:text-foreground text-xl leading-none px-2" aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children, wide, hint }: { label: string; children: ReactNode; wide?: boolean; hint?: string }) {
  return (
    <label className={`block ${wide ? "sm:col-span-2" : ""}`}>
      <span className="block text-xs text-muted mb-1">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-muted mt-1">{hint}</span>}
    </label>
  );
}

/** Free-text "who is it for", offering the names already used so one person is spelled one way. */
export function PersonInput({ value, onChange, people, placeholder = "e.g. Me, or a family member" }: {
  value: string; onChange: (v: string) => void; people: string[]; placeholder?: string;
}) {
  return (
    <>
      <input className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} list="health-people-list" placeholder={placeholder} />
      <datalist id="health-people-list">{people.map((p) => <option key={p} value={p} />)}</datalist>
    </>
  );
}

/** Save / Cancel row; the error shows here, inside the pop-up, so it isn't hidden behind it. */
function Actions({ err, pending, onCancel, onSave, saveLabel = "Save" }: {
  err: string | null; pending: boolean; onCancel: () => void; onSave: () => void; saveLabel?: string;
}) {
  return (
    <>
      {err && <p role="alert" className="text-sm text-neg mt-3">{err}</p>}
      <div className="flex justify-end gap-2 mt-4">
        <button className={ghostBtn} onClick={onCancel} disabled={pending}>Cancel</button>
        <button className={`${primaryBtn} text-sm px-4`} onClick={onSave} disabled={pending}>{pending ? "Saving…" : saveLabel}</button>
      </div>
    </>
  );
}

/** Runs a save; closes the pop-up and refreshes the page when it works, shows why when it doesn't. */
function useSave(onDone: () => void) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const go = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>) => {
    setErr(null);
    start(async () => {
      try {
        const r = await fn();
        if (!r.ok) { setErr(r.message); return; }
        onDone();
        router.refresh();
      } catch (e) {
        setErr(actionErrorMessage(e));
      }
    });
  };
  return { pending, err, go };
}

const providerLabel = (p: ProviderRow) => `${p.name}${p.specialty ? ` (${p.specialty})` : ""}${p.active ? "" : " — no longer seeing"}`;
const recordLabel = (r: RecordRef) => `${r.title}${r.start_date ? ` · ${fmtDate(r.start_date)}` : ""}${r.person ? ` · ${r.person}` : ""}`;

function ProviderSelect({ value, onChange, providers }: { value: string; onChange: (v: string) => void; providers: ProviderRow[] }) {
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— Not picked —</option>
      {providers.map((p) => <option key={p.id} value={p.id}>{providerLabel(p)}</option>)}
    </select>
  );
}

function RecordSelect({ value, onChange, records }: { value: string; onChange: (v: string) => void; records: RecordRef[] }) {
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— None —</option>
      {records.map((r) => <option key={r.id} value={r.id}>{recordLabel(r)}</option>)}
    </select>
  );
}

// ── Visit ────────────────────────────────────────────────────────────────

export function VisitForm({ row, preset, providers, records, people, today, onDone }: {
  row: VisitRow | null; preset?: Partial<VisitRow>; providers: ProviderRow[]; records: RecordRef[]; people: string[];
  today: string; onDone: () => void;
}) {
  const start = row ?? preset ?? {};
  const [f, setF] = useState({
    person: start.person ?? people[0] ?? "Me",
    visit_date: start.visit_date ?? today,
    visit_time: start.visit_time ? start.visit_time.slice(0, 5) : "",
    // A new visit dated ahead is one coming up; one dated today or before already happened.
    status: (start.status ?? ((start.visit_date ?? today) > today ? "scheduled" : "done")) as VisitStatus,
    kind: (start.kind ?? "checkup") as VisitKind,
    provider_id: start.provider_id ?? "",
    place: start.place ?? "",
    reason: start.reason ?? "",
    notes: start.notes ?? "",
    next_steps: start.next_steps ?? "",
    follow_up_date: start.follow_up_date ?? "",
    record_id: start.record_id ?? "",
  });
  // Until the status is picked by hand, a date ahead means "coming up" and a date passed means "done".
  const [statusTouched, setStatusTouched] = useState(!!row || !!preset?.status);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const { pending, err, go } = useSave(onDone);
  const setDate = (d: string) => setF((p) => ({ ...p, visit_date: d, ...(statusTouched || !d ? {} : { status: d > today ? "scheduled" : "done" }) }));

  return (
    <>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Who is it for?"><PersonInput value={f.person} onChange={(v) => set("person", v)} people={people} /></Field>
        <Field label="Type of visit">
          <select className={inputCls} value={f.kind} onChange={(e) => set("kind", e.target.value as VisitKind)}>
            {VISIT_KINDS.map((k) => <option key={k} value={k}>{VISIT_KIND_LABEL[k]}</option>)}
          </select>
        </Field>
        <Field label="Date"><input type="date" className={inputCls} value={f.visit_date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Time (optional)"><input type="time" className={inputCls} value={f.visit_time} onChange={(e) => set("visit_time", e.target.value)} /></Field>
        <div className="sm:col-span-2">
          <span className="block text-xs text-muted mb-1">Status</span>
          <div className="flex flex-wrap gap-1.5">
            {(["done", "scheduled", "canceled"] as const).map((s) => (
              <button key={s} type="button" onClick={() => { set("status", s); setStatusTouched(true); }}
                className={`px-3 py-1 rounded-full text-xs font-medium border transition ${f.status === s ? "bg-accent text-white border-accent" : "border-card-border text-foreground hover:bg-surface-2"}`}>
                {VISIT_STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        <Field label="Doctor" hint={providers.length === 0 ? "Add your doctors on the Doctors tab to pick them here." : undefined}>
          <ProviderSelect value={f.provider_id} onChange={(v) => set("provider_id", v)} providers={providers} />
        </Field>
        <Field label="Where"><input className={inputCls} value={f.place} onChange={(e) => set("place", e.target.value)} placeholder="e.g. Cedars-Sinai, 3rd floor" /></Field>
        <Field label="Why you went" wide><input className={inputCls} value={f.reason} onChange={(e) => set("reason", e.target.value)} placeholder="e.g. Yearly checkup, follow-up on blood pressure" /></Field>
        <Field label="What they said or found" wide>
          <textarea className={`${inputCls} min-h-[80px]`} value={f.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <Field label="What to do next" wide>
          <textarea className={`${inputCls} min-h-[64px]`} value={f.next_steps} onChange={(e) => set("next_steps", e.target.value)} placeholder="e.g. Blood test in 3 months, start new medicine" />
        </Field>
        <Field label="Follow up by (optional)"><input type="date" className={inputCls} value={f.follow_up_date} onChange={(e) => set("follow_up_date", e.target.value)} /></Field>
        <Field label="Record for this visit" hint={records.length === 0 ? "Upload the visit summary on the Records page, then pick it here." : undefined}>
          <RecordSelect value={f.record_id} onChange={(v) => set("record_id", v)} records={records} />
        </Field>
      </div>
      <Actions err={err} pending={pending} onCancel={onDone} saveLabel={row ? "Save" : "Add visit"}
        onSave={() => go(() => saveVisit(row?.id ?? null, {
          ...f, provider_id: f.provider_id || null, record_id: f.record_id || null, follow_up_date: f.follow_up_date || null,
        }))} />
    </>
  );
}

// ── Bill ─────────────────────────────────────────────────────────────────

/** Bank lines that could be this bill's payment: the same amount first, then the nearest dates. */
function paymentChoices(spend: SpendRow[], target: number, near: string, keepId: string): SpendRow[] {
  const out = spend
    .filter((s) => s.amount < 0 && !isHsaCategory(s.category))
    .map((s) => ({ s, same: target > 0 && Math.abs(-s.amount - target) < 0.005 ? 0 : 1, gap: Math.abs(daysBetween(s.date, near)) }))
    .sort((a, b) => a.same - b.same || a.gap - b.gap)
    .slice(0, 40)
    .map((x) => x.s);
  const kept = keepId && !out.some((s) => s.id === keepId) ? spend.find((s) => s.id === keepId) : undefined;
  return kept ? [kept, ...out] : out;
}
const spendLabel = (s: SpendRow) => `${fmtDate(s.date)} · ${s.payee ?? "(no name)"} · ${fmtMoney(Math.abs(s.amount))}${s.account ? ` · ${s.account}` : ""}`;

export function BillForm({ row, preset, providers, visits, records, spend, people, billers, today, onDone }: {
  row: BillRow | null; preset?: Partial<BillRow>; providers: ProviderRow[]; visits: VisitRow[]; records: RecordRef[];
  spend: SpendRow[] | null; people: string[]; billers: string[]; today: string; onDone: () => void;
}) {
  const start = row ?? preset ?? {};
  const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
  const [f, setF] = useState({
    person: start.person ?? people[0] ?? "Me",
    biller: start.biller ?? "",
    visit_id: start.visit_id ?? "",
    provider_id: start.provider_id ?? "",
    service_date: start.service_date ?? "",
    bill_date: start.bill_date ?? "",
    due_date: start.due_date ?? "",
    billed: str(start.billed),
    insurance_paid: str(start.insurance_paid),
    you_owe: str(start.you_owe),
    paid: start.paid ? String(start.paid) : "",
    status: (start.status ?? "open") as BillStatus,
    paid_date: start.paid_date ?? "",
    bill_number: start.bill_number ?? "",
    transaction_id: start.transaction_id ?? "",
    record_id: start.record_id ?? "",
    notes: start.notes ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const { pending, err, go } = useSave(onDone);
  const n = (s: string) => (s.trim() === "" ? null : Number(s.replace(/[$,\s]/g, "")));
  const autoOwe = billOwed({ billed: n(f.billed), insurance_paid: n(f.insurance_paid), you_owe: null });
  const providerById = new Map(providers.map((p) => [p.id, p]));

  // Picking the visit fills in what the bill is for, where it's still blank.
  const pickVisit = (id: string) => {
    const v = visits.find((x) => x.id === id);
    setF((p) => {
      if (!v) return { ...p, visit_id: id };
      const doc = v.provider_id ? providerById.get(v.provider_id) : undefined;
      return {
        ...p, visit_id: id,
        person: v.person || p.person,
        service_date: p.service_date || v.visit_date,
        provider_id: p.provider_id || v.provider_id || "",
        biller: p.biller || doc?.practice || doc?.name || v.place || "",
      };
    });
  };
  // Linking the bank payment fills in the amount paid and the date, where they're still blank.
  const pickPayment = (id: string) => {
    const s = spend?.find((x) => x.id === id);
    setF((p) => ({
      ...p, transaction_id: id,
      ...(s && !p.paid ? { paid: String(Math.abs(s.amount)) } : {}),
      ...(s && !p.paid_date ? { paid_date: s.date } : {}),
    }));
  };
  const target = n(f.paid) || n(f.you_owe) || autoOwe;
  const near = f.paid_date || f.due_date || f.bill_date || f.service_date || today;
  const choices = spend ? paymentChoices(spend, target ?? 0, near, f.transaction_id) : [];
  const visitLabel = (v: VisitRow) => {
    const doc = v.provider_id ? providerById.get(v.provider_id)?.name : null;
    return `${fmtDate(v.visit_date)} · ${VISIT_KIND_LABEL[v.kind]}${doc ? ` · ${doc}` : v.place ? ` · ${v.place}` : ""}${v.person ? ` · ${v.person}` : ""}`;
  };

  return (
    <>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Who is it for?"><PersonInput value={f.person} onChange={(v) => set("person", v)} people={people} /></Field>
        <Field label="Who sent the bill?">
          <input className={inputCls} value={f.biller} onChange={(e) => set("biller", e.target.value)} list="health-billers" placeholder="e.g. Cedars-Sinai" />
          <datalist id="health-billers">{billers.map((b) => <option key={b} value={b} />)}</datalist>
        </Field>
        <Field label="For which visit (optional)">
          <select className={inputCls} value={f.visit_id} onChange={(e) => pickVisit(e.target.value)}>
            <option value="">— Not picked —</option>
            {visits.map((v) => <option key={v.id} value={v.id}>{visitLabel(v)}</option>)}
          </select>
        </Field>
        <Field label="Doctor (optional)"><ProviderSelect value={f.provider_id} onChange={(v) => set("provider_id", v)} providers={providers} /></Field>
        <Field label="Date of care"><input type="date" className={inputCls} value={f.service_date} onChange={(e) => set("service_date", e.target.value)} /></Field>
        <Field label="Due date"><input type="date" className={inputCls} value={f.due_date} onChange={(e) => set("due_date", e.target.value)} /></Field>
        <Field label="What they charged"><input inputMode="decimal" className={inputCls} value={f.billed} onChange={(e) => set("billed", e.target.value)} placeholder="$0.00" /></Field>
        <Field label="What insurance paid or took off"><input inputMode="decimal" className={inputCls} value={f.insurance_paid} onChange={(e) => set("insurance_paid", e.target.value)} placeholder="$0.00" /></Field>
        <Field label="What you owe" hint={f.you_owe.trim() === "" && autoOwe > 0 ? `Leave blank to use ${fmtMoney(autoOwe)} (charged minus insurance).` : undefined}>
          <input inputMode="decimal" className={inputCls} value={f.you_owe} onChange={(e) => set("you_owe", e.target.value)} placeholder={autoOwe > 0 ? fmtMoney(autoOwe) : "$0.00"} />
        </Field>
        <Field label="Paid so far"><input inputMode="decimal" className={inputCls} value={f.paid} onChange={(e) => set("paid", e.target.value)} placeholder="$0.00" /></Field>
        <Field label="Status">
          <select className={inputCls} value={f.status} onChange={(e) => set("status", e.target.value as BillStatus)}>
            {BILL_STATUSES.map((s) => <option key={s} value={s}>{BILL_STATUS_LABEL[s]}</option>)}
          </select>
        </Field>
        <Field label="Paid on"><input type="date" className={inputCls} value={f.paid_date} onChange={(e) => set("paid_date", e.target.value)} /></Field>
        {spend && (
          <Field label="The payment in your bank (optional)" wide hint="Same amount first, then the closest dates. Only lines in Health & Medical categories are listed.">
            <select className={inputCls} value={f.transaction_id} onChange={(e) => pickPayment(e.target.value)}>
              <option value="">— Not linked —</option>
              {choices.map((s) => <option key={s.id} value={s.id}>{spendLabel(s)}</option>)}
            </select>
          </Field>
        )}
        <Field label="Bill date (optional)"><input type="date" className={inputCls} value={f.bill_date} onChange={(e) => set("bill_date", e.target.value)} /></Field>
        <Field label="Account or statement number (optional)"><input className={inputCls} value={f.bill_number} onChange={(e) => set("bill_number", e.target.value)} /></Field>
        <Field label="The bill itself (optional)" wide hint={records.length === 0 ? "Upload the bill on the Records page, then pick it here." : undefined}>
          <RecordSelect value={f.record_id} onChange={(v) => set("record_id", v)} records={records} />
        </Field>
        <Field label="Notes" wide>
          <textarea className={`${inputCls} min-h-[64px]`} value={f.notes} onChange={(e) => set("notes", e.target.value)} placeholder="e.g. Called billing 12/04 — they're resending to insurance" />
        </Field>
      </div>
      <Actions err={err} pending={pending} onCancel={onDone} saveLabel={row ? "Save" : "Add bill"}
        onSave={() => go(() => saveBill(row?.id ?? null, {
          ...f,
          visit_id: f.visit_id || null, provider_id: f.provider_id || null, transaction_id: f.transaction_id || null,
          record_id: f.record_id || null, service_date: f.service_date || null, bill_date: f.bill_date || null,
          due_date: f.due_date || null, paid_date: f.paid_date || null,
        }))} />
    </>
  );
}

// ── Doctor ───────────────────────────────────────────────────────────────

const SPECIALTIES = [
  "Primary care", "Neurology", "Cardiology", "Dentist", "Eye doctor", "Dermatology", "Physical therapy",
  "Orthopedics", "Gastroenterology", "Endocrinology", "Psychiatry", "Therapist", "Urgent care", "Pharmacy", "Vet",
];

export function DoctorForm({ row, people, onDone }: { row: ProviderRow | null; people: string[]; onDone: () => void }) {
  const [f, setF] = useState({
    person: row?.person ?? "",
    name: row?.name ?? "",
    specialty: row?.specialty ?? "",
    practice: row?.practice ?? "",
    phone: row?.phone ?? "",
    email: row?.email ?? "",
    address: row?.address ?? "",
    portal_url: row?.portal_url ?? "",
    notes: row?.notes ?? "",
    active: row?.active ?? true,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const { pending, err, go } = useSave(onDone);
  return (
    <>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Dr. Lee" /></Field>
        <Field label="What kind of doctor">
          <input className={inputCls} value={f.specialty} onChange={(e) => set("specialty", e.target.value)} list="health-specialties" placeholder="e.g. Neurology" />
          <datalist id="health-specialties">{SPECIALTIES.map((s) => <option key={s} value={s} />)}</datalist>
        </Field>
        <Field label="Whose doctor" hint="Leave blank if more than one of you sees them.">
          <PersonInput value={f.person} onChange={(v) => set("person", v)} people={people} placeholder="e.g. Me" />
        </Field>
        <Field label="Office, clinic or hospital"><input className={inputCls} value={f.practice} onChange={(e) => set("practice", e.target.value)} placeholder="e.g. Cedars-Sinai" /></Field>
        <Field label="Phone"><input type="tel" className={inputCls} value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
        <Field label="Email"><input type="email" className={inputCls} value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
        <Field label="Address" wide><input className={inputCls} value={f.address} onChange={(e) => set("address", e.target.value)} /></Field>
        <Field label="Patient website" wide hint="Where you see results and message them, e.g. mycslink.cedars-sinai.org">
          <input className={inputCls} value={f.portal_url} onChange={(e) => set("portal_url", e.target.value)} placeholder="mycslink.cedars-sinai.org" />
        </Field>
        <Field label="Notes" wide><textarea className={`${inputCls} min-h-[64px]`} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm text-foreground sm:col-span-2 cursor-pointer">
          <input type="checkbox" checked={f.active} onChange={(e) => set("active", e.target.checked)} />
          Still seeing this doctor
        </label>
      </div>
      <Actions err={err} pending={pending} onCancel={onDone} saveLabel={row ? "Save" : "Add doctor"}
        onSave={() => go(() => saveProvider(row?.id ?? null, f))} />
    </>
  );
}

// ── Medicine ─────────────────────────────────────────────────────────────

export function MedicineForm({ row, providers, people, onDone }: {
  row: MedicationRow | null; providers: ProviderRow[]; people: string[]; onDone: () => void;
}) {
  const [f, setF] = useState({
    person: row?.person ?? people[0] ?? "Me",
    name: row?.name ?? "",
    dose: row?.dose ?? "",
    how_often: row?.how_often ?? "",
    reason: row?.reason ?? "",
    provider_id: row?.provider_id ?? "",
    pharmacy: row?.pharmacy ?? "",
    started: row?.started ?? "",
    stopped: row?.stopped ?? "",
    refill_date: row?.refill_date ?? "",
    notes: row?.notes ?? "",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));
  const { pending, err, go } = useSave(onDone);
  return (
    <>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Medicine"><input className={inputCls} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Atorvastatin" /></Field>
        <Field label="Who takes it?"><PersonInput value={f.person} onChange={(v) => set("person", v)} people={people} /></Field>
        <Field label="Dose"><input className={inputCls} value={f.dose} onChange={(e) => set("dose", e.target.value)} placeholder="e.g. 20 mg" /></Field>
        <Field label="How often"><input className={inputCls} value={f.how_often} onChange={(e) => set("how_often", e.target.value)} placeholder="e.g. Once a day at night" /></Field>
        <Field label="What it's for" wide><input className={inputCls} value={f.reason} onChange={(e) => set("reason", e.target.value)} placeholder="e.g. Cholesterol" /></Field>
        <Field label="Prescribed by"><ProviderSelect value={f.provider_id} onChange={(v) => set("provider_id", v)} providers={providers} /></Field>
        <Field label="Pharmacy"><input className={inputCls} value={f.pharmacy} onChange={(e) => set("pharmacy", e.target.value)} placeholder="e.g. CVS on Beverly" /></Field>
        <Field label="Started"><input type="date" className={inputCls} value={f.started} onChange={(e) => set("started", e.target.value)} /></Field>
        <Field label="Next refill"><input type="date" className={inputCls} value={f.refill_date} onChange={(e) => set("refill_date", e.target.value)} /></Field>
        <Field label="Stopped" hint="Leave blank while you're still taking it."><input type="date" className={inputCls} value={f.stopped} onChange={(e) => set("stopped", e.target.value)} /></Field>
        <Field label="Notes" wide><textarea className={`${inputCls} min-h-[64px]`} value={f.notes} onChange={(e) => set("notes", e.target.value)} placeholder="e.g. Take with food" /></Field>
      </div>
      <Actions err={err} pending={pending} onCancel={onDone} saveLabel={row ? "Save" : "Add medicine"}
        onSave={() => go(() => saveMedication(row?.id ?? null, {
          ...f, provider_id: f.provider_id || null, started: f.started || null, stopped: f.stopped || null, refill_date: f.refill_date || null,
        }))} />
    </>
  );
}
