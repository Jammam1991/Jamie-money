"use server";

import { revalidatePath } from "next/cache";
import { randomUUID } from "node:crypto";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  DETAIL_CHOICES,
  DOC_CATEGORIES,
  FEATURE_GROUPS,
  PHOTO_REF,
  REMINDER_KINDS,
  SELL_CHECKLIST,
  SALE_STATUS_LABEL,
  costKindFor,
  isCostKind,
  type CostCandidate,
  type SaleDetails,
} from "@/lib/vehicles";

const BUCKET = "vehicle-docs";
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

type Result = { error: string | null };

const str = (fd: FormData, k: string) => ((fd.get(k) as string | null) ?? "").trim();
const strOrNull = (fd: FormData, k: string) => str(fd, k) || null;
const numOrNull = (fd: FormData, k: string) => {
  const x = parseFloat(str(fd, k).replace(/[$,]/g, ""));
  return isNaN(x) ? null : x;
};
const intOrNull = (fd: FormData, k: string) => {
  const x = parseInt(str(fd, k).replace(/,/g, ""), 10);
  return isNaN(x) ? null : x;
};

async function revalidateVehicles() {
  revalidatePath("/personal/vehicles", "layout");
  revalidatePath("/global/vehicles", "layout");
}

/** Signed-in client + user, and proof the car is theirs. */
async function ownCar(vehicleId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");
  const { data } = await supabase.from("vehicles").select("id").eq("id", vehicleId).eq("user_id", user.id).maybeSingle();
  if (!data) throw new Error("That car isn't on your account.");
  return { supabase, user };
}

async function signedIn() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not signed in.");
  return { supabase, user };
}

async function run(fn: () => Promise<{ error?: { message: string } | null } | void>): Promise<Result> {
  try {
    const res = await fn();
    if (res && res.error) return { error: res.error.message };
    await revalidateVehicles();
    return { error: null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// ── Selling ─────────────────────────────────────────────────────────────────

export async function saveSale(vehicleId: string, fd: FormData): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    const status = str(fd, "sale_status");
    const details: SaleDetails = {};
    for (const c of DETAIL_CHOICES) {
      const v = str(fd, c.key);
      if (v && c.options.includes(v)) (details as Record<string, string>)[c.key] = v;
    }
    const allFeatures = FEATURE_GROUPS.flatMap((g) => g.items);
    details.features = fd.getAll("features").map(String).filter((f) => allFeatures.includes(f));
    for (const k of ["equipment", "maintenance", "warranty", "condition"] as const) {
      const v = str(fd, k);
      if (v) details[k] = v;
    }
    return supabase
      .from("vehicles")
      .update({
        sale_status: status in SALE_STATUS_LABEL ? status : "not_selling",
        sale_price_low: numOrNull(fd, "sale_price_low"),
        sale_price_mid: numOrNull(fd, "sale_price_mid"),
        sale_price_high: numOrNull(fd, "sale_price_high"),
        sale_notes: strOrNull(fd, "sale_notes"),
        sale_details: details,
        updated_at: new Date().toISOString(),
      })
      .eq("id", vehicleId)
      .eq("user_id", user.id);
  });
}

/** Fills an empty to-do list with the standard selling checklist. */
export async function loadSellChecklist(vehicleId: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    const { count } = await supabase
      .from("vehicle_tasks")
      .select("id", { count: "exact", head: true })
      .eq("vehicle_id", vehicleId)
      .eq("user_id", user.id);
    if ((count ?? 0) > 0) return;
    let sort = 0;
    const rows = SELL_CHECKLIST.flatMap((s) =>
      s.items.map((title) => ({ user_id: user.id, vehicle_id: vehicleId, title, section: s.section, sort: sort++ })),
    );
    return supabase.from("vehicle_tasks").insert(rows);
  });
}

export async function addTask(vehicleId: string, title: string, section: string | null): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    if (!title.trim()) throw new Error("Type the to-do first.");
    const { data: last } = await supabase
      .from("vehicle_tasks")
      .select("sort")
      .eq("vehicle_id", vehicleId)
      .order("sort", { ascending: false })
      .limit(1)
      .maybeSingle();
    return supabase.from("vehicle_tasks").insert({
      user_id: user.id,
      vehicle_id: vehicleId,
      title: title.trim(),
      section: section?.trim() || "Other",
      sort: (last?.sort ?? 0) + 1,
    });
  });
}

export async function setTaskDone(id: string, done: boolean): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_tasks").update({ done }).eq("id", id).eq("user_id", user.id);
  });
}

export async function deleteTask(id: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_tasks").delete().eq("id", id).eq("user_id", user.id);
  });
}

