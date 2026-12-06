// Health (Projects › Health) — shared by the hub page, its actions and the Records page.
// SQL: supabase/health.sql. Medical records live on the Contracts tables with area = 'health'
// (see lib/contracts.ts); visits, bills, doctors and medicines have their own tables.
// Every row says who it's for (`person`, free text) — Chris asked to cover others too.

export const VISIT_KINDS = [
  "checkup", "sick", "specialist", "urgent_care", "er", "hospital", "procedure",
  "dental", "eye", "therapy", "lab", "imaging", "video", "other",
] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];
export const isVisitKind = (v: unknown): v is VisitKind => VISIT_KINDS.includes(v as VisitKind);
export const VISIT_KIND_LABEL: Record<VisitKind, string> = {
  checkup: "Checkup",
  sick: "Sick visit",
  specialist: "Specialist",
  urgent_care: "Urgent care",
  er: "Emergency room",
  hospital: "Hospital stay",
  procedure: "Surgery / procedure",
  dental: "Dentist",
  eye: "Eye doctor",
  therapy: "Therapy / rehab",
  lab: "Lab / blood work",
  imaging: "Scan / X-ray / MRI",
  video: "Video visit",
  other: "Other",
};

export const VISIT_STATUSES = ["scheduled", "done", "canceled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];
export const isVisitStatus = (v: unknown): v is VisitStatus => VISIT_STATUSES.includes(v as VisitStatus);
export const VISIT_STATUS_LABEL: Record<VisitStatus, string> = { scheduled: "Coming up", done: "Done", canceled: "Canceled" };

export const BILL_STATUSES = ["open", "insurance", "plan", "disputed", "paid"] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];
export const isBillStatus = (v: unknown): v is BillStatus => BILL_STATUSES.includes(v as BillStatus);
export const BILL_STATUS_LABEL: Record<BillStatus, string> = {
  open: "To pay",
  insurance: "Waiting on insurance",
  plan: "Payment plan",
  disputed: "Disputing it",
  paid: "Paid",
};

export type ProviderRow = {
  id: string; person: string; name: string; specialty: string | null; practice: string | null;
  phone: string | null; email: string | null; address: string | null; portal_url: string | null;
  notes: string | null; active: boolean; created_at: string;
};
export const PROVIDER_COLUMNS = "id,person,name,specialty,practice,phone,email,address,portal_url,notes,active,created_at";

export type VisitRow = {
  id: string; person: string; visit_date: string; visit_time: string | null; status: VisitStatus; kind: VisitKind;
  provider_id: string | null; place: string | null; reason: string | null; notes: string | null;
  next_steps: string | null; follow_up_date: string | null; record_id: string | null; created_at: string;
};
export const VISIT_COLUMNS =
  "id,person,visit_date,visit_time,status,kind,provider_id,place,reason,notes,next_steps,follow_up_date,record_id,created_at";

export type BillRow = {
  id: string; person: string; biller: string; visit_id: string | null; provider_id: string | null;
  service_date: string | null; bill_date: string | null; due_date: string | null;
  billed: number | null; insurance_paid: number | null; you_owe: number | null; paid: number;
  status: BillStatus; paid_date: string | null; bill_number: string | null;
  transaction_id: string | null; record_id: string | null; notes: string | null; created_at: string;
};
export const BILL_COLUMNS =
  "id,person,biller,visit_id,provider_id,service_date,bill_date,due_date,billed,insurance_paid,you_owe,paid,status,paid_date,bill_number,transaction_id,record_id,notes,created_at";

export type MedicationRow = {
  id: string; person: string; name: string; dose: string | null; how_often: string | null; reason: string | null;
  provider_id: string | null; pharmacy: string | null; started: string | null; stopped: string | null;
  refill_date: string | null; notes: string | null; created_at: string;
};
export const MEDICATION_COLUMNS =
  "id,person,name,dose,how_often,reason,provider_id,pharmacy,started,stopped,refill_date,notes,created_at";

/** A medical record on the Records page, as the hub lists it. */
export type RecordRef = {
  id: string; title: string; kind: string; person: string | null; other_party: string | null;
  start_date: string | null; summary_status: string; created_at: string;
};
export const RECORD_REF_COLUMNS = "id,title,kind,person,other_party,start_date,summary_status,created_at";

/** One bank/card line in a health category (the personal ledger). Money out is negative. */
export type SpendRow = { id: string; date: string; payee: string | null; category: string; account: string | null; amount: number };

// Which ledger categories count as health spending: everything under "Health & Medical",
// plus the two one-off Cedars categories found in the books (12/04/2026).
export const HEALTH_CATEGORY_PREFIX = "Health & Medical";
export const HEALTH_EXTRA_CATEGORIES = ["Transfer:Cedars Medical", "Cedar Medical"];
/** Money put into a health savings account is saved, not spent — it gets its own line. */
export const isHsaCategory = (category: string) => /\bHSA\b/i.test(category);
/** "Health & Medical:Pharmacy" → "Pharmacy". */
export const categoryLeaf = (category: string) => {
  if (category === HEALTH_CATEGORY_PREFIX) return "Other medical";
  if (category.startsWith(`${HEALTH_CATEGORY_PREFIX}:`)) return category.slice(HEALTH_CATEGORY_PREFIX.length + 1);
  return /cedar/i.test(category) ? "Cedars-Sinai" : category;
};

/** What's left for you to pay on a bill. With no "you owe" typed, it's what they charged minus what insurance paid. */
export function billOwed(b: Pick<BillRow, "billed" | "insurance_paid" | "you_owe">): number {
  if (b.you_owe !== null) return b.you_owe;
  if (b.billed === null) return 0;
  return Math.max(0, b.billed - (b.insurance_paid ?? 0));
}
export function billLeft(b: Pick<BillRow, "billed" | "insurance_paid" | "you_owe" | "paid" | "status">): number {
  if (b.status === "paid") return 0;
  return Math.max(0, Math.round((billOwed(b) - (b.paid ?? 0)) * 100) / 100);
}

/** Every name used across Health, most used first, so the "who" box offers the usual spellings. */
export function rankPeople(names: (string | null | undefined)[]): string[] {
  const count = new Map<string, number>();
  for (const raw of names) {
    const n = raw?.trim();
    if (n) count.set(n, (count.get(n) ?? 0) + 1);
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n]) => n);
}

/** Supabase hands numeric columns back as strings or numbers; make them numbers. */
export const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
