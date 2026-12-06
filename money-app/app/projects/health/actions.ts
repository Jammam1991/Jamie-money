"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { normalizeDueDate, normalizeDueTime, normalizeUrl } from "@/lib/projects";
import { isBillStatus, isVisitKind, isVisitStatus, type BillStatus, type VisitKind, type VisitStatus } from "@/lib/health";

// Health (Projects › Health): doctors, visits, bills and medicines. Records are saved by the
// Contracts actions (area = 'health'). SQL: supabase/health.sql.

type Saved = { ok: true; id: string } | { ok: false; message: string };
type Result = { ok: true } | { ok: false; message: string };
type Supa = Awaited<ReturnType<typeof createClient>>;

async function ctx() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");
  return { supabase, userId: user.id };
}

const NOT_SET_UP = "The Health tables aren't in the database yet (supabase/health.sql).";
const failMsg = (error: { message: string }) =>
  /health_/.test(error.message) && /exist|schema cache/i.test(error.message) ? NOT_SET_UP : error.message;
const refresh = () => {
  revalidatePath("/projects/health");
  revalidatePath("/projects/health/records");
};

const clean = (s: unknown, max = 5000) => (typeof s === "string" ? s.trim().slice(0, max) : "");
const orNull = (s: unknown, max?: number) => clean(s, max) || null;
const money = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};

/** The id if that row is this user's, otherwise null — a link can't point at someone else's row. */
async function own(supabase: Supa, userId: string, table: string, id: unknown, extra?: { col: string; val: string }): Promise<string | null> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  let q = supabase.from(table).select("id").eq("id", id).eq("user_id", userId);
  if (extra) q = q.eq(extra.col, extra.val);
  const { data } = await q.maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}
const ownProvider = (s: Supa, u: string, id: unknown) => own(s, u, "health_providers", id);
const ownRecord = (s: Supa, u: string, id: unknown) => own(s, u, "contracts", id, { col: "area", val: "health" });

/** Inserts (no id) or updates (id) one row of a Health table. */
async function save(table: string, id: string | null, row: Record<string, unknown>): Promise<Saved> {
  const { supabase, userId } = await ctx();
  if (id) {
    const { data, error } = await supabase.from(table).update({ ...row, updated_at: new Date().toISOString() })
      .eq("id", id).eq("user_id", userId).select("id").maybeSingle();
    if (error) return { ok: false, message: failMsg(error) };
    if (!data) return { ok: false, message: "That entry is gone — it may have been deleted in another tab." };
    refresh();
    return { ok: true, id };
  }
  const { data, error } = await supabase.from(table).insert({ ...row, user_id: userId }).select("id").single();
  if (error) return { ok: false, message: failMsg(error) };
  refresh();
  return { ok: true, id: (data as { id: string }).id };
}

async function remove(table: string, id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const { error } = await supabase.from(table).delete().eq("id", id).eq("user_id", userId);
  if (error) return { ok: false, message: failMsg(error) };
  refresh();
  return { ok: true };
}

// ── Doctors ──────────────────────────────────────────────────────────────

export type ProviderInput = {
  person?: string; name: string; specialty?: string; practice?: string; phone?: string; email?: string;
  address?: string; portal_url?: string; notes?: string; active?: boolean;
};

export async function saveProvider(id: string | null, input: ProviderInput): Promise<Saved> {
  const name = clean(input.name, 200);
  if (!name) return { ok: false, message: "Give the doctor a name, like \"Dr. Lee\" or \"Cedars-Sinai Neurology\"." };
  const portal = clean(input.portal_url, 500);
  const portal_url = portal ? normalizeUrl(portal) : null;
  if (portal && !portal_url) return { ok: false, message: "That website address doesn't look right. Try something like mycslink.cedars-sinai.org." };
  return save("health_providers", id, {
    person: clean(input.person, 100),
    name,
    specialty: orNull(input.specialty, 200),
    practice: orNull(input.practice, 200),
    phone: orNull(input.phone, 50),
    email: orNull(input.email, 200),
    address: orNull(input.address, 500),
    portal_url,
    notes: orNull(input.notes),
    active: input.active !== false,
  });
}
export async function deleteProvider(id: string): Promise<Result> {
  return remove("health_providers", id);
}

// ── Visits ───────────────────────────────────────────────────────────────

export type VisitInput = {
  person?: string; visit_date: string; visit_time?: string; status?: VisitStatus; kind?: VisitKind;
  provider_id?: string | null; place?: string; reason?: string; notes?: string; next_steps?: string;
  follow_up_date?: string | null; record_id?: string | null;
};

export async function saveVisit(id: string | null, input: VisitInput): Promise<Saved> {
  const { supabase, userId } = await ctx();
  const visit_date = normalizeDueDate(input.visit_date);
  if (!visit_date) return { ok: false, message: "Pick the date of the visit." };
  const [provider_id, record_id] = await Promise.all([
    ownProvider(supabase, userId, input.provider_id),
    ownRecord(supabase, userId, input.record_id),
  ]);
  return save("health_visits", id, {
    person: clean(input.person, 100),
    visit_date,
    visit_time: input.visit_time ? normalizeDueTime(input.visit_time) : null,
    status: isVisitStatus(input.status) ? input.status : "done",
    kind: isVisitKind(input.kind) ? input.kind : "other",
    provider_id,
    place: orNull(input.place, 200),
    reason: orNull(input.reason, 500),
    notes: orNull(input.notes),
    next_steps: orNull(input.next_steps),
    follow_up_date: normalizeDueDate(input.follow_up_date),
    record_id,
  });
}
export async function deleteVisit(id: string): Promise<Result> {
  return remove("health_visits", id);
}