export async function addListing(vehicleId: string, fd: FormData): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    const site = str(fd, "site");
    if (!site) throw new Error("Which site is it on?");
    return supabase.from("vehicle_listings").insert({
      user_id: user.id,
      vehicle_id: vehicleId,
      site,
      url: strOrNull(fd, "url"),
      price: numOrNull(fd, "price"),
      status: str(fd, "status") || "live",
      listed_on: strOrNull(fd, "listed_on"),
      notes: strOrNull(fd, "notes"),
    });
  });
}

export async function setListingStatus(id: string, status: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_listings").update({ status }).eq("id", id).eq("user_id", user.id);
  });
}

export async function deleteListing(id: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_listings").delete().eq("id", id).eq("user_id", user.id);
  });
}

// ── Service history ─────────────────────────────────────────────────────────

export async function addService(vehicleId: string, fd: FormData): Promise<Result & { id?: string }> {
  try {
    const { supabase, user } = await ownCar(vehicleId);
    const title = str(fd, "title");
    if (!title) throw new Error("What was done?");
    const mileage = intOrNull(fd, "mileage");
    const { data, error } = await supabase
      .from("vehicle_service")
      .insert({
        user_id: user.id,
        vehicle_id: vehicleId,
        service_date: strOrNull(fd, "service_date"),
        mileage,
        title,
        shop: strOrNull(fd, "shop"),
        cost: numOrNull(fd, "cost"),
        notes: strOrNull(fd, "notes"),
      })
      .select("id")
      .single();
    if (error) throw error;

    // "Next due" on the same form becomes a reminder.
    const nextDue = strOrNull(fd, "next_due_date");
    if (nextDue) {
      await supabase.from("vehicle_reminders").insert({
        user_id: user.id,
        vehicle_id: vehicleId,
        title: `${title} due again`,
        kind: "service",
        due_date: nextDue,
        due_miles: intOrNull(fd, "next_due_miles"),
        remind_days: 30,
      });
    }
    // A newer odometer reading moves the car's mileage up.
    if (mileage != null) {
      await supabase.from("vehicles").update({ odometer: mileage }).eq("id", vehicleId).eq("user_id", user.id).or(`odometer.is.null,odometer.lt.${mileage}`);
    }
    await revalidateVehicles();
    return { error: null, id: data.id as string };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function deleteService(id: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_service").delete().eq("id", id).eq("user_id", user.id);
  });
}

// ── Reminders ───────────────────────────────────────────────────────────────

export async function addReminder(vehicleId: string, fd: FormData): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    const title = str(fd, "title");
    const due = strOrNull(fd, "due_date");
    if (!title) throw new Error("What's the reminder for?");
    if (!due) throw new Error("Pick the date it's due.");
    const kind = str(fd, "kind");
    return supabase.from("vehicle_reminders").insert({
      user_id: user.id,
      vehicle_id: vehicleId,
      title,
      kind: REMINDER_KINDS.some((k) => k.value === kind) ? kind : "other",
      due_date: due,
      due_miles: intOrNull(fd, "due_miles"),
      remind_days: intOrNull(fd, "remind_days") ?? 30,
      notes: strOrNull(fd, "notes"),
    });
  });
}

export async function setReminderDone(id: string, done: boolean): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_reminders").update({ done }).eq("id", id).eq("user_id", user.id);
  });
}

export async function deleteReminder(id: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_reminders").delete().eq("id", id).eq("user_id", user.id);
  });
}

// ── Documents ───────────────────────────────────────────────────────────────

/** Step 1 of an upload: a one-time signed URL the browser sends the file to directly. */
export async function startVehicleDocUpload(vehicleId: string, fileName: string, size: number): Promise<{ path: string; token: string }> {
  const { user } = await ownCar(vehicleId);
  if (size > MAX_UPLOAD_BYTES) throw new Error("That file is over 50 MB.");
  const admin = createServiceClient();
  try {
    await admin.storage.createBucket(BUCKET, { public: false });
  } catch {
    // already exists
  }
  const ext = (fileName.match(/\.([a-z0-9]{1,8})$/i)?.[1] ?? "bin").toLowerCase();
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(`${user.id}/${vehicleId}/${randomUUID()}.${ext}`);
  if (error || !data) throw new Error(error?.message ?? "Could not start the upload");
  return { path: data.path, token: data.token };
}

