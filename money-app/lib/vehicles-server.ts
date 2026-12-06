import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/server";
import {
  PHOTO_REF,
  VEHICLE_COLUMNS,
  VEHICLE_EXTRA_COLUMNS,
  toVehicle,
  type Vehicle,
  type VehicleDocument,
  type LoanOption,
  type VehicleListing,
  type VehiclePhoto,
  type VehicleReminder,
  type VehiclePerson,
  type VehicleService,
  type VehicleTask,
} from "@/lib/vehicles";

/**
 * Vehicles for the list or one car page. Until supabase/vehicle_details.sql is
 * pasted the new columns don't exist, so it falls back to the old ones and
 * says `needsSetup` — the page then shows the cards without colours.
 */
export async function loadVehicles(
  supabase: SupabaseClient,
  userId: string,
  opts: { persons?: VehiclePerson[]; id?: string },
): Promise<{ vehicles: Vehicle[]; needsSetup: boolean; linkReady: boolean }> {
  const run = (cols: string) => {
    let q = supabase.from("vehicles").select(cols).eq("user_id", userId);
    if (opts.persons) q = q.in("person", opts.persons);
    if (opts.id) q = q.eq("id", opts.id);
    return q.order("created_at", { ascending: false });
  };
  // Newest columns first; each setup SQL that hasn't been pasted yet drops a step.
  let res = await run(`${VEHICLE_COLUMNS}, ${VEHICLE_EXTRA_COLUMNS}, debt_account_id, purchase_details`);
  if (res.error) res = await run(`${VEHICLE_COLUMNS}, ${VEHICLE_EXTRA_COLUMNS}, debt_account_id`);
  const linkReady = !res.error;
  if (res.error) res = await run(`${VEHICLE_COLUMNS}, ${VEHICLE_EXTRA_COLUMNS}`);
  const needsSetup = !!res.error;
  if (needsSetup) res = await run(VEHICLE_COLUMNS);
  const vehicles = ((res.data ?? []) as unknown as Array<Record<string, unknown>>)
    .map(toVehicle)
    .filter((v): v is Vehicle => v !== null);
  await Promise.all([
    resolveCoverPhotos(supabase, userId, vehicles),
    applyLinkedLoans(supabase, userId, vehicles),
    applySortOrder(supabase, userId, vehicles),
  ]);
  return { vehicles, needsSetup, linkReady };
}

/**
 * The order the owner set with "Arrange" (supabase/vehicle_sort_order.sql).
 * Read on its own so a missing column just leaves the newest-first order.
 * Cars never arranged (null) go after the arranged ones, still newest first.
 */
async function applySortOrder(supabase: SupabaseClient, userId: string, vehicles: Vehicle[]) {
  if (vehicles.length < 2) return;
  const { data, error } = await supabase
    .from("vehicles")
    .select("id, sort_order")
    .eq("user_id", userId)
    .in("id", vehicles.map((v) => v.id));
  if (error || !data) return;
  const rank = new Map(data.map((r) => [String(r.id), r.sort_order as number | null]));
  const before = new Map(vehicles.map((v, i) => [v.id, i]));
  vehicles.sort((a, b) => {
    const ra = rank.get(a.id) ?? null;
    const rb = rank.get(b.id) ?? null;
    if (ra != null && rb != null && ra !== rb) return ra - rb;
    if (ra != null && rb == null) return -1;
    if (ra == null && rb != null) return 1;
    return before.get(a.id)! - before.get(b.id)!;
  });
}

/**
 * A car linked to a Debt account takes its loan numbers from there — that row
 * is refreshed from the bank every day, while vehicles.loan_balance is only
 * what someone last typed. A closed account means the loan is paid off.
 */