// ── Bills ────────────────────────────────────────────────────────────────

export type BillInput = {
  person?: string; biller: string; visit_id?: string | null; provider_id?: string | null;
  service_date?: string | null; bill_date?: string | null; due_date?: string | null;
  billed?: string | number | null; insurance_paid?: string | number | null; you_owe?: string | number | null;
  paid?: string | number | null; status?: BillStatus; paid_date?: string | null; bill_number?: string;
  transaction_id?: string | null; record_id?: string | null; notes?: string;
};

export async function saveBill(id: string | null, input: BillInput): Promise<Saved> {
  const { supabase, userId } = await ctx();
  const biller = clean(input.biller, 200);
  if (!biller) return { ok: false, message: "Who sent the bill? (e.g. Cedars-Sinai, a lab, the doctor's office)" };
  const [visit_id, provider_id, record_id, transaction_id] = await Promise.all([
    own(supabase, userId, "health_visits", input.visit_id),
    ownProvider(supabase, userId, input.provider_id),
    ownRecord(supabase, userId, input.record_id),
    own(supabase, userId, "transactions", input.transaction_id),
  ]);
  const status: BillStatus = isBillStatus(input.status) ? input.status : "open";
  return save("health_bills", id, {
    person: clean(input.person, 100),
    biller,
    visit_id,
    provider_id,
    service_date: normalizeDueDate(input.service_date),
    bill_date: normalizeDueDate(input.bill_date),
    due_date: normalizeDueDate(input.due_date),
    billed: money(input.billed),
    insurance_paid: money(input.insurance_paid),
    you_owe: money(input.you_owe),
    paid: money(input.paid) ?? 0,
    status,
    paid_date: normalizeDueDate(input.paid_date),
    bill_number: orNull(input.bill_number, 100),
    transaction_id,
    record_id,
    notes: orNull(input.notes),
  });
}

/** One tap: the whole amount you owe is paid today (or on the bank payment's date, if one is linked). */
export async function markBillPaid(id: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const { data: b, error } = await supabase.from("health_bills").select("billed,insurance_paid,you_owe,paid,paid_date")
    .eq("id", id).eq("user_id", userId).maybeSingle();
  if (error) return { ok: false, message: failMsg(error) };
  if (!b) return { ok: false, message: "That bill is gone — it may have been deleted in another tab." };
  const youOwe = b.you_owe === null ? null : Number(b.you_owe);
  const billed = b.billed === null ? null : Number(b.billed);
  const owed = youOwe ?? (billed === null ? 0 : Math.max(0, billed - Number(b.insurance_paid ?? 0)));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
  const { error: e2 } = await supabase.from("health_bills").update({
    status: "paid", paid: Math.max(Number(b.paid ?? 0), owed), paid_date: b.paid_date ?? today, updated_at: new Date().toISOString(),
  }).eq("id", id).eq("user_id", userId);
  if (e2) return { ok: false, message: failMsg(e2) };
  refresh();
  return { ok: true };
}
export async function deleteBill(id: string): Promise<Result> {
  return remove("health_bills", id);
}

// ── Medicines ────────────────────────────────────────────────────────────

export type MedicationInput = {
  person?: string; name: string; dose?: string; how_often?: string; reason?: string; provider_id?: string | null;
  pharmacy?: string; started?: string | null; stopped?: string | null; refill_date?: string | null; notes?: string;
};

export async function saveMedication(id: string | null, input: MedicationInput): Promise<Saved> {
  const { supabase, userId } = await ctx();
  const name = clean(input.name, 200);
  if (!name) return { ok: false, message: "What's the medicine called?" };
  return save("health_medications", id, {
    person: clean(input.person, 100),
    name,
    dose: orNull(input.dose, 100),
    how_often: orNull(input.how_often, 200),
    reason: orNull(input.reason, 300),
    provider_id: await ownProvider(supabase, userId, input.provider_id),
    pharmacy: orNull(input.pharmacy, 200),
    started: normalizeDueDate(input.started),
    stopped: normalizeDueDate(input.stopped),
    refill_date: normalizeDueDate(input.refill_date),
    notes: orNull(input.notes),
  });
}

/** One tap: stopped taking it today. */
export async function stopMedication(id: string, on: string): Promise<Result> {
  const { supabase, userId } = await ctx();
  const stopped = normalizeDueDate(on);
  if (!stopped) return { ok: false, message: "Pick the day you stopped." };
  const { error } = await supabase.from("health_medications").update({ stopped, updated_at: new Date().toISOString() })
    .eq("id", id).eq("user_id", userId);
  if (error) return { ok: false, message: failMsg(error) };
  refresh();
  return { ok: true };
}
export async function deleteMedication(id: string): Promise<Result> {
  return remove("health_medications", id);
}