/** Step 2: the file is in storage — file the row (and a reminder for an end date). */
export async function finishVehicleDocUpload(input: {
  vehicleId: string;
  path: string;
  fileName: string;
  mimeType: string;
  size: number;
  category: string;
  title: string;
  expiresOn: string | null;
  serviceId: string | null;
}): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(input.vehicleId);
    // Only ever accept a path this user was handed in step 1.
    if (!input.path.startsWith(`${user.id}/${input.vehicleId}/`)) throw new Error("Bad upload path");
    const category = input.category === "photo" || DOC_CATEGORIES.some((c) => c.value === input.category) ? input.category : "other";
    const title = input.title.trim() || input.fileName.replace(/\.[^.]+$/, "");
    const { error } = await supabase.from("vehicle_documents").insert({
      user_id: user.id,
      vehicle_id: input.vehicleId,
      service_id: input.serviceId,
      category,
      title,
      file_path: input.path,
      file_name: input.fileName,
      mime_type: input.mimeType || null,
      size_bytes: input.size,
      expires_on: input.expiresOn || null,
    });
    if (error) return { error };
    if (input.expiresOn) {
      return supabase.from("vehicle_reminders").insert({
        user_id: user.id,
        vehicle_id: input.vehicleId,
        title: category === "warranty" ? `Warranty ends: ${title}` : `${title} expires`,
        kind: category === "warranty" ? "warranty" : category === "insurance" ? "insurance" : category === "title" ? "registration" : "other",
        due_date: input.expiresOn,
        remind_days: category === "warranty" ? 60 : 30,
      });
    }
  });
}

export async function deleteVehicleDoc(id: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    const { data: doc } = await supabase.from("vehicle_documents").select("file_path").eq("id", id).eq("user_id", user.id).maybeSingle();
    if (!doc) return;
    await createServiceClient().storage.from(BUCKET).remove([doc.file_path]);
    // A deleted picture can't stay the card photo.
    await supabase.from("vehicles").update({ photo_url: null }).eq("user_id", user.id).eq("photo_url", `${PHOTO_REF}${id}`);
    return supabase.from("vehicle_documents").delete().eq("id", id).eq("user_id", user.id);
  });
}

/** Rename a document, or change a picture's caption. */
export async function renameVehicleDoc(id: string, title: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_documents").update({ title: title.trim() || "Untitled" }).eq("id", id).eq("user_id", user.id);
  });
}

/** Show one of the car's own pictures on its card (null = back to the stock picture). */
export async function setCoverPhoto(vehicleId: string, docId: string | null): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    if (docId) {
      const { data } = await supabase.from("vehicle_documents").select("id").eq("id", docId).eq("vehicle_id", vehicleId).eq("user_id", user.id).maybeSingle();
      if (!data) throw new Error("That picture isn't on this car.");
    }
    return supabase
      .from("vehicles")
      .update({ photo_url: docId ? `${PHOTO_REF}${docId}` : null })
      .eq("id", vehicleId)
      .eq("user_id", user.id);
  });
}

/** A one-hour link to the file; `download` makes the browser save it instead of showing it. */
export async function getVehicleDocUrl(id: string, download = false): Promise<string> {
  const { supabase, user } = await signedIn();
  const { data: doc } = await supabase.from("vehicle_documents").select("file_path, file_name").eq("id", id).eq("user_id", user.id).maybeSingle();
  if (!doc) throw new Error("Document not found");
  const { data, error } = await createServiceClient()
    .storage.from(BUCKET)
    .createSignedUrl(doc.file_path, 3600, download ? { download: doc.file_name } : undefined);
  if (error) throw error;
  return data.signedUrl;
}

// ── Total cost ──────────────────────────────────────────────────────────────

/** The sale price the Total cost tab assumes (the Selling tab's "Middle"). */
export async function setExpectedSalePrice(vehicleId: string, price: number | null): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    return supabase.from("vehicles").update({ sale_price_mid: price }).eq("id", vehicleId).eq("user_id", user.id);
  });
}

/**
 * Transactions since the car was bought that look like car costs (insurance,
 * service, charging, registration, parking, this loan's late fees…), for the
 * "Find costs" list. Ones already counted on this car are left out; ones on
 * another car say which.
 */