async function applyLinkedLoans(supabase: SupabaseClient, userId: string, vehicles: Vehicle[]) {
  const ids = [...new Set(vehicles.map((v) => v.debt_account_id).filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const { data } = await supabase
    .from("debt_accounts")
    .select("id, name, balance, min_monthly_payment, interest_rate, closed_at, updated_at")
    .eq("user_id", userId)
    .in("id", ids);
  const byId = new Map((data ?? []).map((d) => [d.id as string, d]));
  for (const v of vehicles) {
    const d = v.debt_account_id ? byId.get(v.debt_account_id) : undefined;
    if (!d) continue;
    const closed = !!d.closed_at;
    v.loan_balance = closed ? 0 : Number(d.balance ?? 0);
    v.monthly_payment = closed ? 0 : Number(d.min_monthly_payment ?? 0);
    v.interest_rate = Number(d.interest_rate ?? 0) / 100; // Debt stores 7.88, vehicles 0.0788
    v.loan_source = { name: String(d.name), updated_at: (d.updated_at as string | null) ?? null, closed };
  }
}

/** Open loans (not credit cards) a car's loan can follow, car loans first. */
/**
 * Loans a car can be linked to: the open ones, plus any paid-off loan a car
 * is already linked to (`keepIds`). Leaving the paid-off loan out made the
 * form's picker fall back to "Typed in by hand", so any edit to the car
 * erased the link and all the interest ever paid dropped out of its cost.
 */
export async function loadLoanOptions(
  supabase: SupabaseClient,
  userId: string,
  keepIds: (string | null | undefined)[] = [],
): Promise<LoanOption[]> {
  const { data } = await supabase
    .from("debt_accounts")
    .select("id, name, type, balance, closed_at")
    .eq("user_id", userId)
    .is("closed_at", null)
    .neq("type", "credit_card")
    .order("name");
  const rows = [...(data ?? [])];
  const have = new Set(rows.map((d) => String(d.id)));
  const missing = [...new Set(keepIds.filter((id): id is string => !!id && !have.has(id)))];
  if (missing.length > 0) {
    const { data: kept } = await supabase
      .from("debt_accounts")
      .select("id, name, type, balance, closed_at")
      .eq("user_id", userId)
      .in("id", missing);
    rows.push(...(kept ?? []));
  }
  return rows
    .sort((a, b) => Number(b.type === "auto_loan") - Number(a.type === "auto_loan"))
    .map((d) => {
      const closed = d.closed_at != null;
      return {
        id: String(d.id),
        name: closed ? `${String(d.name)} (paid off)` : String(d.name),
        balance: Number(d.balance ?? 0),
        ...(closed ? { closed: true } : {}),
      };
    });
}

const DOC_BUCKET = "vehicle-docs";
const PHOTO_LINK_SECONDS = 6 * 60 * 60;

/** Signed links for files in the private vehicle-docs bucket, by storage path. */
async function signedLinks(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paths.length === 0) return out;
  const { data } = await createServiceClient().storage.from(DOC_BUCKET).createSignedUrls(paths, PHOTO_LINK_SECONDS);
  for (const row of data ?? []) if (row.path && row.signedUrl) out.set(row.path, row.signedUrl);
  return out;
}

/** A card photo picked from the Photos tab is stored as "vehicle-doc:<id>" — turn it into a viewable link. */
async function resolveCoverPhotos(supabase: SupabaseClient, userId: string, vehicles: Vehicle[]) {
  const ids = vehicles.map((v) => v.photo_url).filter((u): u is string => !!u?.startsWith(PHOTO_REF)).map((u) => u.slice(PHOTO_REF.length));
  if (ids.length === 0) return;
  const { data } = await supabase.from("vehicle_documents").select("id, file_path").eq("user_id", userId).in("id", ids);
  const pathOf = new Map((data ?? []).map((d) => [d.id as string, d.file_path as string]));
  const links = await signedLinks([...pathOf.values()]);
  for (const v of vehicles) {
    if (!v.photo_url?.startsWith(PHOTO_REF)) continue;
    const path = pathOf.get(v.photo_url.slice(PHOTO_REF.length));
    v.photo_src = path ? links.get(path) ?? null : null;
  }
}

/** Open reminders for the given cars (empty before the setup SQL is pasted). */
export async function loadOpenReminders(supabase: SupabaseClient, userId: string, vehicleIds: string[]): Promise<VehicleReminder[]> {
  if (vehicleIds.length === 0) return [];
  const { data } = await supabase
    .from("vehicle_reminders")
    .select("id, vehicle_id, title, kind, due_date, due_miles, remind_days, done, notes")
    .eq("user_id", userId)
    .eq("done", false)
    .in("vehicle_id", vehicleIds);
  return (data ?? []) as VehicleReminder[];
}

export async function loadVehicleExtras(supabase: SupabaseClient, userId: string, vehicleId: string) {
  const own = <T>(table: string, cols: string, order: string, ascending = false) =>
    supabase
      .from(table)
      .select(cols)
      .eq("user_id", userId)
      .eq("vehicle_id", vehicleId)
      .order(order, { ascending, nullsFirst: false })
      .then(({ data }) => (data ?? []) as unknown as T[]);

  const [tasks, listings, service, allDocs, reminders] = await Promise.all([
    own<VehicleTask>("vehicle_tasks", "id, title, section, done, sort", "sort", true),
    own<VehicleListing>("vehicle_listings", "id, site, url, price, status, listed_on, notes", "created_at"),
    own<VehicleService>("vehicle_service", "id, service_date, mileage, title, shop, cost, notes", "service_date"),
    own<VehicleDocument & { file_path: string }>("vehicle_documents", "id, service_id, category, title, file_path, file_name, mime_type, size_bytes, expires_on, created_at", "created_at"),
    own<VehicleReminder>("vehicle_reminders", "id, vehicle_id, title, kind, due_date, due_miles, remind_days, done, notes", "due_date", true),
  ]);
  // Pictures live in vehicle_documents too (category "photo"); they get their own tab, oldest first.
  const strip = (d: VehicleDocument & { file_path: string }): VehicleDocument => {
    const doc: Partial<typeof d> = { ...d };
    delete doc.file_path;
    return doc as VehicleDocument;
  };
  const photoRows = allDocs.filter((d) => d.category === "photo").reverse();
  const links = await signedLinks(photoRows.map((d) => d.file_path));
  const photos: VehiclePhoto[] = photoRows.map((d) => ({ ...strip(d), url: links.get(d.file_path) ?? null }));
  const documents = allDocs.filter((d) => d.category !== "photo").map(strip);
  return { tasks, listings, service, documents, photos, reminders };
}
