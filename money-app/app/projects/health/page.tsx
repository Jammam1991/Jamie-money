import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { todayLocalISO } from "@/lib/date-utils";
import { fetchAllRows } from "@/lib/supabase/fetch-all";
import {
  BILL_COLUMNS, HEALTH_CATEGORY_PREFIX, HEALTH_EXTRA_CATEGORIES, MEDICATION_COLUMNS, PROVIDER_COLUMNS, RECORD_REF_COLUMNS,
  VISIT_COLUMNS, num, rankPeople,
  type BillRow, type MedicationRow, type ProviderRow, type RecordRef, type SpendRow, type VisitRow,
} from "@/lib/health";
import { HealthClient, type HealthTab } from "./HealthClient";

export const dynamic = "force-dynamic";

type SpendDb = { id: string; date: string; payee: string | null; category: string | null; account: string | null; amount: unknown; exclusion: boolean | null; is_split_parent: boolean | null };
const SPEND_COLUMNS = "id,date,payee,category,account,amount,exclusion,is_split_parent";
const TABS: HealthTab[] = ["overview", "visits", "bills", "doctors", "medicines", "spending"];

// Health (Projects › Health). Chris asked 12/04/2026 for one place for health: records he can
// upload, doctor visits, medical bills, doctors and medicines — for him and others. Records
// are their own page (/projects/health/records, the Contracts screen); this page has the rest,
// plus what the bank shows going to doctors, pharmacies and the like.
export default async function HealthPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [providers, visits, bills, meds, records, spendTree, spendExtra] = await Promise.all([
    supabase.from("health_providers").select(PROVIDER_COLUMNS).eq("user_id", user.id).order("name").limit(1000),
    fetchAllRows<VisitRow>((from, to) =>
      supabase.from("health_visits").select(VISIT_COLUMNS).eq("user_id", user.id)
        .order("visit_date", { ascending: false }).order("created_at", { ascending: false }).order("id").range(from, to),
    ),
    fetchAllRows<BillRow>((from, to) =>
      supabase.from("health_bills").select(BILL_COLUMNS).eq("user_id", user.id)
        .order("created_at", { ascending: false }).order("id").range(from, to),
    ),
    supabase.from("health_medications").select(MEDICATION_COLUMNS).eq("user_id", user.id).order("name").limit(1000),
    fetchAllRows<RecordRef>((from, to) =>
      supabase.from("contracts").select(RECORD_REF_COLUMNS).eq("user_id", user.id).eq("area", "health")
        .order("created_at", { ascending: false }).order("id").range(from, to),
    ),
    // Health spending from the personal ledger: every "Health & Medical…" line, plus the
    // couple of Cedars categories that sit outside that tree.
    fetchAllRows<SpendDb>((from, to) =>
      supabase.from("transactions").select(SPEND_COLUMNS).eq("user_id", user.id).ilike("category", `${HEALTH_CATEGORY_PREFIX}%`)
        .order("date", { ascending: false }).order("id").range(from, to),
    ),
    fetchAllRows<SpendDb>((from, to) =>
      supabase.from("transactions").select(SPEND_COLUMNS).eq("user_id", user.id).in("category", HEALTH_EXTRA_CATEGORIES)
        .order("date", { ascending: false }).order("id").range(from, to),
    ),
  ]);

  const setupError = [providers.error?.message, visits.error?.message, bills.error?.message, meds.error?.message].find(Boolean) ?? null;
  const providerRows = (providers.data ?? []) as ProviderRow[];
  const medRows = (meds.data ?? []) as MedicationRow[];
  const billRows = bills.data.map((b) => ({
    ...b, billed: num(b.billed), insurance_paid: num(b.insurance_paid), you_owe: num(b.you_owe), paid: num(b.paid) ?? 0,
  }));
  // Excluded lines and split parents (their pieces carry the categories) don't count.
  const spend: SpendRow[] = [...spendTree.data, ...spendExtra.data]
    .filter((t) => !t.exclusion && !t.is_split_parent && t.category)
    .map((t) => ({ id: t.id, date: t.date, payee: t.payee, category: t.category!, account: t.account, amount: num(t.amount) ?? 0 }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

  const people = rankPeople([
    ...visits.data.map((v) => v.person), ...billRows.map((b) => b.person), ...medRows.map((m) => m.person),
    ...providerRows.map((p) => p.person), ...records.data.map((r) => r.person),
  ]);

  return (
    <HealthClient
      providers={providerRows}
      visits={visits.data}
      bills={billRows}
      meds={medRows}
      records={records.error ? [] : records.data}
      spend={spendTree.error || spendExtra.error ? null : spend}
      people={people}
      setupError={setupError ? (/health_/.test(setupError) ? "not-set-up" : setupError) : null}
      today={todayLocalISO()}
      initialTab={TABS.includes(tab as HealthTab) ? (tab as HealthTab) : "overview"}
    />
  );
}