export async function findCostCandidates(vehicleId: string): Promise<{ error: string | null; candidates: CostCandidate[] }> {
  try {
    const { supabase, user } = await ownCar(vehicleId);
    const { data: car } = await supabase
      .from("vehicles")
      .select("purchase_date, created_at, debt_account_id")
      .eq("id", vehicleId)
      .maybeSingle();
    const since = (car?.purchase_date as string | null) ?? String(car?.created_at ?? "").slice(0, 10);
    let lender: string | null = null;
    if (car?.debt_account_id) {
      const { data: loan } = await supabase.from("debt_accounts").select("name").eq("id", car.debt_account_id).maybeSingle();
      lender = (loan?.name as string | null) ?? null;
    }

    const { data: txns, error } = await fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("transactions")
        .select("id, date, payee, account, category, amount, is_split_parent, exclusion")
        .eq("user_id", user.id)
        .lt("amount", 0)
        .gte("date", since || "1900-01-01")
        .or("category.ilike.%auto%,category.ilike.%insurance%,category.ilike.%tire%,category.ilike.%late fee%,category.ilike.%finance charge%,category.ilike.%tesla%")
        .order("date", { ascending: false })
        // Tiebreak on id: many rows share a date, and paging on date alone
        // could skip or repeat rows past 1,000.
        .order("id", { ascending: true })
        .range(from, to),
    );
    if (error) throw new Error(error.message);

    const { data: counted, error: countedErr } = await fetchAllRows<Record<string, unknown>>((from, to) =>
      supabase
        .from("vehicle_costs")
        .select("id, transaction_id, vehicle_id, vehicles(name)")
        .eq("user_id", user.id)
        .not("transaction_id", "is", null)
        .order("id", { ascending: true })
        .range(from, to),
    );
    // Unread, costs already on a car would be offered again.
    if (countedErr) throw new Error(countedErr.message);
    const onCar = new Map<string, { vehicleId: string; name: string }>();
    for (const c of (counted ?? []) as Array<Record<string, unknown>>) {
      const v = c.vehicles as { name?: string } | { name?: string }[] | null;
      onCar.set(String(c.transaction_id), { vehicleId: String(c.vehicle_id), name: (Array.isArray(v) ? v[0]?.name : v?.name) ?? "another car" });
    }

    const candidates: CostCandidate[] = [];
    for (const t of txns) {
      if (t.is_split_parent || t.exclusion) continue;
      const kind = costKindFor(t.category as string | null, t.payee as string | null, lender);
      if (!kind) continue;
      const counted = onCar.get(String(t.id));
      if (counted?.vehicleId === vehicleId) continue;
      candidates.push({
        id: String(t.id),
        date: String(t.date),
        payee: String(t.payee ?? "—"),
        account: (t.account as string | null) ?? null,
        category: (t.category as string | null) ?? null,
        amount: Math.abs(Number(t.amount ?? 0)),
        kind,
        onCar: counted?.name ?? null,
      });
    }
    return { error: null, candidates };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), candidates: [] };
  }
}

/** Counts the picked transactions on this car (amount and date read from the transaction itself). */
export async function addCostsFromTransactions(vehicleId: string, picks: { id: string; kind: string }[]): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    if (picks.length === 0) return;
    const { data: txns, error } = await supabase
      .from("transactions")
      .select("id, date, payee, amount")
      .eq("user_id", user.id)
      .in("id", picks.map((p) => p.id));
    if (error) return { error };
    const kindOf = new Map(picks.map((p) => [p.id, p.kind]));
    const rows = (txns ?? []).map((t) => ({
      user_id: user.id,
      vehicle_id: vehicleId,
      transaction_id: t.id,
      kind: isCostKind(kindOf.get(t.id) ?? "") ? kindOf.get(t.id) : "other",
      date: t.date,
      amount: Math.abs(Number(t.amount ?? 0)),
      note: t.payee,
    }));
    return supabase.from("vehicle_costs").upsert(rows, { onConflict: "vehicle_id,transaction_id", ignoreDuplicates: true });
  });
}

export async function addManualCost(vehicleId: string, fd: FormData): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await ownCar(vehicleId);
    const amount = numOrNull(fd, "amount");
    if (amount == null || amount <= 0) throw new Error("Type how much it cost.");
    const kind = str(fd, "kind");
    return supabase.from("vehicle_costs").insert({
      user_id: user.id,
      vehicle_id: vehicleId,
      kind: isCostKind(kind) ? kind : "other",
      date: strOrNull(fd, "date"),
      amount,
      note: strOrNull(fd, "note"),
    });
  });
}

/** Change a cost's kind, or the part of it that belongs to this car (e.g. half of a two-car insurance bill). */
export async function updateCost(id: string, patch: { kind?: string; amount?: number }): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    const row: Record<string, unknown> = {};
    if (patch.kind && isCostKind(patch.kind)) row.kind = patch.kind;
    if (patch.amount != null && patch.amount >= 0) row.amount = patch.amount;
    return supabase.from("vehicle_costs").update(row).eq("id", id).eq("user_id", user.id);
  });
}

export async function deleteCost(id: string): Promise<Result> {
  return run(async () => {
    const { supabase, user } = await signedIn();
    return supabase.from("vehicle_costs").delete().eq("id", id).eq("user_id", user.id);
  });
}
